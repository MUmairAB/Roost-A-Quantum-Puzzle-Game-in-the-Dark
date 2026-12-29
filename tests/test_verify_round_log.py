"""Round-log verifier CLI: the sample log passes; tampered copies fail with exit 1."""

import copy
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

TESTS_FOLDER = Path(__file__).resolve().parent
APP_FOLDER = TESTS_FOLDER.parent / "app"
SAMPLE_LOG_PATH = TESTS_FOLDER / "fixtures" / "sample_round_log.json"


def run_verifier(*arguments):
    return subprocess.run(
        [
            sys.executable,
            "-m",
            "roost_reference.verify_round_log",
            *map(str, arguments),
        ],
        cwd=APP_FOLDER,
        capture_output=True,
        text=True,
        env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
        check=False,
    )


def load_sample_log():
    return json.loads(SAMPLE_LOG_PATH.read_text(encoding="utf-8"))


def first_probe(log, outcome):
    return next(
        action
        for action in log["actions"]
        if action["type"] == "probe" and action["outcome"] == outcome
    )


def tamper_outcome(log):
    first_probe(log, "home")["outcome"] = "wake_1"


def tamper_draw(log):
    first_probe(log, "home")["draw_uint32"] += 1


def tamper_probability(log):
    first_probe(log, "home")["distribution"][1]["probability"] += 1e-6


def tamper_bat_cell(log):
    log["bat_cells"][0] = next(
        cell for cell in range(36) if cell not in log["bat_cells"]
    )


def tamper_final_battery(log):
    log["result"]["battery"] += 1


def tamper_schema_version(log):
    log["schema_version"] = 2


def tamper_status_type(log):
    log["result"]["status"] = ["won"]


def tamper_action_type(log):
    log["actions"][0]["type"] = ["probe"]


def tamper_huge_probability(log):
    first_probe(log, "home")["distribution"][0]["probability"] = 10**400


# Each tamper with the reason the verifier must report first.
TAMPERS = [
    (tamper_outcome, "is not the inverse-CDF choice"),
    (tamper_draw, "draw_uint32 is not probe-stream draw"),
    (tamper_probability, "distribution differs from Qiskit"),
    (tamper_bat_cell, "bat_cells do not match"),
    (tamper_final_battery, "result battery"),
    (tamper_schema_version, "schema_version must be 1"),
    (tamper_status_type, "result status is unknown"),
    (tamper_action_type, "keys do not match a probe or mark action"),
    (tamper_huge_probability, "probabilities must be finite numbers"),
]


def write_log(path, log):
    path.write_text(json.dumps(log, indent=2) + "\n", encoding="utf-8")
    return path


def test_sample_log_covers_every_outcome_kind():
    outcomes = {action["outcome"] for action in load_sample_log()["actions"]}
    assert "crossed" in outcomes
    assert "home" in outcomes
    assert any(outcome.startswith("wake_") for outcome in outcomes)


def test_verifier_accepts_the_sample_log():
    completed = run_verifier(SAMPLE_LOG_PATH)
    assert completed.returncode == 0, completed.stderr
    assert completed.stdout.startswith("VALID:")


@pytest.mark.parametrize(
    ("tamper", "expected_reason"),
    TAMPERS,
    ids=[tamper.__name__ for tamper, _ in TAMPERS],
)
def test_verifier_rejects_tampered_log(tmp_path, tamper, expected_reason):
    tampered_log = copy.deepcopy(load_sample_log())
    tamper(tampered_log)
    assert tampered_log != load_sample_log()

    completed = run_verifier(write_log(tmp_path / "tampered.json", tampered_log))
    assert completed.returncode == 1, completed.stdout + completed.stderr
    assert completed.stderr.startswith("INVALID:")
    assert expected_reason in completed.stderr


def test_verifier_ignores_marks_but_checks_their_shape(tmp_path):
    marked_log = load_sample_log()
    dark_bat = marked_log["bat_cells"][-1]
    marked_log["actions"].insert(0, {"type": "mark", "cell": dark_bat, "marked": True})
    assert run_verifier(write_log(tmp_path / "marked.json", marked_log)).returncode == 0

    marked_log["actions"][0]["marked"] = "yes"
    assert run_verifier(write_log(tmp_path / "bad.json", marked_log)).returncode == 1


def test_verifier_rejects_action_after_the_round_ended(tmp_path):
    extended_log = load_sample_log()
    extended_log["actions"].append({"type": "mark", "cell": 0, "marked": True})
    completed = run_verifier(write_log(tmp_path / "extended.json", extended_log))
    assert completed.returncode == 1
    assert "after the round ended" in completed.stderr


def test_missing_file_gives_exit_two(tmp_path):
    assert run_verifier(tmp_path / "missing.json").returncode == 2


def test_usage_error_gives_exit_two():
    assert run_verifier().returncode == 2


def test_malformed_json_is_invalid(tmp_path):
    broken_path = tmp_path / "broken.json"
    broken_path.write_text("{not json", encoding="utf-8")
    assert run_verifier(broken_path).returncode == 1
