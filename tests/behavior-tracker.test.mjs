// 2.1.2 – per-question behaviour aggregates.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBehaviorTracker } from '../src/features/exams/utils/behaviorTracker.js';
import { BEHAVIOR, BEHAVIOR_FIELDS } from '../functions/monitorConfig.js';
import { sanitizeBehavior } from '../functions/integrity.js';

const field = (snapshot, key, name) => snapshot.q[key][BEHAVIOR_FIELDS.indexOf(name)];
function clocked(device) {
  let t = 1000;
  const tracker = createBehaviorTracker({ now: () => t, device });
  return { tracker, wait: ms => { t += ms; } };
}

test('time on screen, time to first answer and active time are kept per question', () => {
  const { tracker, wait } = clocked();
  tracker.view([0], ['single']);
  wait(8000);
  tracker.answer(0, 'single');
  wait(2000);
  tracker.answer(0, 'single');
  tracker.view([1], ['essay']);
  wait(5000);
  tracker.view([0], ['single']);
  wait(1000);
  const s = tracker.snapshot();
  assert.equal(field(s, 0, 'shownMs'), 11000);
  assert.equal(field(s, 0, 'firstMs'), 8000);
  assert.equal(field(s, 0, 'changes'), 2);
  assert.equal(field(s, 0, 'views'), 2);
  assert.equal(field(s, 1, 'firstMs'), -1, 'unanswered');
  assert.equal(field(s, 1, 'activeMs'), 5000);
});

test('leaving, time away and system interruptions are counted separately', () => {
  const { tracker, wait } = clocked();
  tracker.view([2], ['short_answer']);
  wait(1000);
  tracker.away('shield');
  wait(200);
  tracker.away('lock');            // the pointer leave became a lock: still one leave
  wait(4800);
  tracker.back('shield');
  tracker.back('lock');
  wait(1000);
  tracker.away('offline');
  wait(9000);
  tracker.back('offline');
  const s = tracker.snapshot();
  assert.equal(field(s, 2, 'leaves'), 1);
  assert.equal(field(s, 2, 'awayMs'), 5000);
  assert.equal(field(s, 2, 'interrupts'), 1);
  assert.equal(field(s, 2, 'shownMs'), 16000);
  assert.equal(field(s, 2, 'activeMs'), 2000, 'only time the paper was usable');
});

test('typing counts edits, not keystrokes; leave-then-answer sequences are counted, fast answers are not flagged', () => {
  const { tracker, wait } = clocked();
  tracker.view([0], ['essay']);
  for (let i = 0; i < 40; i++) { tracker.answer(0, 'essay'); wait(100); }
  wait(BEHAVIOR.editIdleMs + 1);
  tracker.answer(0, 'essay');
  let s = tracker.snapshot();
  assert.equal(field(s, 0, 'changes'), 2);
  assert.deepEqual(s.p, { leaveAnswer: 0, leaveAnswerText: 0, blockedBurst: 0, holdAnswer: 0, captureChord: 0, foreign: 0 });
  for (let i = 0; i < BEHAVIOR.patternRepeat; i++) {
    tracker.away('lock'); wait(6000); tracker.back('lock'); wait(3000); tracker.answer(0, 'essay'); wait(BEHAVIOR.editIdleMs + 1);
  }
  // A brief edge crossing is too short to start a sequence; a late answer is not part of one.
  tracker.away('shield'); wait(200); tracker.back('shield'); tracker.answer(0, 'essay');
  tracker.away('lock'); wait(6000); tracker.back('lock'); wait(BEHAVIOR.leaveAnswerMs + 1); tracker.answer(0, 'essay');
  s = tracker.snapshot();
  assert.equal(s.p.leaveAnswer, BEHAVIOR.patternRepeat);
  assert.equal(s.p.leaveAnswerText, BEHAVIOR.patternRepeat);
  const quick = clocked();
  quick.tracker.view([0], ['single']); quick.wait(300); quick.tracker.answer(0, 'single');
  assert.deepEqual(quick.tracker.snapshot().p, { leaveAnswer: 0, leaveAnswerText: 0, blockedBurst: 0, holdAnswer: 0, captureChord: 0, foreign: 0 });
});

test('blocked actions are deduplicated and only a burst becomes a pattern', () => {
  const { tracker, wait } = clocked();
  tracker.view([0]);
  tracker.blocked('mouse'); tracker.blocked('mouse');
  wait(1500); tracker.blocked('keys');
  let s = tracker.snapshot();
  assert.equal(field(s, 0, 'blockedMouse'), 1);
  assert.equal(field(s, 0, 'blockedKeys'), 1);
  assert.equal(s.p.blockedBurst, 0);
  wait(1500); tracker.blocked('keys');
  s = tracker.snapshot();
  assert.equal(s.p.blockedBurst, 1);
});

