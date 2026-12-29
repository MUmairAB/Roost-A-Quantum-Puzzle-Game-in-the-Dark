"""PCG32 (XSH-RR, 64-bit state), the Python twin of app/src/random.js.

Reimplemented from M. E. O'Neill's published algorithm. Test values come from
imneme/pcg-c (Apache-2.0), commit 83252d9c23df9c82ecb42210afed61a7b42402d7,
test-high/expected/check-pcg32.out.
"""

PCG_MULTIPLIER = 6364136223846793005
UINT64_MASK = (1 << 64) - 1
UINT32_MASK = (1 << 32) - 1
UINT32_LIMIT = 1 << 32

BOARD_STREAM = 1
PROBE_STREAM = 2


class Pcg32:
    """Generator seeded like pcg32_srandom_r(initial_state, sequence)."""

    def __init__(self, initial_state: int, sequence: int):
        for name, value in (("initial_state", initial_state), ("sequence", sequence)):
            if not isinstance(value, int) or not 0 <= value <= UINT64_MASK:
                raise ValueError(f"{name} must be an unsigned 64-bit integer")

        self.increment = ((sequence << 1) | 1) & UINT64_MASK
        self.state = 0
        self._advance()
        self.state = (self.state + initial_state) & UINT64_MASK
        self._advance()

    def _advance(self) -> None:
        self.state = (self.state * PCG_MULTIPLIER + self.increment) & UINT64_MASK

    def next_uint32(self) -> int:
        previous_state = self.state
        self._advance()
        # XSH-RR output: xorshift the high bits down, then rotate by the top 5 bits.
        xor_shifted = (((previous_state >> 18) ^ previous_state) >> 27) & UINT32_MASK
        rotation = previous_state >> 59
        rotated = (xor_shifted >> rotation) | (xor_shifted << (-rotation & 31))
        return rotated & UINT32_MASK

    def bounded(self, bound: int) -> int:
        if not isinstance(bound, int) or not 1 <= bound < UINT32_LIMIT:
            raise ValueError("bound must be an integer in [1, 2^32 - 1]")

        # Reference rejection threshold (2^32 - bound) mod bound removes modulo bias.
        threshold = (UINT32_LIMIT - bound) % bound
        while True:
            draw = self.next_uint32()
            if draw >= threshold:
                return draw % bound
