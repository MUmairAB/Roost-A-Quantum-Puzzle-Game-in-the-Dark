// Seeded randomness for Roost: PCG32 streams, cave codes and fresh seeds.
//
// PCG32 (XSH-RR, 64-bit state) is reimplemented from M. E. O'Neill's published
// algorithm. Test values come from imneme/pcg-c (Apache-2.0), commit
// 83252d9c23df9c82ecb42210afed61a7b42402d7, test-high/expected/check-pcg32.out.
// BigInt carries the 64-bit state so the multiply-add wraps exactly.

const PCG_MULTIPLIER = 6364136223846793005n;
const UINT64_MASK = (1n << 64n) - 1n;
const UINT32_MASK = 0xffffffffn;
const UINT32_LIMIT = 2 ** 32;

const CAVE_CODE_PATTERN = /^[0-9a-f]{8}$/;

function toUint64(value, name) {
  const bigValue = typeof value === "bigint" ? value : BigInt(value);
  if (bigValue < 0n || bigValue > UINT64_MASK) {
    throw new RangeError(`${name} must be an unsigned 64-bit integer`);
  }
  return bigValue;
}

/**
 * Create a PCG32 generator seeded like pcg32_srandom_r(initialState, sequence).
 * The sequence selects the stream: Roost uses 1 for the board and 2 for probes.
 */
export function createPcg32(initialState, sequence) {
  const increment = ((toUint64(sequence, "sequence") << 1n) | 1n) & UINT64_MASK;
  let state = 0n;

  const advance = () => {
    state = (state * PCG_MULTIPLIER + increment) & UINT64_MASK;
  };

  advance();
  state = (state + toUint64(initialState, "initialState")) & UINT64_MASK;
  advance();

  function nextUint32() {
    const previousState = state;
    advance();
    // XSH-RR output: xorshift the high bits down, then rotate by the top 5 bits.
    const xorShifted = Number(
      (((previousState >> 18n) ^ previousState) >> 27n) & UINT32_MASK,
    );
    const rotation = Number(previousState >> 59n);
    return ((xorShifted >>> rotation) | (xorShifted << (-rotation & 31))) >>> 0;
  }

  function bounded(bound) {
    if (!Number.isInteger(bound) || bound < 1 || bound >= UINT32_LIMIT) {
      throw new RangeError("bound must be an integer in [1, 2^32 - 1]");
    }
    // Reference rejection threshold (2^32 - bound) mod bound removes modulo bias.
    const threshold = (UINT32_LIMIT - bound) % bound;
    for (;;) {
      const draw = nextUint32();
      if (draw >= threshold) {
        return draw % bound;
      }
    }
  }

  return { nextUint32, bounded };
}

export function isUint32(value) {
  return Number.isInteger(value) && value >= 0 && value < UINT32_LIMIT;
}

/** Format a uint32 seed as the 8-digit lowercase hex cave code. */
export function formatCaveCode(seed) {
  if (!isUint32(seed)) {
    throw new RangeError("seed must be an unsigned 32-bit integer");
  }
  return seed.toString(16).padStart(8, "0");
}

/** Parse a cave code; returns the uint32 seed, or null when the text is invalid. */
export function parseCaveCode(text) {
  if (typeof text !== "string" || !CAVE_CODE_PATTERN.test(text)) {
    return null;
  }
  return Number.parseInt(text, 16);
}

/** Draw a fresh uint32 seed from the platform's cryptographic generator. */
export function freshSeed(cryptoSource = globalThis.crypto) {
  const seedBuffer = new Uint32Array(1);
  cryptoSource.getRandomValues(seedBuffer);
  return seedBuffer[0];
}
