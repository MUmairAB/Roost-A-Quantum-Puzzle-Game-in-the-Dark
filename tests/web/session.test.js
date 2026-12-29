import test from 'node:test';
import assert from 'node:assert/strict';
import { RoostSession } from '../../app/src/session.js';
import { createRound, applyAction, roundLog } from '../../app/src/game.js';
import { PRACTICE_SEED, PRACTICE_CONFIG, practiceNeighbours } from '../../app/src/tutorial.js';
import { sampleRoundLogText, playSampleRound } from '../../tools/export_sample_round.js';

const createSession = () => new RoostSession({ initialSeed: 0x0135288f, newSeed: () => 0x1234abcd });

function reachDepth(session) {
  session.startTutorial();
  session.select(5);
  assert.equal(session.nextLesson(), true);
  session.select(10);
  assert.equal(session.mark(), true);
  assert.equal(session.nextLesson(), true);
}

function reachFire(session, depth = 8) {
  reachDepth(session);
  session.setDepth(depth);
  assert.equal(session.nextLesson(), true);
}

test('each lesson stage waits for its meaningful action; wrong choices explain and preserve resources', () => {
  const session = createSession();
  assert.equal(session.mode, 'welcome');
  assert.equal(session.fire(), null);
  assert.equal(session.normal, null);
  session.startTutorial();
  assert.equal(session.nextLesson(), false);
  session.select(0);
  assert.equal(session.nextLesson(), false);
  assert.match(session.view().message, /B2/);
  assert.equal(session.mark(), false);
  session.select(5);
  assert.equal(session.practice.lesson.inspected, true);
  const neighbours = practiceNeighbours();
  assert.equal(neighbours.length, 8);
  assert.deepEqual(neighbours.filter(cell => !session.practice.round.opened[cell]), [10]);
  assert.equal(session.practice.round.adjacentCounts[5], 1);
  session.nextLesson();
  session.select(15);
  assert.equal(session.mark(), false);
  assert.match(session.view().message, /C3/);
  assert.equal(session.practice.round.actions.length, 0);
  session.select(10);
  assert.equal(session.mark(), true);
  assert.equal(session.practice.round.battery, 60);
  assert.equal(session.practice.round.probesFired, 0);
  session.mark();
  assert.equal(session.nextLesson(), false, 'unmarking means the mark lesson is not yet complete');
  session.mark();
  session.nextLesson();
  assert.equal(session.nextLesson(), false, 'must try changing depth');
  assert.equal(session.fire(), null);
  session.setDepth(8);
  assert.equal(session.view().priceList.photoText, '73%');
  assert.equal(session.view().priceList.wakeText, '27%');
  assert.equal(session.view().priceList.cost, 8);
  session.nextLesson();
  assert.equal(session.practice.lesson.step, 3);
  assert.equal(session.nextLesson(), false, 'must fire');
  session.select(15);
  assert.equal(session.fire(), null);
  assert.match(session.view().message, /C3/);
  session.select(10);
  const pending = session.fire();
  assert.equal(pending.event.outcome, 'wake_3', 'actual seeded outcome, not a forced photo');
  assert.equal(session.nextLesson(), false, 'cannot advance through an unfinished animation');
  session.finishProbe(pending.token);
  assert.deepEqual([session.practice.round.battery, session.practice.round.hearts, session.practice.round.photos], [52, 2, 0]);
  assert.match(session.view().tutorial.instruction, /lose one heart/);
  session.nextLesson();
  assert.equal(session.practice.lesson.step, 4);
  session.select(11); // D3 is provably safe from D2 after C3 is accounted for.
  const independent = session.fire();
  assert.equal(independent.event.outcome, 'crossed');
  session.finishProbe(independent.token);
  assert.equal(session.practice.lesson.complete, true);
  assert.match(session.view().tutorial.instruction, /opened an empty cell/);
  assert.equal(session.fire(), null);
  session.play();
  assert.equal(session.mode, 'game');
  assert.deepEqual(session.normal.round, createRound({ seed: 0x0135288f }));
  assert.equal(session.normal.selection.depth, 1);
});

test('the fixed practice seed completes at every depth, despite waking on its first probe', () => {
  const outcomes = new Set();
  for (let depth = 1; depth <= 12; depth += 1) {
    const session = createSession();
    reachDepth(session);
    session.setDepth(2);
    session.setDepth(depth);
    session.nextLesson();
    const pending = session.fire();
    outcomes.add(pending.event.outcome);
    session.finishProbe(pending.token);
    assert.equal(session.nextLesson(), true, `depth ${depth} should not depend on getting a photo`);
    session.select(15); // Test a user's risky choice; do not inject this as advice.
    const second = session.fire();
    session.finishProbe(second.token);
    assert.equal(session.practice.lesson.complete, true);
  }
  // This seed's first draw exceeds even the depth-12 photo probability.
  // Keep that observed negative outcome; it must never block completion.
  assert.ok([...outcomes].every(outcome => outcome.startsWith('wake_')));
});

