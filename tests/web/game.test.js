import test from "node:test";
import assert from "node:assert/strict";

import { applyAction, createRound, DEFAULT_CONFIG, roundLog } from "../../app/src/game.js";
import { probeDistribution } from "../../app/src/probe.js";
import { createPcg32 } from "../../app/src/random.js";

// Hand-made 4 wide × 3 high cave, bats at D1 (3) and A3 (8), start at A1 (0):
//   A1 0  B1 1  C1 2  D1 3*
//   A2 4  B2 5  C2 6  D2 7
//   A3 8* B3 9  C3 10 D3 11
// The start patch opens 0, 1, 2, 4, 5, 6.
const SMALL_CONFIG = { width: 4, height: 3, bats: 2, battery: 20, hearts: 2, maxDepth: 12 };
const SMALL_CAVE = { batCells: [3, 8], startCell: 0 };

// Draw 0 (u = 0) photographs a bat at depth ≥ 2; draw 2^32 − 1 selects the last
// wake cycle. Empty cells always cross.
const PHOTO_DRAW = 0;
const WAKE_DRAW = 2 ** 32 - 1;
const PAD_DRAW = 0x80000000;

function scriptedRng(draws) {
  let position = 0;
  return {
    nextUint32() {
      const draw = position < draws.length ? draws[position] : PAD_DRAW;
      position += 1;
      return draw;
    },
  };
}

function smallRound(draws = []) {
  return createRound({
    seed: 7,
    config: SMALL_CONFIG,
    cave: SMALL_CAVE,
    probeRng: scriptedRng(draws),
  });
}

function play(state, actions) {
  let current = state;
  const allEvents = [];
  for (const action of actions) {
    const result = applyAction(current, action);
    assert.equal(result.error, null, `rejected ${JSON.stringify(action)}`);
    allEvents.push(...result.events);
    current = result.state;
  }
  return { state: current, events: allEvents };
}

function openedIndices(state) {
  return state.opened.flatMap((isOpen, index) => (isOpen ? [index] : []));
}

function assertRejected(state, action, expectedCode) {
  const snapshot = structuredClone(state);
  const result = applyAction(state, action);
  assert.equal(result.error?.code, expectedCode, JSON.stringify(action));
  assert.equal(result.state, state, "the same state object comes back");
  assert.deepEqual(result.events, []);
  assert.deepEqual(state, snapshot, "the state is unchanged");
}

test("the initial state opens the start patch for free", () => {
  const state = smallRound();
  assert.deepEqual(openedIndices(state), [0, 1, 2, 4, 5, 6]);
  assert.equal(state.battery, 20);
  assert.equal(state.hearts, 2);
  assert.equal(state.status, "playing");
  assert.equal(state.probesFired, 0);
  assert.ok(Object.isFrozen(state) && Object.isFrozen(state.opened));
});

test("illegal actions are rejected with the state unchanged", () => {
  const state = smallRound();
  assertRejected(state, { type: "probe", cell: 0, depth: 1 }, "cell_opened");
  assertRejected(state, { type: "mark", cell: 5 }, "cell_opened");
  assertRejected(state, { type: "probe", cell: 3, depth: 0 }, "invalid_depth");
  assertRejected(state, { type: "probe", cell: 3, depth: 13 }, "invalid_depth");
  assertRejected(state, { type: "probe", cell: 3, depth: 2.5 }, "invalid_depth");
  assertRejected(state, { type: "probe", cell: 12, depth: 1 }, "invalid_cell");
  assertRejected(state, { type: "probe", cell: -1, depth: 1 }, "invalid_cell");
  assertRejected(state, { type: "dig", cell: 3 }, "invalid_action");
  assertRejected(state, null, "invalid_action");

  const lowBattery = play(smallRound(), [
    { type: "probe", cell: 7, depth: 12 },
    { type: "probe", cell: 9, depth: 6 },
  ]).state;
  assert.equal(lowBattery.battery, 2);
  assertRejected(lowBattery, { type: "probe", cell: 3, depth: 3 }, "insufficient_battery");

  const photographed = play(smallRound([PHOTO_DRAW]), [
    { type: "probe", cell: 3, depth: 4 },
  ]).state;
  assert.equal(photographed.resolution[3], "photographed");
  assertRejected(photographed, { type: "probe", cell: 3, depth: 4 }, "cell_resolved");
  assertRejected(photographed, { type: "mark", cell: 3 }, "cell_resolved");

  const finished = play(smallRound([PHOTO_DRAW, PHOTO_DRAW]), [
    { type: "probe", cell: 3, depth: 2 },
    { type: "probe", cell: 8, depth: 2 },
  ]).state;
  assert.equal(finished.status, "won");
  assertRejected(finished, { type: "probe", cell: 11, depth: 1 }, "round_over");
  assertRejected(finished, { type: "mark", cell: 11 }, "round_over");
});

