import test from "node:test";
import assert from "node:assert/strict";

import {
  adjacentBatCounts,
  cellName,
  floodOpen,
  generateCave,
  neighbourIndices,
} from "../../app/src/board.js";

// Hand-made 4 wide × 3 high board, bats at D1 (3) and A3 (8):
//   A1 0  B1 1  C1 2  D1 3*
//   A2 4  B2 5  C2 6  D2 7
//   A3 8* B3 9  C3 10 D3 11
const WIDTH = 4;
const HEIGHT = 3;
const BAT_CELLS = [3, 8];
const EXPECTED_COUNTS = [0, 0, 1, 0, 1, 1, 1, 1, 0, 1, 0, 0];

const DEFAULT_LAYOUT = { width: 6, height: 6, bats: 6 };

// Recorded with this implementation and matched by python/roost_reference.
const RECORDED_CAVES = [
  { seed: 0, batCells: [10, 14, 17, 21, 31, 34], startCell: 1, attempts: 1 },
  { seed: 1, batCells: [0, 4, 10, 19, 21, 30], startCell: 35, attempts: 1 },
  { seed: 0xdeadbeef, batCells: [19, 21, 23, 31, 34, 35], startCell: 7, attempts: 1 },
  { seed: 20261005, batCells: [5, 12, 23, 24, 28, 33], startCell: 0, attempts: 1 },
];

test("neighbours on a non-square board respect width and height", () => {
  assert.deepEqual(neighbourIndices(0, WIDTH, HEIGHT), [1, 4, 5]);
  assert.deepEqual(neighbourIndices(3, WIDTH, HEIGHT), [2, 6, 7]);
  assert.deepEqual(neighbourIndices(5, WIDTH, HEIGHT), [0, 1, 2, 4, 6, 8, 9, 10]);
  assert.deepEqual(neighbourIndices(8, WIDTH, HEIGHT), [4, 5, 9]);
  assert.deepEqual(neighbourIndices(11, WIDTH, HEIGHT), [6, 7, 10]);
  // A row/column swap (3 wide × 4 high) would give a different neighbourhood.
  assert.notDeepEqual(neighbourIndices(3, HEIGHT, WIDTH), [2, 6, 7]);
  assert.throws(() => neighbourIndices(12, WIDTH, HEIGHT), RangeError);
});

test("adjacent bat counts on the non-square board", () => {
  assert.deepEqual(adjacentBatCounts(BAT_CELLS, WIDTH, HEIGHT), EXPECTED_COUNTS);
});

test("flood fill opens through zero cells only", () => {
  const board = {
    width: WIDTH,
    height: HEIGHT,
    adjacentCounts: EXPECTED_COUNTS,
    opened: new Array(WIDTH * HEIGHT).fill(false),
  };
  assert.deepEqual(floodOpen(0, board), [0, 1, 2, 4, 5, 6]);
  assert.deepEqual(floodOpen(11, board), [5, 6, 7, 9, 10, 11]);
  assert.deepEqual(floodOpen(2, board), [2], "a numbered cell opens alone");

  const partlyOpened = { ...board, opened: board.opened.map((_, index) => index === 1) };
  assert.deepEqual(floodOpen(0, partlyOpened), [0, 4, 5], "opened cells are skipped");
  assert.deepEqual(floodOpen(1, partlyOpened), [], "an opened start opens nothing");
});

test("cell names use column letters and 1-based rows", () => {
  assert.equal(cellName(0, 6), "A1");
  assert.equal(cellName(5, 6), "F1");
  assert.equal(cellName(21, 6), "D4");
  assert.equal(cellName(11, WIDTH), "D3");
});

test("generateCave reproduces recorded layouts for fixed seeds", () => {
  for (const { seed, batCells, startCell, attempts } of RECORDED_CAVES) {
    assert.deepEqual(generateCave(seed, DEFAULT_LAYOUT), { batCells, startCell, attempts });
  }
});

test("generated caves have exactly 6 bats and a non-bat zero start cell", () => {
  for (let seed = 0; seed < 200; seed += 1) {
    const { batCells, startCell } = generateCave(seed, DEFAULT_LAYOUT);
    assert.equal(batCells.length, 6);
    assert.equal(new Set(batCells).size, 6);
    assert.ok(batCells.every((index) => index >= 0 && index < 36));
    assert.ok(!batCells.includes(startCell), `seed ${seed}: start is a bat`);
    const counts = adjacentBatCounts(batCells, 6, 6);
    assert.equal(counts[startCell], 0, `seed ${seed}: start is not a zero cell`);
  }
});

test("a dense configuration exercises the retry path", () => {
  const dense = { width: 4, height: 4, bats: 8 };
  const eightAttempts = generateCave(0, dense);
  assert.equal(eightAttempts.attempts, 8);
  assert.deepEqual(eightAttempts.batCells, [0, 1, 2, 4, 6, 11, 14, 15]);
  assert.equal(eightAttempts.startCell, 12);
  assert.equal(adjacentBatCounts(eightAttempts.batCells, 4, 4)[12], 0);

  const twoAttempts = generateCave(2, dense);
  assert.equal(twoAttempts.attempts, 2);
  assert.deepEqual(twoAttempts.batCells, [0, 1, 4, 5, 10, 11, 13, 15]);
  assert.equal(twoAttempts.startCell, 3);
});

test("an impossible configuration throws after the attempt limit", () => {
  assert.throws(() => generateCave(0, { width: 3, height: 3, bats: 8 }), RangeError);
  assert.throws(() => generateCave(0, { width: 3, height: 3, bats: 9 }), RangeError);
  assert.throws(() => generateCave(0, { width: 3, height: 3, bats: 0 }), RangeError);
});