test('snapshots hold only numbers, stay bounded and are accepted by the API', () => {
  const { tracker, wait } = clocked('touch');
  for (let i = 0; i < BEHAVIOR.maxQuestions + 50; i++) { tracker.view([i]); tracker.answer(i, 'single'); wait(10); }
  const s = tracker.snapshot();
  assert.equal(Object.keys(s.q).length, BEHAVIOR.maxQuestions);
  assert.equal(s.device, 'touch');
  assert.ok(JSON.stringify(s).length < 60000);
  assert.ok(Object.values(s.q).flat().every(Number.isInteger));
  assert.deepEqual(Object.keys(s).sort(), ['device', 'p', 'q', 'v']);
  const accepted = sanitizeBehavior(s, BEHAVIOR.maxQuestions);
  assert.equal(Object.keys(accepted.q).length, BEHAVIOR.maxQuestions);
  assert.equal(tracker.empty(), false);
  assert.equal(createBehaviorTracker().empty(), true);
});

test('a snapshot during an interruption counts elapsed absence on the correct question once', () => {
  const {tracker,wait} = clocked();
  tracker.view([0]);
  tracker.away('lock');
  wait(2500);
  assert.equal(field(tracker.snapshot(), 0, 'awayMs'), 2500);
  wait(500);
  tracker.hide();
  wait(4000);
  tracker.view([1]);
  wait(200);
  tracker.back('lock');
  const snapshot = tracker.snapshot();
  assert.equal(field(snapshot, 0, 'awayMs'), 3000);
  assert.equal(field(snapshot, 1, 'awayMs'), 200);
});

test('a new exam starts with no behaviour, blocked actions or pauses carried over', () => {
  const {tracker,wait} = clocked();
  tracker.view([1]); tracker.answer(1); tracker.blocked('mouse'); tracker.away('offline');
  tracker.reset();
  assert.equal(tracker.empty(),true);
  tracker.view([0]); wait(500);
  const snapshot = tracker.snapshot();
  assert.equal(snapshot.q[1],undefined);
  assert.equal(field(snapshot, 0, 'activeMs'),500);
  assert.equal(field(snapshot, 0, 'firstMs'),-1);
});

test('2.2: time is split into reading, thinking, typing, time out of the window and network time', () => {
  let t = 0;
  const tracker = createBehaviorTracker({ now: () => t });
  tracker.view([0], ['essay']);
  t = 30000;                                   // 30 s with no input: 10 s reading, then 20 s thinking
  tracker.activity();
  for (let i = 0; i < 10; i++) { t += 500; tracker.answer(0, 'essay'); }   // 4.5 s typing
  tracker.away('focus'); t += 6000; tracker.back('focus');                 // 6 s out of the window
  tracker.away('offline'); t += 4000; tracker.back('offline');             // 4 s network
  const s = tracker.snapshot();
  assert.equal(field(s, 0, 'idleMs'), 20000);
  assert.equal(field(s, 0, 'typingMs'), 4500);
  assert.equal(field(s, 0, 'focusMs'), 6000);
  assert.equal(field(s, 0, 'netMs'), 4000);
  assert.equal(field(s, 0, 'leaves'), 1, 'the network is not a leave');
});

test('2.2: a held right button or capture chord hides the paper without counting as leaving; hold-then-answer repeats are counted', () => {
  let t = 0;
  const tracker = createBehaviorTracker({ now: () => t });
  tracker.view([3], ['single']);
  for (let i = 0; i < BEHAVIOR.patternRepeat; i++) {
    tracker.hold(); tracker.away('cover'); t += 400; tracker.back('cover'); t += 2000; tracker.answer(3, 'single'); t += 30000;
  }
  tracker.note('captureChord'); tracker.note('foreign', 2); tracker.note('nonsense');
  const s = tracker.snapshot();
  assert.equal(field(s, 3, 'holds'), BEHAVIOR.patternRepeat);
  assert.equal(field(s, 3, 'leaves'), 0);
  assert.equal(s.p.holdAnswer, BEHAVIOR.patternRepeat);
  assert.equal(s.p.captureChord, 1);
  assert.equal(s.p.foreign, 2);
  assert.ok(!('nonsense' in s.p));
});

test('2.2: a long exam stays small and quick', () => {
  let t = 0;
  const tracker = createBehaviorTracker({ now: () => t });
  const started = performance.now();
  for (let q = 0; q < 160; q++) {
    tracker.view([q], ['single']);
    for (let k = 0; k < 50; k++) { t += 200; tracker.activity(); }
    tracker.answer(q, 'single'); tracker.blocked('keys'); t += 1500;
  }
  const json = JSON.stringify(tracker.snapshot());
  assert.ok(performance.now() - started < 500);
  assert.ok(json.length < 20000, json.length + ' bytes for 160 questions');
});
