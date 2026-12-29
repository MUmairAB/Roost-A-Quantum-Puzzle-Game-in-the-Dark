// Quantum Zeno probe model: one photon in two paths with real amplitudes
// [home, cell]. Distributions come from stepping amplitudes cycle by cycle; the
// closed forms in the tests check it independently.

export const MAX_DEPTH = 12;
export const NORMALIZATION_TOLERANCE = 1e-12;

const UINT32_LIMIT = 2 ** 32;

function assertDepth(depth) {
  if (!Number.isInteger(depth) || depth < 1 || depth > MAX_DEPTH) {
    throw new RangeError(`depth must be an integer from 1 to ${MAX_DEPTH}`);
  }
}

function assertOccupied(occupied) {
  if (typeof occupied !== "boolean") {
    throw new TypeError("occupied must be a boolean");
  }
}

/** Per-cycle beam-splitter angle θ = π/(2N): a free photon crosses after N cycles. */
export function idealStepAngle(depth) {
  assertDepth(depth);
  return Math.PI / (2 * depth);
}

/** Outcome labels in the fixed order: crossed, home, wake_1 … wake_N. */
export function outcomeLabels(depth) {
  assertDepth(depth);
  const wakeLabels = Array.from({ length: depth }, (_, index) => `wake_${index + 1}`);
  return ["crossed", "home", ...wakeLabels];
}

/** Absorption cycle k for a wake_k outcome, or null for crossed and home. */
export function wakeCycle(outcome) {
  const match = /^wake_([1-9][0-9]*)$/.exec(outcome);
  return match ? Number(match[1]) : null;
}

/** Throw unless the probabilities sum to 1 within 1e-12; never clip or rescale. */
export function assertNormalized(distribution) {
  let total = 0;
  for (const { probability } of distribution) {
    if (!Number.isFinite(probability) || probability < -NORMALIZATION_TOLERANCE) {
      throw new RangeError(`invalid probability ${probability}`);
    }
    total += probability;
  }
  if (Math.abs(total - 1) > NORMALIZATION_TOLERANCE) {
    throw new RangeError(`probe distribution sums to ${total}, not 1`);
  }
}

/**
 * Outcome distribution of a depth-N probe as [{ outcome, probability }] in the
 * fixed order. A bat is a perfect absorber on the cell path, i.e. a projective
 * path measurement after each beam-splitter rotation.
 */
export function probeDistribution(depth, occupied, stepAngle = idealStepAngle(depth)) {
  assertDepth(depth);
  assertOccupied(occupied);
  if (!Number.isFinite(stepAngle)) {
    throw new RangeError("stepAngle must be finite");
  }

  const cosine = Math.cos(stepAngle);
  const sine = Math.sin(stepAngle);
  let homeAmplitude = 1;
  let cellAmplitude = 0;
  // Probability that the photon has not been absorbed before the current cycle.
  let survivalProbability = 1;
  const wakeProbabilities = [];

  for (let cycle = 1; cycle <= depth; cycle += 1) {
    // Beam splitter R(θ) = [[cos θ, −sin θ], [sin θ, cos θ]] on [home, cell].
    [homeAmplitude, cellAmplitude] = [
      cosine * homeAmplitude - sine * cellAmplitude,
      sine * homeAmplitude + cosine * cellAmplitude,
    ];

    if (occupied) {
      // Absorption with probability cell²; survival projects the state onto
      // [1, 0] and its probability home² is carried, not hidden by rescaling.
      wakeProbabilities.push(survivalProbability * cellAmplitude * cellAmplitude);
      survivalProbability *= homeAmplitude * homeAmplitude;
      homeAmplitude = 1;
      cellAmplitude = 0;
    } else {
      wakeProbabilities.push(0);
    }
  }

  // Final detection in the path basis, weighted by the probability of reaching it.
  const crossedProbability = survivalProbability * cellAmplitude * cellAmplitude;
  const homeProbability = survivalProbability * homeAmplitude * homeAmplitude;

  const distribution = outcomeLabels(depth).map((outcome, index) => ({
    outcome,
    probability:
      index === 0
        ? crossedProbability
        : index === 1
          ? homeProbability
          : wakeProbabilities[index - 2],
  }));
  assertNormalized(distribution);
  return Object.freeze(distribution.map(Object.freeze));
}

