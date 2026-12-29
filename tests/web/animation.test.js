import test from 'node:test';
import assert from 'node:assert/strict';
import { createProbePlayback } from '../../app/src/animation.js';
import { RoostSession } from '../../app/src/session.js';

function manualClock() {
  let now = 0;
  let sequence = 0;
  const timers = new Map();
  return {
    setTimeout(callback, delay) { const id = ++sequence; timers.set(id, { callback, time: now + delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    run() { while (timers.size) { const [id, timer] = [...timers.entries()].sort((a, b) => a[1].time - b[1].time)[0]; timers.delete(id); now = timer.time; timer.callback(); } return now; },
    count() { return timers.size; },
  };
}

test('play, skip, visibility interruption and reduced motion retain the same single seeded outcome', () => {
  const states = [];
  for (const mode of ['play', 'skip', 'leave', 'reduced', 'prestart-skip']) {
    const session = new RoostSession({ initialSeed: 0x0135288f, newSeed: () => 1 });
    session.play(); session.select(13); session.setDepth(8);
    const pending = session.fire();
    const clock = manualClock();
    const frames = [];
    let completions = 0;
    const playback = createProbePlayback({ event: pending.event, width: 6, clock, onFrame: frame => frames.push(frame), onFinish: () => { completions += 1; session.finishProbe(pending.token); } });
    if (mode === 'prestart-skip') playback.finish();
    playback.start({ instant: mode === 'reduced' });
    if (mode === 'skip' || mode === 'leave') playback.finish();
    assert.ok(clock.run() <= 1500);
    playback.finish(); playback.start();
    assert.equal(completions, 1);
    assert.equal(clock.count(), 0);
    assert.equal(session.normal.round.probesFired, 1);
    assert.equal(session.pending, null);
    if (mode === 'reduced' || mode === 'prestart-skip') assert.equal(frames.length, 0);
    if (mode === 'play') assert.match(frames.at(-1).caption, /home detector/);
    states.push(session.normal.round);
  }
  states.forEach(state => assert.deepEqual(state, states[0]));
});

test('wake and empty animations end on their own recorded branch', () => {
  for (const event of [
    { cell: 10, depth: 8, occupied: true, outcome: 'wake_3' },
    { cell: 11, depth: 1, occupied: false, outcome: 'crossed' },
  ]) {
    const clock = manualClock();
    const frames = [];
    const playback = createProbePlayback({ event, width: 4, clock, onFrame: frame => frames.push(frame), onFinish() {} });
    playback.start(); clock.run();
    assert.match(frames.at(-1).caption, event.occupied ? /Absorbed on cycle 3/ : /far detector/);
    if (event.occupied) assert.equal(frames.at(-1).cellText, 'absorbed');
    else assert.equal(frames.at(-1).cellText, '100%');
  }
});
