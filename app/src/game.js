// Round rules as a pure reducer: legal moves, battery, hearts, photos, terminal
// states and the round log. States are
// frozen plain data; applyAction never mutates its input.

import {
  BOARD_STREAM,
  adjacentBatCounts,
  floodOpen,
  generateCave,
  neighbourIndices,
} from "./board.js";
import { MAX_DEPTH, probeDistribution, selectOutcome, wakeCycle } from "./probe.js";
import { createPcg32, formatCaveCode, isUint32 } from "./random.js";

export const GAME_VERSION = "0.1.0";
export const PROBE_STREAM = 2;
export const ROUND_LOG_SCHEMA = "roost-round-log";
export const ROUND_LOG_VERSION = 1;

// Provisional balance constants from GAME_DESIGN; they need playtesting.
export const DEFAULT_CONFIG = Object.freeze({
  width: 6,
  height: 6,
  bats: 6,
  battery: 60,
  hearts: 3,
  maxDepth: MAX_DEPTH,
});

const STATUS_PLAYING = "playing";

function deepFreeze(value) {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
  }
  return value;
}

function isPositiveInteger(value) {
  return Number.isInteger(value) && value >= 1;
}

function validateConfig(config) {
  const { width, height, bats, battery, hearts, maxDepth } = config;
  const allPositive = [width, height, bats, battery, hearts, maxDepth].every(
    isPositiveInteger,
  );
  if (!allPositive || bats >= width * height || maxDepth > MAX_DEPTH) {
    throw new RangeError("invalid round config");
  }
  return { width, height, bats, battery, hearts, maxDepth };
}

function validateCave({ batCells, startCell }, { width, height, bats }) {
  const cellCount = width * height;
  const batSet = new Set(batCells);
  const cellsValid = batCells.every(
    (index) => Number.isInteger(index) && index >= 0 && index < cellCount,
  );
  if (!cellsValid || batSet.size !== batCells.length || batCells.length !== bats) {
    throw new RangeError("cave must list distinct in-range bat cells, one per bat");
  }
  const startIsZero =
    Number.isInteger(startCell) &&
    startCell >= 0 &&
    startCell < cellCount &&
    !batSet.has(startCell) &&
    neighbourIndices(startCell, width, height).every((index) => !batSet.has(index));
  if (!startIsZero) {
    throw new RangeError("start cell must be a non-bat cell with no adjacent bat");
  }
}

/**
 * Create the initial state of a round. `cave` ({ batCells, startCell }) and
 * `probeRng` ({ nextUint32 }) are injectable for tests; by default both come
 * from the seed's board stream (1) and probe stream (2).
 */
export function createRound({ seed, config = DEFAULT_CONFIG, cave, probeRng } = {}) {
  if (!isUint32(seed)) {
    throw new RangeError("seed must be an unsigned 32-bit integer");
  }
  const roundConfig = validateConfig(config);
  const { width, height, battery } = roundConfig;
  const layout = cave ?? generateCave(seed, roundConfig);
  validateCave(layout, roundConfig);
  const batCells = [...layout.batCells].sort((first, second) => first - second);
  const adjacentCounts = adjacentBatCounts(batCells, width, height);

  // Each probe costs at least 1 battery, so a round fires at most `battery`
  // probes. Buffering that many draws keeps the state plain data while probes
  // still consume the probe stream strictly in order, one draw each.
  const probeStream = probeRng ?? createPcg32(seed, PROBE_STREAM);
  const probeDraws = Array.from({ length: battery }, () => probeStream.nextUint32());
  if (!probeDraws.every(isUint32)) {
    throw new RangeError("probe stream must yield unsigned 32-bit integers");
  }

  const cellCount = width * height;
  const opened = new Array(cellCount).fill(false);
  const startPatch = floodOpen(layout.startCell, {
    width,
    height,
    adjacentCounts,
    opened,
  });
  for (const index of startPatch) {
    opened[index] = true;
  }

  return deepFreeze({
    gameVersion: GAME_VERSION,
    seed,
    config: roundConfig,
    batCells,
    startCell: layout.startCell,
    adjacentCounts,
    opened,
    marked: new Array(cellCount).fill(false),
    resolution: new Array(cellCount).fill(null), // null | "photographed" | "woken"
    battery,
    hearts: roundConfig.hearts,
    photos: 0,
    woken: 0,
    status: STATUS_PLAYING,
    probeDraws,
    probesFired: 0,
    actions: [],
  });
}