test("each probe deducts its depth and consumes exactly one probe draw", () => {
  const seed = 0xdeadbeef;
  const probeStream = createPcg32(seed, 2);
  const expectedDraws = Array.from({ length: 4 }, () => probeStream.nextUint32());

  // Cave for this seed: bats 19 21 23 31 34 35; 18 and 20 are dark empty cells.
  let state = createRound({ seed });
  assert.equal(state.opened[18], false);
  assert.equal(state.opened[20], false);
  const actions = [
    { type: "probe", cell: 18, depth: 3 },
    { type: "mark", cell: 23 },
    { type: "probe", cell: 20, depth: 1 },
    { type: "mark", cell: 23 },
    { type: "probe", cell: 19, depth: 8 },
  ];
  const batteries = [];
  const drawsUsed = [];
  for (const action of actions) {
    state = applyAction(state, action).state;
    batteries.push(state.battery);
    drawsUsed.push(state.probesFired);
  }
  assert.deepEqual(batteries, [57, 57, 56, 56, 48]);
  assert.deepEqual(drawsUsed, [1, 1, 2, 2, 3], "marks consume no draw");

  const probeRecords = roundLog(state).actions.filter((entry) => entry.type === "probe");
  assert.deepEqual(
    probeRecords.map((entry) => entry.draw_uint32),
    expectedDraws.slice(0, 3),
    "probe k uses draw k of probe stream 2, including deterministic empty probes",
  );
  assert.deepEqual(
    probeRecords.map((entry) => entry.battery_before),
    [60, 57, 56],
  );
});

test("crossed opens and flood-fills, photo and wake resolve the bat", () => {
  const start = smallRound([PAD_DRAW, PHOTO_DRAW, WAKE_DRAW]);

  const crossed = applyAction(start, { type: "probe", cell: 11, depth: 3 });
  assert.equal(crossed.error, null);
  const [crossedEvent] = crossed.events;
  assert.equal(crossedEvent.outcome, "crossed");
  assert.equal(crossedEvent.adjacentCount, 0);
  assert.deepEqual(crossedEvent.openedCells, [7, 9, 10, 11]);
  assert.deepEqual(openedIndices(crossed.state), [0, 1, 2, 4, 5, 6, 7, 9, 10, 11]);
  assert.equal(crossed.state.battery, 17);

  const photo = applyAction(crossed.state, { type: "probe", cell: 3, depth: 8 });
  assert.equal(photo.events[0].outcome, "home");
  assert.equal(photo.events[0].photoProbability, probeDistribution(8, true)[1].probability);
  assert.equal(photo.state.resolution[3], "photographed");
  assert.equal(photo.state.photos, 1);
  assert.equal(photo.state.hearts, 2);
  assert.equal(photo.state.battery, 9);

  const wake = applyAction(photo.state, { type: "probe", cell: 8, depth: 5 });
  assert.equal(wake.events[0].outcome, "wake_5");
  assert.equal(wake.events[0].wakeCycle, 5);
  assert.equal(wake.state.resolution[8], "woken");
  assert.equal(wake.state.hearts, 1);
  assert.equal(wake.state.woken, 1);
  assert.equal(wake.state.battery, 4);
  assert.equal(wake.state.status, "won", "every bat resolved with a heart left");
  assert.deepEqual(wake.events.at(-1), { type: "round_end", status: "won" });
});

test("marks toggle on dark cells and never affect the rules", () => {
  const start = smallRound();
  const marked = applyAction(start, { type: "mark", cell: 3 });
  assert.equal(marked.state.marked[3], true);
  assert.deepEqual(marked.events, [{ type: "mark", cell: 3, marked: true }]);
  const unmarked = applyAction(marked.state, { type: "mark", cell: 3 });
  assert.equal(unmarked.state.marked[3], false);
  for (const field of ["battery", "hearts", "photos", "probesFired", "status"]) {
    assert.equal(unmarked.state[field], start[field]);
  }

  // A marked empty cell can still be probed, and opening clears its mark.
  const markedEmpty = play(start, [{ type: "mark", cell: 10 }]).state;
  const opened = applyAction(markedEmpty, { type: "probe", cell: 10, depth: 1 }).state;
  assert.equal(opened.opened[10], true);
  assert.equal(opened.marked[10], false);
});

