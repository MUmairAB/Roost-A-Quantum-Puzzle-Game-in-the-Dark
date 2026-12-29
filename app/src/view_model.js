// Presentation logic without the DOM: what each cell, panel and message shows.
// Hidden cave contents never reach the view model while the round is playing,
// except through outcomes that the player has already seen.

import { cellName } from "./board.js";
import { priceList, probeTrajectory, wakeCycle } from "./probe.js";
import { formatCaveCode, parseCaveCode } from "./random.js";

export const ANIMATION_BUDGET_MS = 1500;
const ANIMATION_HOLD_MS = 300;
const ANIMATION_MAX_FRAME_MS = 110;
const EDGE_TOLERANCE = 1e-12;

export const HONESTY_LABELS = Object.freeze({
  model:
    "Simulated ideal amplitudes: an exact double-precision model of a lossless " +
    "interferometer and a perfect absorber, computed in your browser.",
  randomness:
    "Sampled outcome (seeded pseudo-random): one PCG32 draw per probe from the " +
    "ideal odds. The cave code reproduces every outcome; this is not physical " +
    "randomness.",
  animation: "Simulated photon — a real experiment cannot display this mid-flight.",
  metaphor:
    "Visual metaphor: the bats, cave and camera are a story. A bat here is an " +
    "idealized perfect single-photon absorber; real bats are not. No quantum " +
    "computer or cloud service is used.",
});

const RESULT_TITLES = Object.freeze({
  won: "Every bat accounted for!",
  lost_woke: "The colony wakes!",
  lost_battery: "Lantern out.",
});

/**
 * Percent text for a probability. Exactly 0 or 1 (within 1e-12) shows 0% or
 * 100%; anything else that would round to 0% or 100% shows <1% or >99%.
 */
export function formatPercent(probability) {
  if (
    !Number.isFinite(probability) ||
    probability < -EDGE_TOLERANCE ||
    probability > 1 + EDGE_TOLERANCE
  ) {
    throw new RangeError(`probability ${probability} is outside [0, 1]`);
  }
  if (Math.abs(probability) <= EDGE_TOLERANCE) {
    return "0%";
  }
  if (Math.abs(probability - 1) <= EDGE_TOLERANCE) {
    return "100%";
  }
  const percent = Math.round(probability * 100);
  if (percent < 1) {
    return "<1%";
  }
  if (percent > 99) {
    return ">99%";
  }
  return `${percent}%`;
}

function batsNearbyText(count) {
  if (count === 0) {
    return "no bats nearby";
  }
  return count === 1 ? "1 bat nearby" : `${count} bats nearby`;
}

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Seed from a location hash such as "#cave=0135288d", or null. */
export function seedFromLocationHash(hash) {
  const match = /^#cave=(.*)$/.exec(hash ?? "");
  return match ? parseCaveCode(match[1]) : null;
}

export function locationHashForSeed(seed) {
  return `#cave=${formatCaveCode(seed)}`;
}

/** Intro rules sentence for a round config. */
export function introRulesText({ width, height, bats, battery, hearts }) {
  return (
    `The cave is ${width} × ${height} with ${bats} hidden bats. Lit cells count ` +
    "neighbouring bats. Pick a dark cell and a depth: deeper probes cost more " +
    `battery and wake bats less often. You start with ${battery} battery and ` +
    `${hearts} hearts. Each bat you wake costs a heart. You win if you photograph ` +
    "or wake every bat with at least one heart left. You lose if no hearts are " +
    "left, or if the battery runs out while bats are left."
  );
}

function describeCell(state, index, isRevealed, isSelected) {
  const { width } = state.config;
  const name = cellName(index, width);
  const resolution = state.resolution[index];
  const count = state.adjacentCounts[index];
  const base = { index, name, selected: isSelected, marked: false, count: null, text: "" };

  if (resolution === "photographed") {
    return { ...base, kind: "photographed", icon: "photo", ariaLabel: `${name}, photographed bat` };
  }
  if (resolution === "woken") {
    return { ...base, kind: "woken", icon: "woken", ariaLabel: `${name}, woken bat, flew off` };
  }
  if (state.opened[index]) {
    return {
      ...base,
      kind: "open",
      icon: null,
      count,
      text: count > 0 ? String(count) : "",
      ariaLabel: `${name}, lit, ${batsNearbyText(count)}`,
    };
  }
  if (isRevealed) {
    if (state.batCells.includes(index)) {
      return { ...base, kind: "missed", icon: "bat", ariaLabel: `${name}, bat not found` };
    }
    return {
      ...base,
      kind: "revealed",
      icon: null,
      count,
      text: count > 0 ? String(count) : "",
      ariaLabel: `${name}, empty, ${batsNearbyText(count)}`,
    };
  }
  const marked = state.marked[index];
  return {
    ...base,
    kind: "dark",
    icon: marked ? "mark" : null,
    marked,
    ariaLabel: marked ? `${name}, dark, marked` : `${name}, dark`,
  };
}