function rejection(code, message) {
  return Object.freeze({ code, message });
}

function actionError(state, action) {
  if (action === null || typeof action !== "object") {
    return rejection("invalid_action", "Unknown action.");
  }
  if (action.type !== "probe" && action.type !== "mark") {
    return rejection("invalid_action", `Unknown action type ${action.type}.`);
  }
  if (state.status !== STATUS_PLAYING) {
    return rejection("round_over", "The round is over.");
  }
  const { cell } = action;
  if (!Number.isInteger(cell) || cell < 0 || cell >= state.opened.length) {
    return rejection("invalid_cell", "That cell is not in the cave.");
  }
  if (state.opened[cell]) {
    return rejection("cell_opened", "That cell is already lit.");
  }
  if (state.resolution[cell] !== null) {
    return rejection("cell_resolved", "That bat has already been found.");
  }
  if (action.type === "probe") {
    const { depth } = action;
    if (!Number.isInteger(depth) || depth < 1 || depth > state.config.maxDepth) {
      return rejection(
        "invalid_depth",
        `Depth must be from 1 to ${state.config.maxDepth}.`,
      );
    }
    if (depth > state.battery) {
      return rejection(
        "insufficient_battery",
        `Depth ${depth} needs ${depth} battery; ${state.battery} left.`,
      );
    }
  }
  return null;
}

/** Terminal checks in the specified order: hearts, then all bats, then battery. */
function terminalStatus({ hearts, resolvedBats, totalBats, battery }) {
  if (hearts === 0) {
    return "lost_woke";
  }
  if (resolvedBats === totalBats) {
    return "won";
  }
  if (battery === 0) {
    return "lost_battery";
  }
  return STATUS_PLAYING;
}

function applyProbe(state, { cell, depth }) {
  const { width, height } = state.config;
  const batteryBefore = state.battery;
  const drawUint32 = state.probeDraws[state.probesFired];
  const occupied = state.batCells.includes(cell);
  const distribution = probeDistribution(depth, occupied);
  const outcome = selectOutcome(distribution, drawUint32);
  const absorbedCycle = wakeCycle(outcome);

  const opened = [...state.opened];
  const marked = [...state.marked];
  const resolution = [...state.resolution];
  let { photos, hearts, woken } = state;
  let openedCells = [];

  if (!occupied) {
    // With the ideal angle, home on an empty cell is unreachable; never remap it.
    if (outcome !== "crossed") {
      throw new Error(`unreachable outcome ${outcome} on an empty cell`);
    }
    openedCells = floodOpen(cell, {
      width,
      height,
      adjacentCounts: state.adjacentCounts,
      opened: state.opened,
    });
    for (const index of openedCells) {
      opened[index] = true;
      marked[index] = false;
    }
  } else if (outcome === "home") {
    resolution[cell] = "photographed";
    photos += 1;
  } else if (absorbedCycle !== null) {
    resolution[cell] = "woken";
    hearts -= 1;
    woken += 1;
  } else {
    throw new Error(`impossible outcome ${outcome} on a bat cell`);
  }
  marked[cell] = false;

  const battery = batteryBefore - depth;
  const status = terminalStatus({
    hearts,
    resolvedBats: photos + woken,
    totalBats: state.batCells.length,
    battery,
  });
  const outcomeProbability = distribution.find(
    (entry) => entry.outcome === outcome,
  ).probability;
  const photoProbability = occupied
    ? distribution.find((entry) => entry.outcome === "home").probability
    : null;

  const logEntry = {
    type: "probe",
    cell,
    depth,
    batteryBefore,
    drawUint32,
    occupied,
    outcome,
    wakeCycle: absorbedCycle,
    distribution: distribution.map(({ outcome: label, probability }) => ({
      outcome: label,
      probability,
    })),
  };
  const events = [
    {
      type: "probe",
      cell,
      depth,
      occupied,
      outcome,
      wakeCycle: absorbedCycle,
      outcomeProbability,
      photoProbability,
      adjacentCount: occupied ? null : state.adjacentCounts[cell],
      openedCells,
      batteryBefore,
      battery,
    },
  ];
  if (status !== STATUS_PLAYING) {
    events.push({ type: "round_end", status });
  }

  const nextState = deepFreeze({
    ...state,
    opened,
    marked,
    resolution,
    battery,
    hearts,
    photos,
    woken,
    status,
    probesFired: state.probesFired + 1,
    actions: [...state.actions, logEntry],
  });
  return { state: nextState, events: deepFreeze(events), error: null };
}

