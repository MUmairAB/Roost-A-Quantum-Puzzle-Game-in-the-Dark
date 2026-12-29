import test from "node:test";
import assert from "node:assert/strict";

import { applyAction, createRound } from "../../app/src/game.js";
import { MAX_DEPTH } from "../../app/src/probe.js";
import {
  ANIMATION_BUDGET_MS,
  HONESTY_LABELS,
  buildProbeAnimation,
  buildViewModel,
  formatPercent,
  introRulesText,
  locationHashForSeed,
  outcomeMessage,
  seedFromLocationHash,
} from "../../app/src/view_model.js";

// Two 4 × 3 caves that differ at C3 (10): empty in the first, a bat in the
// second. C3 is dark in both after the free start patch.
const SMALL_CONFIG = { width: 4, height: 3, bats: 2, battery: 20, hearts: 2, maxDepth: 12 };
const C3 = 10;

function constantRng(draw) {
  return { nextUint32: () => draw };
}

function smallRound(batCells, draw = 0) {
  return createRound({
    seed: 99,
    config: SMALL_CONFIG,
    cave: { batCells, startCell: 0 },
    probeRng: constantRng(draw),
  });
}

test("price list and labels are identical whether the selected cell holds a bat or not", () => {
  const emptyAtC3 = smallRound([3, 8]);
  const batAtC3 = smallRound([3, 10]);
  assert.equal(emptyAtC3.opened[C3], false);
  assert.equal(batAtC3.opened[C3], false);

  for (let depth = 1; depth <= MAX_DEPTH; depth += 1) {
    const emptyView = buildViewModel(emptyAtC3, { cell: C3, depth });
    const batView = buildViewModel(batAtC3, { cell: C3, depth });
    assert.deepEqual(emptyView.priceList, batView.priceList, `depth ${depth}`);
    assert.deepEqual(emptyView.selection, batView.selection, `depth ${depth}`);
    assert.deepEqual(emptyView.cells[C3], batView.cells[C3], `depth ${depth}`);
    assert.deepEqual(emptyView.statusItems.slice(0, 4), batView.statusItems.slice(0, 4));
  }

  // Marking is equally uninformative.
  const markedEmpty = applyAction(emptyAtC3, { type: "mark", cell: C3 }).state;
  const markedBat = applyAction(batAtC3, { type: "mark", cell: C3 }).state;
  const markedEmptyView = buildViewModel(markedEmpty, { cell: C3, depth: 8 });
  const markedBatView = buildViewModel(markedBat, { cell: C3, depth: 8 });
  assert.deepEqual(markedEmptyView.cells[C3], markedBatView.cells[C3]);
  assert.equal(markedBatView.cells[C3].ariaLabel, "C3, dark, marked");
  assert.equal(markedBatView.selection.markLabel, "Unmark");
});

test("price list text follows the design table", () => {
  const expectedPhotoText = { 1: "0%", 2: "25%", 4: "53%", 6: "66%", 8: "73%", 10: "78%", 12: "81%" };
  const state = smallRound([3, 8]);
  for (const [depth, photoText] of Object.entries(expectedPhotoText)) {
    const { priceList } = buildViewModel(state, { cell: C3, depth: Number(depth) });
    assert.equal(priceList.photoText, photoText, `depth ${depth}`);
    assert.equal(priceList.openText, "100%");
  }
  const depthOne = buildViewModel(state, { cell: C3, depth: 1 }).priceList;
  assert.equal(depthOne.ifBat, "If a bat is here: 0% photo, 100% wakes.");
  const depthEight = buildViewModel(state, { cell: C3, depth: 8 }).priceList;
  assert.equal(depthEight.ifBat, "If a bat is here: 73% photo, 27% wakes.");
  assert.equal(depthEight.heading, "Depth 8 costs 8 battery");
});

