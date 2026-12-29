import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  MAX_DEPTH,
  assertNormalized,
  idealStepAngle,
  outcomeLabels,
  priceList,
  probeDistribution,
  probeTrajectory,
  selectOutcome,
  wakeCycle,
} from "../../app/src/probe.js";

const TOLERANCE = 1e-12;
const DEPTHS = Array.from({ length: MAX_DEPTH }, (_, index) => index + 1);

const probeReference = JSON.parse(
  readFileSync(new URL("../fixtures/probe_reference.json", import.meta.url), "utf8"),
);

function probabilities(distribution) {
  return distribution.map((entry) => entry.probability);
}

function probabilityOf(distribution, outcome) {
  return distribution.find((entry) => entry.outcome === outcome).probability;
}

function assertClose(actual, expected, tolerance, message) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${message}: ${actual} vs ${expected}`,
  );
}

// Test oracle: a classical photon that hops paths with probability sin²θ per
// cycle (probabilities instead of amplitudes).
function incoherentCrossedIfEmpty(depth) {
  const hopProbability = Math.sin(idealStepAngle(depth)) ** 2;
  let homeProbability = 1;
  let cellProbability = 0;
  for (let cycle = 0; cycle < depth; cycle += 1) {
    [homeProbability, cellProbability] = [
      homeProbability * (1 - hopProbability) + cellProbability * hopProbability,
      homeProbability * hopProbability + cellProbability * (1 - hopProbability),
    ];
  }
  return cellProbability;
}

test("P(crossed | empty) = 1 for N = 1..12", () => {
  for (const depth of DEPTHS) {
    const distribution = probeDistribution(depth, false);
    assertClose(probabilityOf(distribution, "crossed"), 1, TOLERANCE, `N=${depth}`);
    assertClose(probabilityOf(distribution, "home"), 0, TOLERANCE, `N=${depth}`);
    for (const entry of distribution.slice(2)) {
      assert.equal(entry.probability, 0);
    }
  }
});

test("P(photo | bat) = 1/4 at N = 2 and 27/64 at N = 3", () => {
  assertClose(probabilityOf(probeDistribution(2, true), "home"), 1 / 4, TOLERANCE, "N=2");
  assertClose(probabilityOf(probeDistribution(3, true), "home"), 27 / 64, TOLERANCE, "N=3");
});

test("bat distribution matches the closed form, including wake cycles", () => {
  for (const depth of DEPTHS) {
    const theta = idealStepAngle(depth);
    const distribution = probeDistribution(depth, true);
    assert.equal(probabilityOf(distribution, "crossed"), 0);
    assertClose(
      probabilityOf(distribution, "home"),
      Math.cos(theta) ** (2 * depth),
      TOLERANCE,
      `home N=${depth}`,
    );
    for (let cycle = 1; cycle <= depth; cycle += 1) {
      assertClose(
        probabilityOf(distribution, `wake_${cycle}`),
        Math.cos(theta) ** (2 * (cycle - 1)) * Math.sin(theta) ** 2,
        TOLERANCE,
        `wake_${cycle} N=${depth}`,
      );
    }
  }
});

test("distributions agree with the Qiskit fixture to 1e-12", () => {
  assert.equal(probeReference.schema, "roost-probe-reference");
  assert.equal(probeReference.cases.length, 2 * MAX_DEPTH);

  const coveredCases = new Set();
  for (const referenceCase of probeReference.cases) {
    const distribution = probeDistribution(referenceCase.depth, referenceCase.occupied);
    assert.deepEqual(
      distribution.map((entry) => entry.outcome),
      referenceCase.outcomes,
    );
    probabilities(distribution).forEach((probability, index) => {
      assertClose(
        probability,
        referenceCase.probabilities[index],
        TOLERANCE,
        `${referenceCase.outcomes[index]} N=${referenceCase.depth} ` +
          `occupied=${referenceCase.occupied}`,
      );
    });
    coveredCases.add(`${referenceCase.depth}:${referenceCase.occupied}`);
  }
  assert.equal(coveredCases.size, 2 * MAX_DEPTH);
});

test("distributions are normalized and ordered crossed, home, wake_1..N", () => {
  for (const depth of DEPTHS) {
    for (const occupied of [false, true]) {
      const distribution = probeDistribution(depth, occupied);
      assert.deepEqual(
        distribution.map((entry) => entry.outcome),
        outcomeLabels(depth),
      );
      const total = probabilities(distribution).reduce((sum, value) => sum + value, 0);
      assertClose(total, 1, TOLERANCE, `total N=${depth} occupied=${occupied}`);
      assert.ok(probabilities(distribution).every((value) => value >= 0));
    }
  }
});

test("an unnormalized distribution throws instead of being rescaled", () => {
  const leaky = [
    { outcome: "crossed", probability: 0 },
    { outcome: "home", probability: 0.25 },
    { outcome: "wake_1", probability: 0.5 },
    { outcome: "wake_2", probability: 0.25 - 1e-9 },
  ];
  assert.throws(() => assertNormalized(leaky), RangeError);
  assert.throws(() => selectOutcome(leaky, 0), RangeError);

  const negative = [
    { outcome: "crossed", probability: 1.1 },
    { outcome: "home", probability: -0.1 },
  ];
  assert.throws(() => assertNormalized(negative), RangeError);
});

test("invalid depths raise RangeError", () => {
  for (const depth of [0, 13, 2.5, -1, Number.NaN]) {
    assert.throws(() => probeDistribution(depth, true), RangeError, `depth ${depth}`);
    assert.throws(() => probeDistribution(depth, false), RangeError, `depth ${depth}`);
    assert.throws(() => idealStepAngle(depth), RangeError, `depth ${depth}`);
    assert.throws(() => priceList(depth), RangeError, `depth ${depth}`);
  }
  assert.throws(() => probeDistribution(4, "yes"), TypeError);
});

test("the half-angle stepAngle gives P(crossed | empty) ≈ 0.5", () => {
  // Forgetting Qiskit's RY(φ) = rotation by φ/2 convention halves θ.
  for (const depth of DEPTHS) {
    const halfAngle = idealStepAngle(depth) / 2;
    const crossed = probabilityOf(probeDistribution(depth, false, halfAngle), "crossed");
    assertClose(crossed, 0.5, TOLERANCE, `N=${depth}`);
    assert.ok(Math.abs(crossed - 1) > 0.4, "the main check would catch this bug");
  }
});

test("an incoherent hopping model gives a different P(crossed | empty) for N ≥ 2", () => {
  assertClose(incoherentCrossedIfEmpty(1), 1, TOLERANCE, "N=1 coincides");
  assertClose(incoherentCrossedIfEmpty(2), 0.5, TOLERANCE, "N=2");
  for (const depth of DEPTHS.filter((value) => value >= 2)) {
    const coherent = probabilityOf(probeDistribution(depth, false), "crossed");
    assert.ok(
      coherent - incoherentCrossedIfEmpty(depth) > 0.4,
      `N=${depth}: incoherent ${incoherentCrossedIfEmpty(depth)}`,
    );
  }
});

test("price list depends only on depth", () => {
  const depthEight = priceList(8);
  assert.deepEqual(Object.keys(depthEight).sort(), [
    "depth",
    "openIfEmpty",
    "photoIfBat",
    "wakeIfBat",
  ]);
  assertClose(depthEight.photoIfBat, 0.733133440547323, 1e-12, "photo N=8");
  assertClose(depthEight.photoIfBat + depthEight.wakeIfBat, 1, TOLERANCE, "sum");
  assertClose(depthEight.openIfEmpty, 1, TOLERANCE, "open");
  assert.equal(priceList.length, 1);
  assertClose(priceList(1).wakeIfBat, 1, TOLERANCE, "depth 1 always wakes");
});

test("selectOutcome handles draw 0, 2^32 − 1 and exact cumulative edges", () => {
  // Dyadic probabilities make the cumulative edges exact in binary.
  const dyadic = [
    { outcome: "crossed", probability: 0 },
    { outcome: "home", probability: 0.25 },
    { outcome: "wake_1", probability: 0.5 },
    { outcome: "wake_2", probability: 0.25 },
  ];
  assert.equal(selectOutcome(dyadic, 0), "home", "zero-probability crossed is skipped");
  assert.equal(selectOutcome(dyadic, 2 ** 30 - 1), "home");
  assert.equal(selectOutcome(dyadic, 2 ** 30), "wake_1", "u equal to an edge moves on");
  assert.equal(selectOutcome(dyadic, 3 * 2 ** 30 - 1), "wake_1");
  assert.equal(selectOutcome(dyadic, 3 * 2 ** 30), "wake_2");
  assert.equal(selectOutcome(dyadic, 2 ** 32 - 1), "wake_2");

  const empty = probeDistribution(12, false);
  assert.equal(selectOutcome(empty, 0), "crossed");
  assert.equal(selectOutcome(empty, 2 ** 32 - 1), "crossed", "home stays unreachable");

  const batDepthTwo = probeDistribution(2, true);
  assert.equal(selectOutcome(batDepthTwo, 0), "home");
  assert.equal(selectOutcome(batDepthTwo, 2 ** 32 - 1), "wake_2");

  for (const draw of [-1, 2 ** 32, 1.5, Number.NaN]) {
    assert.throws(() => selectOutcome(dyadic, draw), RangeError);
  }
});

test("selectOutcome frequencies follow the distribution on an even grid of draws", () => {
  const distribution = probeDistribution(4, true);
  const gridSize = 2 ** 16;
  const counts = new Map();
  for (let step = 0; step < gridSize; step += 1) {
    const outcome = selectOutcome(distribution, step * 2 ** 16);
    counts.set(outcome, (counts.get(outcome) ?? 0) + 1);
  }
  for (const { outcome, probability } of distribution) {
    assertClose((counts.get(outcome) ?? 0) / gridSize, probability, 2 / gridSize, outcome);
  }
});

test("trajectory shapes for empty, surviving and absorbed branches", () => {
  const emptyPath = probeTrajectory(6, false, "crossed");
  assert.equal(emptyPath.cycles.length, 6);
  assert.equal(emptyPath.detector, "crossed");
  emptyPath.cycles.forEach(({ cycle, cellAfterSplitter, cellAfterInteraction }) => {
    assertClose(cellAfterSplitter, Math.sin(cycle * idealStepAngle(6)) ** 2, TOLERANCE, "empty");
    assert.equal(cellAfterInteraction, cellAfterSplitter);
  });
  assertClose(emptyPath.cycles.at(-1).cellAfterSplitter, 1, TOLERANCE, "ends crossed");

  const sinSquared = Math.sin(idealStepAngle(8)) ** 2;
  const photoPath = probeTrajectory(8, true, "home");
  assert.equal(photoPath.cycles.length, 8);
  assert.equal(photoPath.detector, "home");
  for (const { cellAfterSplitter, cellAfterInteraction, absorbed } of photoPath.cycles) {
    assertClose(cellAfterSplitter, sinSquared, TOLERANCE, "rises to sin²θ");
    assert.equal(cellAfterInteraction, 0, "snaps back");
    assert.equal(absorbed, false);
  }

  const wakePath = probeTrajectory(8, true, "wake_3");
  assert.equal(wakePath.cycles.length, 3);
  assert.equal(wakePath.absorbedCycle, 3);
  assert.equal(wakePath.detector, null);
  assert.deepEqual(
    wakePath.cycles.map((entry) => entry.absorbed),
    [false, false, true],
  );
  assert.equal(wakePath.cycles.at(-1).cellAfterInteraction, null);

  assert.throws(() => probeTrajectory(4, false, "home"), RangeError);
  assert.throws(() => probeTrajectory(4, true, "crossed"), RangeError);
  assert.throws(() => probeTrajectory(4, true, "wake_5"), RangeError);
});

test("wakeCycle parses wake labels only", () => {
  assert.equal(wakeCycle("wake_1"), 1);
  assert.equal(wakeCycle("wake_12"), 12);
  assert.equal(wakeCycle("home"), null);
  assert.equal(wakeCycle("crossed"), null);
  assert.equal(wakeCycle("wake_0"), null);
});
