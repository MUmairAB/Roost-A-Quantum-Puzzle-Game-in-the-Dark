"""Python cave twin against the layouts recorded in tests/web/board.test.js."""

import pytest

from roost_reference.cave_reference import (
    adjacent_bat_counts,
    generate_cave,
    neighbour_indices,
)

# Same seeds and layouts as RECORDED_CAVES in tests/web/board.test.js.
RECORDED_CAVES = [
    (0, (10, 14, 17, 21, 31, 34), 1),
    (1, (0, 4, 10, 19, 21, 30), 35),
    (0xDEADBEEF, (19, 21, 23, 31, 34, 35), 7),
    (20261005, (5, 12, 23, 24, 28, 33), 0),
]


@pytest.mark.parametrize(("seed", "bat_cells", "start_cell"), RECORDED_CAVES)
def test_generate_cave_matches_javascript_layouts(seed, bat_cells, start_cell):
    cave = generate_cave(seed, 6, 6, 6)
    assert cave.bat_cells == bat_cells
    assert cave.start_cell == start_cell
    assert cave.attempts == 1


def test_non_square_neighbours_and_counts():
    # 4 wide x 3 high, bats at D1 (3) and A3 (8).
    assert neighbour_indices(3, 4, 3) == [2, 6, 7]
    assert neighbour_indices(5, 4, 3) == [0, 1, 2, 4, 6, 8, 9, 10]
    assert adjacent_bat_counts([3, 8], 4, 3) == [0, 0, 1, 0, 1, 1, 1, 1, 0, 1, 0, 0]


def test_dense_configuration_retries_like_javascript():
    cave = generate_cave(0, 4, 4, 8)
    assert cave.attempts == 8
    assert cave.bat_cells == (0, 1, 2, 4, 6, 11, 14, 15)
    assert cave.start_cell == 12


def test_impossible_configuration_raises():
    with pytest.raises(ValueError):
        generate_cave(0, 3, 3, 8)