test("formatPercent: exact 0 and 1 within 1e-12, otherwise <1%, >99% or rounded", () => {
  assert.equal(formatPercent(0), "0%");
  assert.equal(formatPercent(1e-13), "0%");
  assert.equal(formatPercent(-1e-13), "0%");
  assert.equal(formatPercent(3.749399456654644e-33), "0%");
  assert.equal(formatPercent(1), "100%");
  assert.equal(formatPercent(1 - 1e-13), "100%");
  assert.equal(formatPercent(1 + 1e-13), "100%");
  assert.equal(formatPercent(0.9999999999999989), "100%");

  assert.equal(formatPercent(2e-12), "<1%");
  assert.equal(formatPercent(0.004), "<1%");
  assert.equal(formatPercent(1 - 2e-12), ">99%");
  assert.equal(formatPercent(0.996), ">99%");

  assert.equal(formatPercent(0.25), "25%");
  assert.equal(formatPercent(0.733133440547323), "73%");
  assert.equal(formatPercent(0.0151), "2%");
  assert.equal(formatPercent(0.984), "98%");

  for (const invalid of [-0.01, 1.01, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => formatPercent(invalid), RangeError);
  }
});

test("honesty labels are present", () => {
  const view = buildViewModel(smallRound([3, 8]), { cell: C3, depth: 4 });
  assert.equal(view.honesty, HONESTY_LABELS);
  assert.match(HONESTY_LABELS.model, /Simulated ideal amplitudes/);
  assert.match(HONESTY_LABELS.randomness, /seeded pseudo-random/);
  assert.match(HONESTY_LABELS.randomness, /not physical randomness/);
  assert.equal(
    HONESTY_LABELS.animation,
    "Simulated photon — a real experiment cannot display this mid-flight.",
  );
  assert.match(HONESTY_LABELS.metaphor, /Visual metaphor/);
  assert.match(HONESTY_LABELS.metaphor, /real bats are not/);

  const probeEvent = { type: "probe", cell: C3, depth: 4, occupied: true, outcome: "home" };
  assert.equal(buildProbeAnimation(probeEvent, 4).label, HONESTY_LABELS.animation);
});

test("status bar, cells and selection reflect public state", () => {
  const state = smallRound([3, 8]);
  const view = buildViewModel(state, { cell: 0, depth: 3 });
  assert.deepEqual(
    view.statusItems.map((item) => [item.label, item.value]),
    [
      ["Battery", "20 / 20"],
      ["Hearts", "2 / 2"],
      ["Photos", "0 / 2"],
      ["Bats left", "2"],
      ["Cave", "00000063"],
    ],
  );
  assert.deepEqual(view.columnLabels, ["A", "B", "C", "D"]);
  assert.deepEqual(view.rowLabels, ["1", "2", "3"]);
  assert.equal(view.cells[0].ariaLabel, "A1, lit, no bats nearby");
  assert.equal(view.cells[2].ariaLabel, "C1, lit, 1 bat nearby");
  assert.equal(view.cells[2].text, "1");
  assert.equal(view.cells[3].ariaLabel, "D1, dark");
  assert.equal(view.selection.canFire, false);
  assert.equal(view.selection.fireBlockedReason, "A1 is already lit. Choose a dark cell.");
  assert.equal(view.selection.canMark, false);
  assert.equal(view.result, null);

  const tooDeep = buildViewModel(
    applyAction(state, { type: "probe", cell: 7, depth: 12 }).state,
    { cell: 3, depth: 9 },
  );
  assert.equal(tooDeep.selection.canFire, false);
  assert.equal(tooDeep.selection.fireBlockedReason, "Depth 9 needs 9 battery; 8 left.");

  assert.throws(() => buildViewModel(state, { cell: 12, depth: 1 }), RangeError);
  assert.throws(() => buildViewModel(state, { cell: 0, depth: 13 }), RangeError);
});

test("outcome lines for crossed, photo, wake and the round end", () => {
  const crossedEvents = [
    { type: "probe", cell: 7, depth: 1, outcome: "crossed", adjacentCount: 2, openedCells: [7] },
  ];
  assert.equal(outcomeMessage(crossedEvents, 6), "B2: Empty — the photon crossed. 2 bats nearby.");

  const floodEvents = [
    { type: "probe", cell: 0, depth: 1, outcome: "crossed", adjacentCount: 0, openedCells: [0, 1, 6, 7] },
  ];
  assert.equal(
    outcomeMessage(floodEvents, 6),
    "A1: Empty — the photon crossed. No bats nearby. 4 cells lit.",
  );

  const photoEvents = [
    { type: "probe", cell: 20, depth: 8, outcome: "home", outcomeProbability: 0.733133440547323 },
  ];
  assert.equal(
    outcomeMessage(photoEvents, 6),
    "C4: Photographed! The bat slept through it (73% chance).",
  );

  const wakeEvents = [
    { type: "probe", cell: 28, depth: 10, outcome: "wake_6", wakeCycle: 6 },
    { type: "round_end", status: "lost_woke" },
  ];
  assert.equal(
    outcomeMessage(wakeEvents, 6),
    "E5: Squeak! The bat absorbed the photon on cycle 6 and flew off. −1 heart. " +
      "The colony wakes!",
  );
  assert.equal(outcomeMessage([{ type: "mark", cell: 3, marked: true }], 6), "D1 marked as a suspected bat.");
});