function describePriceList(depth) {
  const prices = priceList(depth);
  const photoText = formatPercent(prices.photoIfBat);
  const wakeText = formatPercent(prices.wakeIfBat);
  const openText = formatPercent(prices.openIfEmpty);
  return {
    depth,
    cost: depth,
    photoText,
    wakeText,
    openText,
    heading: `Depth ${depth} costs ${depth} battery`,
    ifBat: `If a bat is here: ${photoText} photo, ${wakeText} wakes.`,
    ifEmpty: `If empty: the photon crosses and the cell opens (${openText}).`,
    note: "The odds never tell you whether a bat is actually there.",
  };
}

function fireBlockedReason(state, cell, depth) {
  if (state.status !== "playing") {
    return "The round is over.";
  }
  const name = cellName(cell, state.config.width);
  if (state.opened[cell]) {
    return `${name} is already lit. Choose a dark cell.`;
  }
  if (state.resolution[cell] !== null) {
    return `The bat at ${name} has already been found.`;
  }
  if (depth > state.battery) {
    return `Depth ${depth} needs ${depth} battery; ${state.battery} left.`;
  }
  return null;
}

function probeHistoryLine(action, position, width) {
  const name = cellName(action.cell, width);
  const prefix = `${position}. ${name}, depth ${action.depth}:`;
  const probabilityOf = (label) =>
    action.distribution.find((entry) => entry.outcome === label).probability;

  if (action.outcome === "crossed") {
    return `${prefix} empty, the photon crossed and the cell opened.`;
  }
  if (action.outcome === "home") {
    return `${prefix} photographed (${formatPercent(probabilityOf("home"))} photo chance).`;
  }
  const wakeChance = action.distribution
    .filter((entry) => wakeCycle(entry.outcome) !== null)
    .reduce((total, entry) => total + entry.probability, 0);
  return (
    `${prefix} woke on cycle ${action.wakeCycle} ` +
    `(${formatPercent(wakeChance)} wake chance), −1 heart.`
  );
}

function describeResult(state) {
  const { bats, hearts: heartsMax, battery: batteryMax, width } = state.config;
  const probes = state.actions.filter((action) => action.type === "probe");
  return {
    status: state.status,
    title: RESULT_TITLES[state.status],
    stats: [
      { key: "photos", label: "Photos", value: `${state.photos} of ${bats}` },
      { key: "hearts", label: "Hearts left", value: `${state.hearts} of ${heartsMax}` },
      { key: "battery", label: "Battery left", value: `${state.battery} of ${batteryMax}` },
      { key: "cave", label: "Cave code", value: formatCaveCode(state.seed) },
    ],
    probeLines: probes.map((action, index) => probeHistoryLine(action, index + 1, width)),
  };
}

/**
 * Everything the UI renders for a state and a selection { cell, depth }. The
 * price list and the selected dark cell's labels depend only on public state.
 */
export function buildViewModel(state, selection) {
  const { width, height, bats, battery: batteryMax, hearts: heartsMax, maxDepth } =
    state.config;
  const { cell, depth } = selection;
  if (!Number.isInteger(cell) || cell < 0 || cell >= width * height) {
    throw new RangeError("selected cell is outside the cave");
  }
  if (!Number.isInteger(depth) || depth < 1 || depth > maxDepth) {
    throw new RangeError(`depth must be from 1 to ${maxDepth}`);
  }

  const isPlaying = state.status === "playing";
  const isRevealed = !isPlaying;
  const caveCode = formatCaveCode(state.seed);
  const batsLeft = bats - state.photos - state.woken;
  const blockedReason = fireBlockedReason(state, cell, depth);
  const selectedName = cellName(cell, width);
  const selectedIsDark = !state.opened[cell] && state.resolution[cell] === null;

  return {
    status: state.status,
    isPlaying,
    caveCode,
    width,
    height,
    columnLabels: Array.from({ length: width }, (_, column) =>
      String.fromCharCode(65 + column),
    ),
    rowLabels: Array.from({ length: height }, (_, row) => String(row + 1)),
    statusItems: [
      { key: "battery", label: "Battery", value: `${state.battery} / ${batteryMax}` },
      { key: "hearts", label: "Hearts", value: `${state.hearts} / ${heartsMax}` },
      { key: "photos", label: "Photos", value: `${state.photos} / ${bats}` },
      { key: "bats", label: "Bats left", value: String(batsLeft) },
      { key: "cave", label: "Cave", value: caveCode },
    ],
    cells: state.opened.map((_, index) =>
      describeCell(state, index, isRevealed, index === cell),
    ),
    selection: {
      cell,
      name: selectedName,
      depth,
      depthMin: 1,
      depthMax: maxDepth,
      canDecrease: depth > 1,
      canIncrease: depth < maxDepth,
      canFire: blockedReason === null,
      fireLabel: `Fire at ${selectedName}`,
      fireBlockedReason: blockedReason,
      canMark: isPlaying && selectedIsDark,
      markLabel: selectedIsDark && state.marked[cell] ? "Unmark" : "Mark",
      summary: `Selected ${selectedName}, depth ${depth}.`,
    },
    priceList: describePriceList(depth),
    honesty: HONESTY_LABELS,
    result: isRevealed ? describeResult(state) : null,
  };
}

