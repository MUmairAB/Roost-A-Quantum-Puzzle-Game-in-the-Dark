"""Write, or check, the exact Qiskit probabilities used by the game tests.

    python tools/generate_probe_reference.py          # rewrite the file
    python tools/generate_probe_reference.py --check  # exit 1 if the file differs

The file is tests/fixtures/probe_reference.json. It holds exact
Statevector distributions of the deferred-measurement circuit for depths 1-12,
empty and bat.
"""

import argparse
import json
import sys
from pathlib import Path

import qiskit

REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPOSITORY_ROOT / "app"))

from roost_reference.probe_reference import (  # noqa: E402
    MAX_DEPTH,
    outcome_labels,
    qiskit_distribution,
)

FIXTURE_PATH = REPOSITORY_ROOT / "tests" / "fixtures" / "probe_reference.json"


def build_fixture() -> dict:
    cases = []
    for depth in range(1, MAX_DEPTH + 1):
        for occupied in (False, True):
            cases.append(
                {
                    "depth": depth,
                    "occupied": occupied,
                    "outcomes": outcome_labels(depth),
                    "probabilities": qiskit_distribution(depth, occupied),
                }
            )
    return {
        "schema": "roost-probe-reference",
        "schema_version": 1,
        "label": (
            "Qiskit exact reference (local): Statevector probabilities of the "
            "deferred-measurement probe circuit"
        ),
        "generator": "tools/generate_probe_reference.py",
        "qiskit_version": qiskit.__version__,
        "bit_order": "little-endian; q0 is the path and the rightmost character",
        "step_angle": "pi / (2 * depth), applied as ry(2 * step_angle, 0)",
        "outcome_order": "crossed, home, wake_1 ... wake_depth",
        "cases": cases,
    }


def fixture_text() -> str:
    return json.dumps(build_fixture(), indent=2) + "\n"


def max_probability_difference(committed: dict, regenerated: dict) -> float:
    largest = 0.0
    for committed_case, regenerated_case in zip(
        committed.get("cases", []), regenerated["cases"]
    ):
        for committed_value, regenerated_value in zip(
            committed_case["probabilities"], regenerated_case["probabilities"]
        ):
            largest = max(largest, abs(committed_value - regenerated_value))
    return largest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--check",
        action="store_true",
        help="regenerate in memory and fail if the committed fixture differs",
    )
    arguments = parser.parse_args(argv)

    regenerated_text = fixture_text()
    if not arguments.check:
        FIXTURE_PATH.write_text(regenerated_text, encoding="utf-8")
        print(f"Wrote {FIXTURE_PATH}")
        return 0

    if not FIXTURE_PATH.exists():
        print(f"FIXTURE MISSING: {FIXTURE_PATH}", file=sys.stderr)
        return 1
    committed_text = FIXTURE_PATH.read_text(encoding="utf-8")
    if committed_text == regenerated_text:
        print(f"Fixture matches: {FIXTURE_PATH}")
        return 0

    try:
        difference = max_probability_difference(
            json.loads(committed_text), json.loads(regenerated_text)
        )
        detail = f"max probability difference {difference:.3e}"
    except (ValueError, KeyError, TypeError) as error:
        detail = f"committed file is not a readable fixture ({error})"
    print(f"FIXTURE DIFFERS: {FIXTURE_PATH}; {detail}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