test("the result view lists every probe and the final numbers", () => {
  const state = smallRound([3, 8], 0);
  const afterProbes = [
    { type: "probe", cell: 7, depth: 1 },
    { type: "probe", cell: 3, depth: 4 },
    { type: "probe", cell: 8, depth: 2 },
  ].reduce((current, action) => applyAction(current, action).state, state);
  assert.equal(afterProbes.status, "won");

  const view = buildViewModel(afterProbes, { cell: 3, depth: 4 });
  assert.equal(view.result.title, "Every bat accounted for!");
  assert.deepEqual(
    view.result.stats.map((item) => item.value),
    ["2 of 2", "2 of 2", "13 of 20", "00000063"],
  );
  assert.deepEqual(view.result.probeLines, [
    "1. D2, depth 1: empty, the photon crossed and the cell opened.",
    "2. D1, depth 4: photographed (53% photo chance).",
    "3. A3, depth 2: photographed (25% photo chance).",
  ]);
  assert.equal(view.cells[3].kind, "photographed");
  assert.equal(view.cells[11].kind, "revealed", "all cells are revealed at the end");
  assert.equal(view.selection.canFire, false);
});

test("the intro states the win rule that the reducer applies", () => {
  const rules = introRulesText(SMALL_CONFIG);
  assert.match(rules, /Each bat you wake costs a heart\./);
  assert.match(
    rules,
    /You win if you photograph or wake every bat with at least one heart left\./,
  );
  assert.match(
    rules,
    /You lose if no hearts are left, or if the battery runs out while bats are left\./,
  );

  // Draw 2^31 (u = 0.5) wakes a bat at depth 2 and photographs one at depth 12:
  // one wake and one photo with a heart left is a win, as the intro says.
  const won = [
    { type: "probe", cell: 3, depth: 2 },
    { type: "probe", cell: 8, depth: 12 },
  ].reduce((current, action) => applyAction(current, action).state, smallRound([3, 8], 2 ** 31));
  assert.deepEqual([won.status, won.photos, won.woken, won.hearts], ["won", 1, 1, 1]);
  assert.equal(buildViewModel(won, { cell: 3, depth: 1 }).result.title, "Every bat accounted for!");
});

test("probe animation stays within 1.5 s and follows the trajectory", () => {
  for (let depth = 1; depth <= MAX_DEPTH; depth += 1) {
    const outcomes = [
      { occupied: false, outcome: "crossed" },
      { occupied: true, outcome: "home" },
      { occupied: true, outcome: `wake_${depth}` },
    ];
    for (const { occupied, outcome } of outcomes) {
      const animation = buildProbeAnimation({ cell: 0, depth, occupied, outcome }, 6);
      assert.ok(animation.totalMs <= ANIMATION_BUDGET_MS, `${depth} ${outcome}`);
      assert.ok(animation.frameMs > 0);
    }
  }
  const photo = buildProbeAnimation({ cell: 0, depth: 8, occupied: true, outcome: "home" }, 6);
  assert.equal(photo.frames.length, 16, "rise and snap back each cycle");
  assert.equal(photo.finalCaption, "The home detector clicked: photo taken.");
  const empty = buildProbeAnimation({ cell: 0, depth: 8, occupied: false, outcome: "crossed" }, 6);
  assert.equal(empty.frames.length, 8);
  assert.equal(empty.frames.at(-1).cellText, "100%");
});

test("cave code travels in the location hash", () => {
  assert.equal(locationHashForSeed(0x0135288d), "#cave=0135288d");
  assert.equal(seedFromLocationHash("#cave=0135288d"), 0x0135288d);
  assert.equal(seedFromLocationHash("#cave=xyz"), null);
  assert.equal(seedFromLocationHash(""), null);
  assert.equal(seedFromLocationHash("#other=0135288d"), null);
});
