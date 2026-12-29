// Play a fixed seed with a deterministic oracle policy and write the sample round
// log that the Python verifier tests use:
//
//   node tools/export_sample_round.js
//
// Policy: open the first SAFE_OPENINGS dark non-bat cells (ascending) at depth 1,
// then probe each bat (ascending) at depth 8 while the battery allows. The seed
// was chosen because its round contains crossed, photo and wake outcomes (wakes
// on two different cycles) and ends in a win.

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { applyAction, createRound, roundLog } from "../app/src/game.js";

export const SAMPLE_SEED = 20261007; // cave code 0135288f
const SAFE_OPENINGS = 4;
const BAT_DEPTH = 8;
const OUTPUT_PATH = fileURLToPath(
  new URL("../tests/fixtures/sample_round_log.json", import.meta.url),
);

export function playSampleRound(seed = SAMPLE_SEED) {
  let state = createRound({ seed });
  const play = (action) => {
    const result = applyAction(state, action);
    if (result.error) {
      throw new Error(`policy chose an illegal action: ${result.error.message}`);
    }
    state = result.state;
  };

  // The oracle knows the bat cells, so these depth-1 probes always cross.
  let openings = 0;
  for (let cell = 0; cell < state.opened.length && openings < SAFE_OPENINGS; cell += 1) {
    if (!state.opened[cell] && !state.batCells.includes(cell)) {
      play({ type: "probe", cell, depth: 1 });
      openings += 1;
    }
  }

  for (const cell of state.batCells) {
    if (state.status !== "playing" || state.battery < BAT_DEPTH) {
      break;
    }
    play({ type: "probe", cell, depth: BAT_DEPTH });
  }
  return state;
}

export function sampleRoundLogText(seed = SAMPLE_SEED) {
  return `${JSON.stringify(roundLog(playSampleRound(seed)), null, 2)}\n`;
}

export { OUTPUT_PATH };

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(OUTPUT_PATH, sampleRoundLogText(), "utf8");
  console.log(`Wrote ${OUTPUT_PATH}`);
}
