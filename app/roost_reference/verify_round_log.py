"""Verify an exported Roost round log against the Python twins and Qiskit.

    python -m roost_reference.verify_round_log LOG.json

Checks, in order: schema and config; the cave regenerated from board stream 1;
each probe's draw regenerated from probe stream 2; each logged distribution
against the exact Qiskit distribution (to 1e-9); each outcome as the inverse-CDF
choice for its draw; and the battery, hearts, photos and final-status replay.
Cell-opening legality is covered by the JavaScript tests, not here.

Exit codes: 0 valid, 1 invalid (prints the first reason), 2 usage or I/O error.
"""

import argparse
import json
import math
import sys
from functools import lru_cache
from pathlib import Path

from roost_reference.cave_reference import generate_cave
from roost_reference.pcg32 import BOARD_STREAM, PROBE_STREAM, UINT32_LIMIT, Pcg32
from roost_reference.probe_reference import (
    MAX_DEPTH,
    outcome_labels,
    qiskit_distribution,
)

SCHEMA = "roost-round-log"
SCHEMA_VERSION = 1
RNG_ALGORITHM = "PCG32 XSH-RR, 64-bit state"
DISTRIBUTION_TOLERANCE = 1e-9
NORMALIZATION_TOLERANCE = 1e-12

TOP_LEVEL_KEYS = {
    "schema",
    "schema_version",
    "game_version",
    "seed",
    "cave_code",
    "config",
    "rng",
    "probe_model",
    "bat_cells",
    "start_cell",
    "actions",
    "result",
}
CONFIG_KEYS = {"width", "height", "bats", "battery", "hearts", "max_depth"}
PROBE_KEYS = {
    "type",
    "cell",
    "depth",
    "battery_before",
    "draw_uint32",
    "occupied",
    "outcome",
    "wake_cycle",
    "distribution",
}
MARK_KEYS = {"type", "cell", "marked"}
RESULT_KEYS = {"status", "photos", "hearts", "battery", "woken"}
STATUSES = {"playing", "won", "lost_woke", "lost_battery"}


class RoundLogInvalid(Exception):
    """The log disagrees with the schema, the rules or the reference."""


def require(condition: bool, reason: str) -> None:
    if not condition:
        raise RoundLogInvalid(reason)