test("scripted rounds reach won, lost_woke and lost_battery", () => {
  const won = play(smallRound([PHOTO_DRAW, PHOTO_DRAW]), [
    { type: "probe", cell: 3, depth: 2 },
    { type: "probe", cell: 8, depth: 2 },
  ]).state;
  assert.equal(won.status, "won");
  assert.equal(won.photos, 2);

  // Waking the last bat with the last heart is a loss, even with all bats resolved.
  const lostWoke = play(smallRound([WAKE_DRAW, WAKE_DRAW]), [
    { type: "probe", cell: 3, depth: 1 },
    { type: "probe", cell: 8, depth: 1 },
  ]).state;
  assert.equal(lostWoke.status, "lost_woke");
  assert.equal(lostWoke.hearts, 0);

  const lostBattery = play(smallRound([PHOTO_DRAW]), [
    { type: "probe", cell: 3, depth: 12 },
    { type: "probe", cell: 10, depth: 8 },
  ]).state;
  assert.equal(lostBattery.status, "lost_battery");
  assert.equal(lostBattery.battery, 0);
  assert.equal(lostBattery.resolution[8], null);

  // Spending the last battery on the last bat is a win.
  const lastBatteryWin = play(smallRound([PHOTO_DRAW, PHOTO_DRAW]), [
    { type: "probe", cell: 3, depth: 8 },
    { type: "probe", cell: 8, depth: 12 },
  ]).state;
  assert.equal(lastBatteryWin.battery, 0);
  assert.equal(lastBatteryWin.status, "won");
});

test("same-cave retry equals the original initial state", () => {
  const original = createRound({ seed: 20261005 });
  const played = play(original, [
    { type: "probe", cell: 35, depth: 4 },
    { type: "mark", cell: 5 },
  ]).state;
  const retry = createRound({ seed: played.seed, config: played.config });
  assert.deepEqual(retry, original);
  assert.notDeepEqual(played, original);
});

test("the same seed and actions give an identical log", () => {
  const actions = [
    { type: "probe", cell: 35, depth: 4 },
    { type: "mark", cell: 5 },
    { type: "probe", cell: 5, depth: 6 },
    { type: "probe", cell: 12, depth: 9 },
  ];
  const first = play(createRound({ seed: 20261005 }), actions).state;
  const second = play(createRound({ seed: 20261005 }), actions).state;
  assert.equal(
    JSON.stringify(roundLog(first)),
    JSON.stringify(roundLog(second)),
  );

  const log = roundLog(first);
  assert.equal(log.schema, "roost-round-log");
  assert.equal(log.schema_version, 1);
  assert.equal(log.cave_code, "0135288d");
  assert.deepEqual(log.config, {
    width: 6,
    height: 6,
    bats: 6,
    battery: 60,
    hearts: 3,
    max_depth: 12,
  });
  assert.deepEqual(log.bat_cells, [5, 12, 23, 24, 28, 33]);
  assert.equal(log.start_cell, 0);
  assert.equal(log.actions.length, 4);
  const firstProbe = log.actions[0];
  assert.deepEqual(Object.keys(firstProbe), [
    "type",
    "cell",
    "depth",
    "battery_before",
    "draw_uint32",
    "occupied",
    "outcome",
    "wake_cycle",
    "distribution",
  ]);
  assert.equal(firstProbe.distribution.length, 2 + firstProbe.depth);
  assert.deepEqual(Object.keys(log.result), ["status", "photos", "hearts", "battery", "woken"]);
});

test("applyAction never mutates the input state", () => {
  let state = createRound({ seed: 1 });
  const actions = [
    { type: "mark", cell: 0 },
    { type: "probe", cell: 0, depth: 3 },
    { type: "probe", cell: 2, depth: 1 },
    { type: "probe", cell: 4, depth: 6 },
  ];
  for (const action of actions) {
    const snapshot = structuredClone(state);
    const result = applyAction(state, action);
    assert.deepEqual(state, snapshot, JSON.stringify(action));
    assert.notEqual(result.state, state);
    state = result.state;
  }
});

test("createRound validates its inputs", () => {
  assert.throws(() => createRound({ seed: -1 }), RangeError);
  assert.throws(() => createRound({ seed: 2 ** 32 }), RangeError);
  assert.throws(() => createRound({ seed: 1, config: { ...DEFAULT_CONFIG, maxDepth: 13 } }), RangeError);
  assert.throws(
    () => createRound({ seed: 1, config: SMALL_CONFIG, cave: { batCells: [3, 8], startCell: 2 } }),
    RangeError,
    "start cell with an adjacent bat",
  );
  assert.throws(
    () => createRound({ seed: 1, config: SMALL_CONFIG, cave: { batCells: [3], startCell: 0 } }),
    RangeError,
    "wrong bat count",
  );
});
