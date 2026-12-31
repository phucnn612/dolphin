// Every monitoring threshold in one place. Imported by the API (functions/*) and by the
// browser (src/features/exams/*) so both sides agree. Changing a value here changes both.
// Signals only support a teacher's review: none of them changes a score or ends an attempt.

/** Session ownership and liveness (Cấp 2). */
export const SESSION = Object.freeze({
  leaseMs: 45000,        // a writer keeps the attempt this long after its last confirmed request
  presenceMs: 60000,     // refresh the teacher summary at most once a minute on quiet attempts
  positionMs: 5000,      // coalesce rapid changes of question, no extra browser requests
  heartbeatMs: 15000,    // the open page confirms the session this often
  offlineMs: 40000,      // the page hides the paper after this long without confirmation
  gapMs: 40000,          // the server records a gap in monitoring after this long without any request
  driftMs: 5000,         // a 1 s browser timer that fires this late means the page was suspended
  maxTimeline: 300,      // server-recorded session events kept per attempt
});

/** Immediate shielding in the browser. */
export const GUARD = Object.freeze({
  edgeDelayMs: 350,      // pointer outside the window this long locks the attempt
  rightHoldMs: 1000,     // right button held this long locks the attempt
  stillHoldMs: 3000,     // left/middle button held still on the paper this long locks the attempt
  sameEventMs: 2000,     // a leave reported within this window of an open incident is the same event
  blockedRepeatMs: 1000, // identical blocked actions within this window count once
  resumeCheckMs: 4000,   // the server check before resuming waits at most this long
});

/** Per-question behaviour aggregates. Totals only: no keystrokes, no pointer paths. */
export const BEHAVIOR = Object.freeze({
  maxQuestions: 500,
  maxSessions: 5,           // browser sessions (page loads) kept per attempt on the server
  editIdleMs: 2000,         // keystrokes closer than this belong to the same edit
  leaveAnswerMs: 20000,     // an answer this soon after returning is a "leave then answer" sequence
  minAwayForPatternMs: 1500,
  patternRepeat: 3,         // a sequence must repeat this often before it is reported
  blockedBurst: 3,          // blocked actions within blockedBurstMs before they are reported
  blockedBurstMs: 60000,
  idleAfterMs: 10000,       // visible and usable with no pointer or key activity this long: reading or thinking
  activityThrottleMs: 1000, // pointer and key activity is noted at most this often (a time, never a position or key)
  holdAnswerMs: 20000,      // an answer this soon after a right-button press is a "hold then answer" sequence
  maxMs: 86400000,          // cap for every duration
  maxCount: 10000,          // cap for every counter
});

/**
 * Fields of one question's aggregate, in the order the browser sends them.
 * firstMs is -1 until the question is first answered.
 */
export const BEHAVIOR_FIELDS = Object.freeze([
  'shownMs',      // total time the question was on screen
  'firstMs',      // on-screen time before the first answer
  'activeMs',     // on-screen time while the page was visible, focused and not shielded
  'changes',      // answer changes (a burst of typing counts once)
  'leaves',       // times the student left the exam area while this question was shown
  'awayMs',       // time away while this question was shown
  'interrupts',   // session interruptions (network, suspension, lock) while shown
  'blockedMouse', // blocked mouse actions (right button, long press, drag)
  'blockedKeys',  // blocked shortcuts, clipboard and print keys
  'views',        // times the question was opened
  // Level 2.2 (appended: browsers still running the 2.1 page send the first ten fields only)
  'holds',        // right-button presses on the paper
  'focusMs',      // time the window was blurred, hidden, out of fullscreen or covered by a capture chord
  'netMs',        // time the session was interrupted by the network or a suspended page
  'typingMs',     // time spent typing answers (between edits less than editIdleMs apart)
  'idleMs',       // usable time with no pointer or key activity for over idleAfterMs (reading, thinking)
]);
export const LEGACY_BEHAVIOR_FIELDS = 10;
export const BEHAVIOR_PATTERNS = Object.freeze(['leaveAnswer', 'leaveAnswerText', 'blockedBurst', 'holdAnswer', 'captureChord', 'foreign']);

/**
 * Review levels. A higher level asks for closer human review; it never decides an outcome.
 * Weights are points added per signal; `levels` are the lower bounds of levels 1–3.
 */
export const RISK = Object.freeze({
  levels: [3, 6, 12],
  labels: ['Bình thường', 'Cần chú ý', 'Cần xem xét', 'Cần giáo viên kiểm tra trực tiếp'],
  weights: Object.freeze({
    rightHold: 2, longHold: 1, captureKey: 4, pointer: 1, clipboard: 2, print: 3, drag: 1,
    shortcut: 1, pip: 4, screens: 4, fullscreen: 1, focus: 1, hidden: 2, tamper: 3,
  }),
  awayLongMs: 30000, awayLongWeight: 2,      // added once per leave longer than this
  awayVeryLongMs: 120000, awayVeryLongWeight: 3,
  gapUnknownWeight: 2,                        // per unexplained gap in monitoring
  gapSuspendedWeight: 1,                      // per gap while the browser said it was suspended
  gapNetworkWeight: 0,                        // a network outage alone is not a review signal
  takeoverWeight: 1,                          // per change of window or device after the first
  leaveAnswerWeight: 3,                       // once the leave-then-answer sequence repeats
  leaveAnswerTextWeight: 2,                   // extra when it happens on typed answers
  blockedBurstWeight: 2,
  holdAnswerWeight: 3,                        // once "right-button press then answer" repeats (AI assistants open this way)
  captureChordWeight: 1,                      // per three capture-key chords the browser saw (Win / Cmd+Shift held)
  automationWeight: 3,                        // browser reports it is controlled by automation
  // Weak signals have ordinary explanations (a nudge of the mouse, a notification). On their own
  // they never ask for more than "Cần chú ý" unless they pile up past weakOnlyLevel2Score.
  weak: Object.freeze(['pointer', 'focus', 'shortcut', 'drag', 'longHold', 'fullscreen', 'gap_suspended', 'gap_hidden', 'takeover', 'captureChord', 'blockedBurst']),
  weakOnlyLevel2Score: 24,
  // Any of these alone asks for direct review.
  directCodes: Object.freeze({ screens: 2, pip: 2, captureKey: 3 }),
  directAwayMs: 300000,
});

/** Watermark placement. */
export const WATERMARK = Object.freeze({
  moveMs: 20000,         // marks move this often
  clockMs: 60000,        // the time label refreshes this often
  cellWidth: 300,
  cellHeight: 200,
});

/** Parameterised questions. */
export const VARIANT = Object.freeze({
  maxVars: 8, maxDerived: 8, maxConditions: 10, maxExpression: 200,
  maxDomain: 100000, maxTries: 200, publishSamples: 30, maxDecimals: 6,
});

/** Understanding checks. Extra time per delivered check so they never cost the student time. */
export const CHECKS = Object.freeze({
  kinds: Object.freeze(['next_step', 'formula', 'intermediate', 'explain', 'why_wrong', 'equivalent']),
  types: Object.freeze(['single', 'multiple', 'short_answer', 'essay']),
  bonusMs: 60000,
  maxDelivered: 3,  // checks one student receives per main question
  maxPool: 6,       // approved checks a main question may have when the server picks among them
});

/** Monitoring records are kept this long after the attempt is submitted. */
export const RETENTION = Object.freeze({ reportDays: 180, logShown: 60 });