def is_integer(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def is_real_number(value) -> bool:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    try:
        return math.isfinite(value)
    except OverflowError:  # a JSON integer too large for a float
        return False


@lru_cache(maxsize=None)
def reference_distribution(depth: int, occupied: bool) -> tuple[float, ...]:
    return tuple(qiskit_distribution(depth, occupied))


def inverse_cdf_outcome(labels, probabilities, draw_uint32: int) -> str:
    """First outcome whose cumulative probability exceeds u = draw / 2^32,
    summed in the same order as the JavaScript core."""
    uniform = draw_uint32 / UINT32_LIMIT
    cumulative_probability = 0.0
    for label, probability in zip(labels, probabilities):
        cumulative_probability += probability
        if cumulative_probability > uniform:
            return label
    raise RoundLogInvalid(f"no outcome selected for draw {draw_uint32}")


def terminal_status(hearts: int, resolved_bats: int, total_bats: int, battery: int):
    """Terminal checks in the specified order: hearts, then all bats, then battery."""
    if hearts == 0:
        return "lost_woke"
    if resolved_bats == total_bats:
        return "won"
    if battery == 0:
        return "lost_battery"
    return "playing"


def validate_schema(log) -> None:
    require(isinstance(log, dict), "the log must be a JSON object")
    require(log.get("schema") == SCHEMA, f"schema must be {SCHEMA!r}")
    require(
        log.get("schema_version") == SCHEMA_VERSION
        and is_integer(log.get("schema_version")),
        f"schema_version must be {SCHEMA_VERSION}",
    )
    require(set(log) == TOP_LEVEL_KEYS, "top-level keys do not match the schema")
    require(isinstance(log["game_version"], str), "game_version must be a string")

    seed = log["seed"]
    require(is_integer(seed) and 0 <= seed < UINT32_LIMIT, "seed must be a uint32")
    require(log["cave_code"] == f"{seed:08x}", "cave_code does not match the seed")

    config = log["config"]
    require(
        isinstance(config, dict) and set(config) == CONFIG_KEYS,
        "config keys do not match the schema",
    )
    require(
        all(is_integer(config[key]) and config[key] >= 1 for key in CONFIG_KEYS),
        "config values must be positive integers",
    )
    require(
        config["bats"] < config["width"] * config["height"],
        "config has too many bats for the cave",
    )
    require(config["max_depth"] <= MAX_DEPTH, f"max_depth must be <= {MAX_DEPTH}")

    rng = log["rng"]
    require(
        isinstance(rng, dict)
        and rng.get("algorithm") == RNG_ALGORITHM
        and rng.get("board_stream") == BOARD_STREAM
        and rng.get("probe_stream") == PROBE_STREAM,
        "rng must describe PCG32 with board stream 1 and probe stream 2",
    )
    require(isinstance(log["probe_model"], dict), "probe_model must be an object")
    require(
        isinstance(log["bat_cells"], list)
        and all(is_integer(cell) for cell in log["bat_cells"]),
        "bat_cells must be a list of integers",
    )
    require(is_integer(log["start_cell"]), "start_cell must be an integer")
    require(isinstance(log["actions"], list), "actions must be a list")

    result = log["result"]
    require(
        isinstance(result, dict) and set(result) == RESULT_KEYS,
        "result keys do not match the schema",
    )
    require(
        isinstance(result["status"], str) and result["status"] in STATUSES,
        "result status is unknown",
    )
    require(
        all(is_integer(result[key]) for key in RESULT_KEYS - {"status"}),
        "result counts must be integers",
    )


def verify_probe_distribution(where: str, action, depth: int, occupied: bool):
    """Return the logged probabilities after checking order, values and Qiskit."""
    labels = outcome_labels(depth)
    distribution = action["distribution"]
    require(
        isinstance(distribution, list)
        and all(
            isinstance(entry, dict) and set(entry) == {"outcome", "probability"}
            for entry in distribution
        ),
        f"{where}: distribution entries must be {{outcome, probability}}",
    )
    require(
        [entry["outcome"] for entry in distribution] == labels,
        f"{where}: distribution is not in the order crossed, home, wake_1..",
    )
    logged_probabilities = [entry["probability"] for entry in distribution]
    require(
        all(is_real_number(probability) for probability in logged_probabilities),
        f"{where}: probabilities must be finite numbers",
    )

    reference = reference_distribution(depth, occupied)
    largest_difference = max(
        abs(logged - expected)
        for logged, expected in zip(logged_probabilities, reference)
    )
    require(
        largest_difference <= DISTRIBUTION_TOLERANCE,
        f"{where}: distribution differs from Qiskit by {largest_difference:.3e}",
    )
    total_probability = sum(logged_probabilities)
    require(
        abs(total_probability - 1) <= NORMALIZATION_TOLERANCE,
        f"{where}: distribution sums to {total_probability!r}",
    )
    return labels, logged_probabilities


def verify_round_log(log) -> str:
    """Raise RoundLogInvalid with the first reason, or return a short summary."""
    validate_schema(log)
    config = log["config"]
    seed = log["seed"]
    cell_count = config["width"] * config["height"]

    try:
        cave = generate_cave(seed, config["width"], config["height"], config["bats"])
    except ValueError as error:
        raise RoundLogInvalid(f"cave cannot be generated: {error}") from error
    require(
        log["bat_cells"] == list(cave.bat_cells),
        "bat_cells do not match the cave generated from the seed",
    )
    require(
        log["start_cell"] == cave.start_cell,
        "start_cell does not match the cave generated from the seed",
    )

    bat_cells = set(cave.bat_cells)
    probe_stream = Pcg32(seed, PROBE_STREAM)
    battery = config["battery"]
    hearts = config["hearts"]
    photos = 0
    woken = 0
    resolved_cells = set()
    status = "playing"
    probe_count = 0

    for position, action in enumerate(log["actions"], start=1):
        where = f"action {position}"
        require(status == "playing", f"{where}: action after the round ended")
        require(isinstance(action, dict), f"{where}: must be an object")
        action_type = action.get("type")
        expected_keys = (
            {"probe": PROBE_KEYS, "mark": MARK_KEYS}.get(action_type)
            if isinstance(action_type, str)
            else None
        )
        require(
            expected_keys is not None and set(action) == expected_keys,
            f"{where}: keys do not match a probe or mark action",
        )
        cell = action["cell"]
        require(
            is_integer(cell) and 0 <= cell < cell_count,
            f"{where}: cell {cell!r} is outside the cave",
        )
        require(cell not in resolved_cells, f"{where}: cell {cell} is already resolved")

        if action_type == "mark":
            require(
                isinstance(action["marked"], bool), f"{where}: marked must be a bool"
            )
            continue

        depth = action["depth"]
        require(
            is_integer(depth) and 1 <= depth <= min(config["max_depth"], battery),
            f"{where}: depth {depth!r} is not legal with {battery} battery",
        )
        require(
            action["battery_before"] == battery,
            f"{where}: battery_before is {action['battery_before']!r}; "
            f"replay gives {battery}",
        )

        # Exactly one probe-stream draw per probe, including empty-cell probes.
        expected_draw = probe_stream.next_uint32()
        probe_count += 1
        require(
            action["draw_uint32"] == expected_draw
            and is_integer(action["draw_uint32"]),
            f"{where}: draw_uint32 is not probe-stream draw {probe_count}",
        )
        occupied = cell in bat_cells
        require(action["occupied"] is occupied, f"{where}: occupancy does not match")

        labels, logged_probabilities = verify_probe_distribution(
            where, action, depth, occupied
        )
        outcome = inverse_cdf_outcome(labels, logged_probabilities, expected_draw)
        require(
            action["outcome"] == outcome,
            f"{where}: outcome {action['outcome']!r} is not the inverse-CDF "
            f"choice {outcome!r} for the draw",
        )
        wake_cycle = int(outcome.split("_")[1]) if outcome.startswith("wake_") else None
        require(action["wake_cycle"] == wake_cycle, f"{where}: wake_cycle mismatch")

        battery -= depth
        if not occupied:
            require(outcome == "crossed", f"{where}: empty cell gave {outcome}")
        else:
            require(outcome != "crossed", f"{where}: a bat cell cannot cross")
            resolved_cells.add(cell)
            if outcome == "home":
                photos += 1
            else:
                hearts -= 1
                woken += 1
        status = terminal_status(hearts, photos + woken, len(bat_cells), battery)

    replayed_result = {
        "status": status,
        "photos": photos,
        "hearts": hearts,
        "battery": battery,
        "woken": woken,
    }
    for key, replayed_value in replayed_result.items():
        require(
            log["result"][key] == replayed_value,
            f"result {key} is {log['result'][key]!r}; replay gives {replayed_value!r}",
        )
    return (
        f"{probe_count} probes, status {status}, {photos} photos, "
        f"{hearts} hearts, {battery} battery"
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m roost_reference.verify_round_log",
        description="Verify a Roost round log (exit 0 valid, 1 invalid, 2 error).",
    )
    parser.add_argument("log_path", type=Path, help="round log JSON file")
    arguments = parser.parse_args(argv)

    try:
        log_text = arguments.log_path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as error:
        print(f"ERROR: cannot read {arguments.log_path}: {error}", file=sys.stderr)
        return 2

    try:
        log = json.loads(log_text)
        summary = verify_round_log(log)
    except json.JSONDecodeError as error:
        print(f"INVALID: not valid JSON ({error})", file=sys.stderr)
        return 1
    except RoundLogInvalid as error:
        print(f"INVALID: {error}", file=sys.stderr)
        return 1

    print(f"VALID: {summary}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