function applyMark(state, { cell }) {
  const marked = [...state.marked];
  marked[cell] = !marked[cell];
  const nextState = deepFreeze({
    ...state,
    marked,
    actions: [...state.actions, { type: "mark", cell, marked: marked[cell] }],
  });
  const events = deepFreeze([{ type: "mark", cell, marked: marked[cell] }]);
  return { state: nextState, events, error: null };
}

/**
 * Apply { type: "probe", cell, depth } or { type: "mark", cell }. Returns
 * { state, events, error }; an illegal action returns the input state unchanged
 * with error { code, message } and no events.
 */
export function applyAction(state, action) {
  const error = actionError(state, action);
  if (error) {
    return { state, events: [], error };
  }
  return action.type === "probe" ? applyProbe(state, action) : applyMark(state, action);
}

/** Round log (schema roost-round-log, version 1) as a JSON-ready object. */
export function roundLog(state) {
  const { width, height, bats, battery, hearts, maxDepth } = state.config;
  const actions = state.actions.map((action) =>
    action.type === "mark"
      ? { type: "mark", cell: action.cell, marked: action.marked }
      : {
          type: "probe",
          cell: action.cell,
          depth: action.depth,
          battery_before: action.batteryBefore,
          draw_uint32: action.drawUint32,
          occupied: action.occupied,
          outcome: action.outcome,
          wake_cycle: action.wakeCycle,
          distribution: action.distribution.map(({ outcome, probability }) => ({
            outcome,
            probability,
          })),
        },
  );
  return {
    schema: ROUND_LOG_SCHEMA,
    schema_version: ROUND_LOG_VERSION,
    game_version: state.gameVersion,
    seed: state.seed,
    cave_code: formatCaveCode(state.seed),
    config: { width, height, bats, battery, hearts, max_depth: maxDepth },
    rng: {
      algorithm: "PCG32 XSH-RR, 64-bit state",
      board_stream: BOARD_STREAM,
      probe_stream: PROBE_STREAM,
      bounded: "rejection threshold (2^32 - n) mod n",
      outcome_selection:
        "u = draw_uint32 / 2^32; first outcome in the fixed order whose " +
        "cumulative probability exceeds u",
    },
    probe_model: {
      label: "simulated ideal amplitudes",
      step_angle: "pi / (2 * depth)",
      outcome_order: "crossed, home, wake_1 ... wake_depth",
    },
    bat_cells: [...state.batCells],
    start_cell: state.startCell,
    actions,
    result: {
      status: state.status,
      photos: state.photos,
      hearts: state.hearts,
      battery: state.battery,
      woken: state.woken,
    },
  };
}
