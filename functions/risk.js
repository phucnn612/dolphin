// How closely a teacher should review an attempt, from several independent signals.
// The result orders a teacher's attention. It is never a finding of cheating and never
// changes a score, an attempt or an account. Fast answers are deliberately not a signal.
import { RISK, BEHAVIOR, BEHAVIOR_FIELDS } from './monitorConfig.js';

const NET = BEHAVIOR_FIELDS.indexOf('netMs');

/**
 * @returns {{ level: 0|1|2|3, score: number, reasons: {c: string, n: number, w: number}[] }}
 * Reasons with weight 0 are context for the teacher (e.g. a network outage) and never raise the level.
 */
export function assessRisk({ violations = [], timeline = [], behavior = null, env = null }) {
  const reasons = [];
  let score = 0, direct = false;
  const add = (c, n, weight) => {
    if (!n) return;
    const w = Math.round(weight * 100) / 100;
    reasons.push({ c, n, w });
    score += w;
  };

  const counts = {};
  for (const v of violations) counts[v.code] = (counts[v.code] || 0) + 1;
  for (const [code, n] of Object.entries(counts)) {
    add(code, n, (RISK.weights[code] ?? 1) * n);
    if (RISK.directCodes[code] && n >= RISK.directCodes[code]) direct = true;
  }
  const away = violations.map(v => v.awayMs).filter(ms => Number.isFinite(ms));
  const veryLong = away.filter(ms => ms > RISK.awayVeryLongMs).length;
  add('awayLong', away.filter(ms => ms > RISK.awayLongMs && ms <= RISK.awayVeryLongMs).length,
    RISK.awayLongWeight * away.filter(ms => ms > RISK.awayLongMs && ms <= RISK.awayVeryLongMs).length);
  add('awayVeryLong', veryLong, RISK.awayVeryLongWeight * veryLong);
  if (away.some(ms => ms >= RISK.directAwayMs)) direct = true;

  const gaps = timeline.filter(e => e.k === 'gap');
  for (const [cause, weight] of [['unknown', RISK.gapUnknownWeight], ['suspended', RISK.gapSuspendedWeight],
    ['hidden', RISK.gapSuspendedWeight], ['network', RISK.gapNetworkWeight]]) {
    const n = gaps.filter(g => g.cause === cause).length;
    add('gap_' + cause, n, weight * n);
  }
  const takeovers = timeline.filter(e => e.k === 'takeover').length;
  add('takeover', takeovers, RISK.takeoverWeight * takeovers);

  const p = behavior?.p || {};
  if ((p.leaveAnswer || 0) >= BEHAVIOR.patternRepeat) {
    add('leaveAnswer', p.leaveAnswer, RISK.leaveAnswerWeight + (p.leaveAnswerText ? RISK.leaveAnswerTextWeight : 0));
  }
  // Right button held, then an answer soon after, again and again: how many AI assistants open.
  if ((p.holdAnswer || 0) >= BEHAVIOR.patternRepeat) add('holdAnswer', p.holdAnswer, RISK.holdAnswerWeight);
  add('blockedBurst', p.blockedBurst || 0, (p.blockedBurst ? RISK.blockedBurstWeight : 0));
  add('captureChord', p.captureChord || 0, RISK.captureChordWeight * Math.floor((p.captureChord || 0) / 3));
  if (env?.automation === true) add('automation', 1, RISK.automationWeight);

  // Context for the teacher only (weight 0): never raises the level.
  add('foreign', p.foreign || 0, 0);
  if (behavior?.device === 'touch' || env?.touch === true) add('touch', 1, 0);
  if (env?.forcedColors === true) add('assistive', 1, 0);
  const netMs = Object.values(behavior?.q || {}).reduce((sum, row) => sum + (row[NET] || 0), 0);
  if (netMs > 0) add('netTime', Math.round(netMs / 1000), 0);

  score = Math.round(score * 100) / 100;
  let level = direct ? 3 : RISK.levels.filter(bound => score >= bound).length;
  // Weak signals alone (each has an ordinary explanation) ask for attention, not review,
  // unless very many of them pile up.
  const strong = reasons.some(r => r.w > 0 && !RISK.weak.includes(r.c));
  if (!direct && !strong) level = Math.min(level, score >= RISK.weakOnlyLevel2Score ? 2 : 1);
  reasons.sort((a, b) => b.w - a.w);
  return { level, score, reasons: reasons.slice(0, 20) };
}