function probabilityOf(distribution, outcome) {
  return distribution.find((entry) => entry.outcome === outcome).probability;
}

/**
 * Conditional odds shown before a probe. It takes no cell argument, so it cannot
 * reveal whether the probed cell holds a bat.
 */
export function priceList(depth) {
  const batDistribution = probeDistribution(depth, true);
  const emptyDistribution = probeDistribution(depth, false);
  const wakeIfBat = batDistribution
    .filter((entry) => wakeCycle(entry.outcome) !== null)
    .reduce((total, entry) => total + entry.probability, 0);
  return Object.freeze({
    depth,
    photoIfBat: probabilityOf(batDistribution, "home"),
    wakeIfBat,
    openIfEmpty: probabilityOf(emptyDistribution, "crossed"),
  });
}

/**
 * Inverse-CDF choice: u = draw / 2^32 ∈ [0, 1), then the first outcome in the
 * fixed order whose cumulative probability exceeds u.
 */
export function selectOutcome(distribution, drawUint32) {
  if (!Number.isInteger(drawUint32) || drawUint32 < 0 || drawUint32 >= UINT32_LIMIT) {
    throw new RangeError("draw must be an unsigned 32-bit integer");
  }
  assertNormalized(distribution);

  const uniform = drawUint32 / UINT32_LIMIT;
  let cumulativeProbability = 0;
  for (const { outcome, probability } of distribution) {
    cumulativeProbability += probability;
    if (cumulativeProbability > uniform) {
      return outcome;
    }
  }
  // Unreachable while the total is within 1e-12 of 1 and u ≤ 1 − 2^−32.
  throw new RangeError("no outcome selected");
}

/**
 * Per-cycle path probabilities of the branch that actually happened, for the
 * animation only. Each cycle reports the cell-path probability after the beam
 * splitter and after the cell interaction.
 */
export function probeTrajectory(depth, occupied, outcome) {
  assertDepth(depth);
  assertOccupied(occupied);
  const absorbedCycle = wakeCycle(outcome);

  if (!occupied && outcome !== "crossed") {
    throw new RangeError(`outcome ${outcome} is impossible for an empty cell`);
  }
  if (occupied && outcome !== "home" && (absorbedCycle === null || absorbedCycle > depth)) {
    throw new RangeError(`outcome ${outcome} is impossible for a bat at depth ${depth}`);
  }

  const stepAngle = idealStepAngle(depth);
  const cosine = Math.cos(stepAngle);
  const sine = Math.sin(stepAngle);
  const lastCycle = absorbedCycle ?? depth;
  let homeAmplitude = 1;
  let cellAmplitude = 0;
  const cycles = [];

  for (let cycle = 1; cycle <= lastCycle; cycle += 1) {
    [homeAmplitude, cellAmplitude] = [
      cosine * homeAmplitude - sine * cellAmplitude,
      sine * homeAmplitude + cosine * cellAmplitude,
    ];
    const cellAfterSplitter = cellAmplitude * cellAmplitude;
    const absorbed = cycle === absorbedCycle;

    if (occupied && !absorbed) {
      // Conditioned on survival, the photon snaps back onto the home path.
      homeAmplitude = 1;
      cellAmplitude = 0;
    }
    cycles.push({
      cycle,
      cellAfterSplitter,
      cellAfterInteraction: absorbed ? null : cellAmplitude * cellAmplitude,
      absorbed,
    });
  }

  return {
    depth,
    occupied,
    outcome,
    absorbedCycle,
    detector: absorbedCycle === null ? outcome : null,
    cycles,
  };
}
