"""Cave generation, the Python twin of app/src/board.js.

Cells are indexed row-major, index = row * width + column, with row 0 at the top.
"""

from dataclasses import dataclass

from roost_reference.pcg32 import BOARD_STREAM, Pcg32

MAX_CAVE_ATTEMPTS = 1000


@dataclass(frozen=True)
class Cave:
    bat_cells: tuple[int, ...]  # ascending
    start_cell: int
    attempts: int


def neighbour_indices(index: int, width: int, height: int) -> list[int]:
    """Indices of the up to 8 neighbours of a cell, in ascending order."""
    row, column = divmod(index, width)
    neighbours = []
    for row_offset in (-1, 0, 1):
        for column_offset in (-1, 0, 1):
            neighbour_row = row + row_offset
            neighbour_column = column + column_offset
            if (row_offset, column_offset) == (0, 0):
                continue
            if 0 <= neighbour_row < height and 0 <= neighbour_column < width:
                neighbours.append(neighbour_row * width + neighbour_column)
    return neighbours


def adjacent_bat_counts(bat_cells, width: int, height: int) -> list[int]:
    bat_set = set(bat_cells)
    return [
        sum(
            neighbour in bat_set
            for neighbour in neighbour_indices(index, width, height)
        )
        for index in range(width * height)
    ]


def generate_cave(seed: int, width: int, height: int, bats: int) -> Cave:
    """Shuffle-based bat placement on board stream Pcg32(seed, 1), retried until a
    zero cell exists; the start cell is a uniformly chosen zero cell."""
    cell_count = width * height
    if not 1 <= bats < cell_count:
        raise ValueError("bats must be at least 1 and fewer than the cells")

    board_stream = Pcg32(seed, BOARD_STREAM)
    for attempt in range(1, MAX_CAVE_ATTEMPTS + 1):
        # Reference shuffle loop: for i = n; i > 1; i--, swap order[bounded(i)].
        order = list(range(cell_count))
        for remaining in range(cell_count, 1, -1):
            chosen = board_stream.bounded(remaining)
            order[chosen], order[remaining - 1] = order[remaining - 1], order[chosen]

        bat_cells = sorted(order[:bats])
        bat_set = set(bat_cells)
        counts = adjacent_bat_counts(bat_cells, width, height)
        zero_cells = [
            index
            for index in range(cell_count)
            if index not in bat_set and counts[index] == 0
        ]
        if zero_cells:
            start_cell = zero_cells[board_stream.bounded(len(zero_cells))]
            return Cave(tuple(bat_cells), start_cell, attempt)

    raise ValueError(f"no cave with a zero cell after {MAX_CAVE_ATTEMPTS} attempts")
