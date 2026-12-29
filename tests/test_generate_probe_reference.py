"""The saved probabilities must equal a fresh Qiskit calculation."""

import json
import os
import subprocess
import sys
from pathlib import Path

import generate_probe_reference

TOOLS_FOLDER = Path(__file__).resolve().parents[1] / "tools"


def test_check_passes_on_committed_fixture():
    completed = subprocess.run(
        [sys.executable, str(TOOLS_FOLDER / "generate_probe_reference.py"), "--check"],
        capture_output=True,
        text=True,
        env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
        check=False,
    )
    assert completed.returncode == 0, completed.stderr
    assert "Fixture matches" in completed.stdout


def test_check_detects_a_changed_fixture(tmp_path, monkeypatch):
    changed_fixture = json.loads(generate_probe_reference.fixture_text())
    changed_fixture["cases"][3]["probabilities"][1] += 1e-6
    fixture_path = tmp_path / "probe_reference.json"
    fixture_path.write_text(json.dumps(changed_fixture, indent=2) + "\n")
    monkeypatch.setattr(generate_probe_reference, "FIXTURE_PATH", fixture_path)

    assert generate_probe_reference.main(["--check"]) == 1
