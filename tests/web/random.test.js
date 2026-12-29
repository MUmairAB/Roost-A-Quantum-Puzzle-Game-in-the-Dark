import test from "node:test";
import assert from "node:assert/strict";

import {
  createPcg32,
  formatCaveCode,
  freshSeed,
  parseCaveCode,
} from "../../app/src/random.js";

// Round 1 of imneme/pcg-c test-high/expected/check-pcg32.out, seeded (42, 54).
// The reference rewinds 6 draws and repeats them ("Again"), so the coins start
// immediately after the 6 raw draws.
const REFERENCE_RAW = [
  0xa15c02b7, 0x7b47f409, 0xba1d3330, 0x83d2f293, 0xbfa4784b, 0xcbed606e,
];
const REFERENCE_COINS =
  "HHTTTHTHHHTHTTTHHHHHTTTHHHTHTHTHTTHTTTHHHHHHTTTTHHTTTTTHTTTTTTTHT";
const REFERENCE_ROLLS = [
  3, 4, 1, 1, 2, 2, 3, 2, 4, 3, 2, 4, 3, 3, 5, 2, 3, 1, 3, 1, 5, 1, 4, 1, 5, 6, 4,
  6, 6, 2, 6, 3, 3,
];
const REFERENCE_CARDS = (
  "Qd Ks 6d 3s 3d 4c 3h Td Kc 5c Jh Kd Jd As 4s 4h Ad Th Ac Jc 7s Qs " +
  "2s 7h Kh 2d 6c Ah 4d Qh 9h 6s 5s 2c 9c Ts 8d 9s 3c 8c Js 5d 2h 6h " +
  "7d 8s 9d 5h 8h Qc 7c Tc"
).split(" ");

const CARD_NUMBERS = "A23456789TJQK";
const CARD_SUITS = "hcds";

test("PCG32 (42, 54) matches the pcg-c reference round 1", () => {
  const generator = createPcg32(42, 54);

  const rawDraws = Array.from({ length: 6 }, () => generator.nextUint32());
  assert.deepEqual(rawDraws, REFERENCE_RAW);

  const coins = Array.from({ length: 65 }, () =>
    generator.bounded(2) ? "H" : "T",
  ).join("");
  assert.equal(coins, REFERENCE_COINS);

  const rolls = Array.from({ length: 33 }, () => generator.bounded(6) + 1);
  assert.deepEqual(rolls, REFERENCE_ROLLS);

  // Same shuffle loop as cave generation: for i = n; i > 1; i--.
  const cards = Array.from({ length: 52 }, (_, index) => index);
  for (let remaining = cards.length; remaining > 1; remaining -= 1) {
    const chosen = generator.bounded(remaining);
    [cards[chosen], cards[remaining - 1]] = [cards[remaining - 1], cards[chosen]];
  }
  const cardNames = cards.map(
    (card) => CARD_NUMBERS[Math.floor(card / 4)] + CARD_SUITS[card % 4],
  );
  assert.deepEqual(cardNames, REFERENCE_CARDS);
});

test("PCG32 streams with the same seed differ and are reproducible", () => {
  const boardDraws = Array.from({ length: 4 }, createPcg32(7, 1).nextUint32);
  const probeDraws = Array.from({ length: 4 }, createPcg32(7, 2).nextUint32);
  const boardAgain = Array.from({ length: 4 }, createPcg32(7, 1).nextUint32);
  assert.notDeepEqual(boardDraws, probeDraws);
  assert.deepEqual(boardDraws, boardAgain);
});

test("bounded rejects invalid bounds", () => {
  const generator = createPcg32(1, 1);
  for (const bound of [0, -1, 1.5, 2 ** 32, Number.NaN]) {
    assert.throws(() => generator.bounded(bound), RangeError);
  }
  assert.equal(generator.bounded(1), 0);
});

test("cave codes round-trip", () => {
  for (const seed of [0, 1, 0xdeadbeef, 0x0000beef, 2 ** 32 - 1, 20261005]) {
    const caveCode = formatCaveCode(seed);
    assert.match(caveCode, /^[0-9a-f]{8}$/);
    assert.equal(parseCaveCode(caveCode), seed);
  }
  assert.equal(formatCaveCode(0xbeef), "0000beef");
});

test("invalid cave codes are rejected", () => {
  const invalidCodes = [
    "",
    "1234567",
    "123456789",
    "DEADBEEF",
    "deadbeeg",
    " deadbeef",
    "deadbeef ",
    "-1234567",
    "0x123456",
    null,
    undefined,
    12345678,
  ];
  for (const text of invalidCodes) {
    assert.equal(parseCaveCode(text), null, `accepted ${String(text)}`);
  }
  for (const seed of [-1, 2 ** 32, 1.5, Number.NaN, "1"]) {
    assert.throws(() => formatCaveCode(seed), RangeError);
  }
});

test("freshSeed takes its value from crypto.getRandomValues", () => {
  const fakeCrypto = {
    getRandomValues(buffer) {
      buffer[0] = 0xcafef00d;
      return buffer;
    },
  };
  assert.equal(freshSeed(fakeCrypto), 0xcafef00d);

  const platformSeed = freshSeed();
  assert.ok(Number.isInteger(platformSeed));
  assert.ok(platformSeed >= 0 && platformSeed < 2 ** 32);
});
