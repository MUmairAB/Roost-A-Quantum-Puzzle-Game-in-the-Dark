"""PCG32 twin against round 1 of imneme/pcg-c test-high/expected/check-pcg32.out."""

import pytest

from roost_reference.pcg32 import Pcg32

# The reference rewinds 6 draws and repeats them ("Again"), so the coins start
# immediately after the 6 raw draws.
REFERENCE_RAW = [0xA15C02B7, 0x7B47F409, 0xBA1D3330, 0x83D2F293, 0xBFA4784B, 0xCBED606E]
REFERENCE_COINS = "HHTTTHTHHHTHTTTHHHHHTTTHHHTHTHTHTTHTTTHHHHHHTTTTHHTTTTTHTTTTTTTHT"
REFERENCE_ROLLS = [
    3, 4, 1, 1, 2, 2, 3, 2, 4, 3, 2, 4, 3, 3, 5, 2, 3,
    1, 3, 1, 5, 1, 4, 1, 5, 6, 4, 6, 6, 2, 6, 3, 3,
]  # fmt: skip
REFERENCE_CARDS = (
    "Qd Ks 6d 3s 3d 4c 3h Td Kc 5c Jh Kd Jd As 4s 4h Ad Th Ac Jc 7s Qs "
    "2s 7h Kh 2d 6c Ah 4d Qh 9h 6s 5s 2c 9c Ts 8d 9s 3c 8c Js 5d 2h 6h "
    "7d 8s 9d 5h 8h Qc 7c Tc"
).split()
CARD_NUMBERS = "A23456789TJQK"
CARD_SUITS = "hcds"


def test_pcg32_matches_reference_round_one():
    generator = Pcg32(42, 54)

    raw_draws = [generator.next_uint32() for _ in range(6)]
    assert raw_draws == REFERENCE_RAW

    coins = "".join("H" if generator.bounded(2) else "T" for _ in range(65))
    assert coins == REFERENCE_COINS

    rolls = [generator.bounded(6) + 1 for _ in range(33)]
    assert rolls == REFERENCE_ROLLS

    # Same shuffle loop as cave generation: for i = n; i > 1; i--.
    cards = list(range(52))
    for remaining in range(52, 1, -1):
        chosen = generator.bounded(remaining)
        cards[chosen], cards[remaining - 1] = cards[remaining - 1], cards[chosen]
    card_names = [CARD_NUMBERS[card // 4] + CARD_SUITS[card % 4] for card in cards]
    assert card_names == REFERENCE_CARDS


def test_bounded_rejects_invalid_bounds():
    generator = Pcg32(1, 1)
    for bound in (0, -1, 2**32, 1.5):
        with pytest.raises(ValueError):
            generator.bounded(bound)
    assert generator.bounded(1) == 0


def test_seed_must_be_unsigned_64_bit():
    with pytest.raises(ValueError):
        Pcg32(-1, 1)
    with pytest.raises(ValueError):
        Pcg32(1, 2**64)