test('skip works before and during every stage; restarting preserves an existing normal round', () => {
  for (const stopAt of [0, 1, 2, 3, 4]) {
    const session = createSession();
    reachFire(session);
    session.practice.lesson.step = stopAt; // Select the navigation state, not a game outcome.
    session.play();
    assert.deepEqual(session.normal.round, createRound({ seed: 0x0135288f }));
    session.select(13);
    session.setDepth(8);
    const fired = session.fire();
    session.finishProbe(fired.token);
    const normalRound = session.normal.round;
    const normalSelection = { ...session.normal.selection };
    session.startTutorial();
    assert.equal(session.practice.lesson.step, 0);
    reachFire(session);
    session.fire();
    session.play(); // Resolves practice once and resumes, without touching the main stream.
    assert.equal(session.pending, null);
    assert.equal(session.normal.round, normalRound);
    assert.deepEqual(session.normal.selection, normalSelection);
    session.startTutorial();
    assert.deepEqual(session.practice.round, createRound({ seed: PRACTICE_SEED, config: PRACTICE_CONFIG }));
  }
});

test('a seeded photo branch also teaches the correct resources and can advance', () => {
  const session = createSession();
  reachFire(session);
  // Test-only alternate seed, with the same C3/D4 teaching geometry. Production
  // keeps seed 161 and its wake; no production outcome is injected or rerolled.
  session.practice.round = createRound({ seed: 458, config: PRACTICE_CONFIG });
  assert.deepEqual(session.practice.round.batCells, [10, 15]);
  const pending = session.fire();
  assert.equal(pending.event.outcome, 'home');
  session.finishProbe(pending.token);
  assert.match(session.view().tutorial.instruction, /A photo/);
  assert.deepEqual([session.practice.round.battery, session.practice.round.hearts, session.practice.round.photos], [52, 3, 1]);
  assert.equal(session.nextLesson(), true);
});

test('one fire commits exactly once; duplicate fire, skip and stale completion cannot consume draws', () => {
  const session = createSession();
  session.play();
  session.select(13);
  session.setDepth(8);
  const first = session.fire();
  const after = session.normal.round;
  assert.equal(after.probesFired, 1);
  assert.equal(after.battery, 52);
  assert.equal(session.fire(), null);
  assert.equal(session.select(16), false);
  assert.equal(session.setDepth(12), false);
  assert.equal(session.mark(), false);
  assert.equal(session.normal.round, after);
  session.finishProbe(first.token);
  assert.equal(session.finishProbe(first.token), false);
  session.select(16);
  const second = session.fire();
  assert.notEqual(first.token, second.token);
  assert.equal(session.finishProbe(first.token), false);
  assert.equal(session.pending.token, second.token);
  session.finishProbe(second.token);
  assert.equal(session.normal.round.probesFired, 2);
});

test('full sample round retains every outcome and the exact exported log', () => {
  const session = createSession();
  session.play();
  for (const action of playSampleRound().actions) {
    session.select(action.cell);
    session.setDepth(action.depth);
    const pending = session.fire();
    assert.ok(pending);
    session.finishProbe(pending.token);
  }
  assert.equal(`${JSON.stringify(session.exportLog(), null, 2)}\n`, sampleRoundLogText());
  assert.equal(session.normal.round.status, 'won');
  assert.equal(session.normal.round.woken, 2);
  assert.equal(session.fire(), null);
  session.retry();
  assert.deepEqual(session.normal.round, createRound({ seed: 0x0135288f }));
  assert.equal(session.exportLog(), null);
  session.newCave();
  assert.equal(session.normal.round.seed, 0x1234abcd);
});

test('cave codes validate and replay without browser storage or history', () => {
  const session = createSession();
  assert.equal(session.loadCode('not a code'), false);
  assert.equal(session.normal, null);
  assert.equal(session.loadCode(' DEADBEEF '), true);
  const expected = createRound({ seed: 0xdeadbeef });
  assert.deepEqual(session.normal.round, expected);
  session.select(19);
  const pending = session.fire();
  session.loadCode('deadbeef');
  assert.equal(session.finishProbe(pending.token), false);
  assert.deepEqual(session.normal.round, expected);
});

test('both losses remain explainable; a wake is not an automatic loss', () => {
  const session = createSession();
  session.play();
  for (const cell of [13, 16, 18]) {
    session.select(cell);
    const pending = session.fire();
    session.finishProbe(pending.token);
  }
  assert.equal(session.normal.round.status, 'lost_woke');
  assert.equal(session.view().result.title, 'The colony wakes!');
  assert.equal(session.exportLog().result.hearts, 0);
  const batterySession = createSession();
  batterySession.play();
  batterySession.setDepth(12);
  while (batterySession.normal.round.status === 'playing') {
    // Oracle only for testing exhaustion; never used by the UI or hints.
    const round = batterySession.normal.round;
    const empty = round.opened.findIndex((open, cell) => !open && !round.batCells.includes(cell));
    batterySession.select(empty);
    const pending = batterySession.fire();
    assert.ok(pending);
    batterySession.finishProbe(pending.token);
  }
  assert.equal(batterySession.normal.round.status, 'lost_battery');
  assert.equal(batterySession.view().result.title, 'Lantern out.');
});

test('the same seed and moves replay the same round', () => {
  for (const seed of [0, 1, 161, 42, 0xffffffff, 0x0135288f, 0xdeadbeef]) {
    let current = createRound({ seed });
    let replay = createRound({ seed });
    for (let turn = 0; turn < 36 && current.status === 'playing'; turn += 1) {
      const cell = current.opened.findIndex((open, index) => !open && current.resolution[index] === null);
      const depth = Math.min(current.battery, 1 + turn % 12);
      for (const action of [{ type: 'mark', cell }, { type: 'probe', cell, depth }]) {
        const result = applyAction(current, action);
        const old = applyAction(replay, action);
        assert.deepEqual(result, old);
        current = result.state;
        replay = old.state;
      }
    }
    assert.deepEqual(roundLog(current), roundLog(replay));
  }
});