/** Outcome line for the events of one action, as read by the live region. */
export function outcomeMessage(events, width) {
  const parts = [];
  for (const event of events) {
    if (event.type === "mark") {
      const name = cellName(event.cell, width);
      parts.push(event.marked ? `${name} marked as a suspected bat.` : `${name} unmarked.`);
    } else if (event.type === "probe") {
      const name = cellName(event.cell, width);
      if (event.outcome === "crossed") {
        const litText =
          event.openedCells.length > 1 ? ` ${event.openedCells.length} cells lit.` : "";
        parts.push(
          `${name}: Empty — the photon crossed. ` +
            `${capitalize(batsNearbyText(event.adjacentCount))}.${litText}`,
        );
      } else if (event.outcome === "home") {
        parts.push(
          `${name}: Photographed! The bat slept through it ` +
            `(${formatPercent(event.outcomeProbability)} chance).`,
        );
      } else {
        parts.push(
          `${name}: Squeak! The bat absorbed the photon on cycle ${event.wakeCycle} ` +
            "and flew off. −1 heart.",
        );
      }
    } else if (event.type === "round_end") {
      parts.push(RESULT_TITLES[event.status]);
    }
  }
  return parts.join(" ");
}

/**
 * Animation keyframes for a probe event: the simulated chance that the photon is
 * on each path, cycle by cycle, for the branch that actually happened.
 */
export function buildProbeAnimation(event, width) {
  const trajectory = probeTrajectory(event.depth, event.occupied, event.outcome);
  const frames = [];
  const pathFrame = (cycle, cellProbability, caption) => ({
    cycle,
    cellPercent: 100 * cellProbability,
    homePercent: 100 * (1 - cellProbability),
    cellText: formatPercent(cellProbability),
    homeText: formatPercent(1 - cellProbability),
    caption,
  });

  for (const step of trajectory.cycles) {
    const cycleText = `Cycle ${step.cycle} of ${event.depth}`;
    frames.push(pathFrame(step.cycle, step.cellAfterSplitter, cycleText));
    if (step.absorbed) {
      frames.push({
        cycle: step.cycle,
        cellPercent: 0,
        homePercent: 0,
        cellText: "absorbed",
        homeText: "0%",
        caption: `${cycleText}: the bat absorbed the photon`,
      });
    } else if (step.cellAfterInteraction !== step.cellAfterSplitter) {
      frames.push(
        pathFrame(
          step.cycle,
          step.cellAfterInteraction,
          `${cycleText}: not absorbed, back on the home path`,
        ),
      );
    }
  }

  const finalCaption =
    trajectory.detector === "crossed"
      ? "The far detector clicked: the photon crossed."
      : trajectory.detector === "home"
        ? "The home detector clicked: photo taken."
        : `Absorbed on cycle ${trajectory.absorbedCycle}.`;
  const frameMs = Math.min(
    ANIMATION_MAX_FRAME_MS,
    Math.floor((ANIMATION_BUDGET_MS - ANIMATION_HOLD_MS) / frames.length),
  );

  return {
    title: `Probe at ${cellName(event.cell, width)}, depth ${event.depth}`,
    frames,
    finalCaption,
    frameMs,
    holdMs: ANIMATION_HOLD_MS,
    totalMs: frames.length * frameMs + ANIMATION_HOLD_MS,
    label: HONESTY_LABELS.animation,
  };
}
