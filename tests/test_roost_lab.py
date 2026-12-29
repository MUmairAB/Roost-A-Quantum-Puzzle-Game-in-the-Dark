"""Circuit marginals, count integrity, and one-attempt job recovery."""

import base64
from io import BytesIO
import json

import pytest
from qiskit import qpy
from qiskit.providers import JobStatus
from qiskit.providers.basic_provider import BasicSimulator
from qiskit.quantum_info import Statevector

import roost_lab as lab


@pytest.fixture(autouse=True)
def reset_lab(monkeypatch):
    monkeypatch.setattr(lab, "_attempted", False)
    monkeypatch.setattr(lab, "_job", None)
    monkeypatch.setattr(lab, "_record", None)


@pytest.mark.parametrize("depth", lab.DEPTHS)
def test_joint_circuit_marginals_match_independent_reference(depth):
    circuit = lab.build_experiment(depth).remove_final_measurements(inplace=False)
    probabilities = Statevector.from_instruction(circuit).probabilities_dict()
    bat = dict.fromkeys(lab.outcome_labels(depth), 0.0)
    empty = {"crossed": 0.0, "home": 0.0}
    for bits, probability in probabilities.items():
        assert bits[:2] == "01"
        bat[lab.classify_bitstring(bits[-(depth + 1) :])] += probability
        empty["crossed" if bits[-(depth + 2)] == "1" else "home"] += probability
    expected = lab.expected_results(depth)
    assert bat == pytest.approx(expected["bat"], abs=1e-12)
    assert empty == pytest.approx(expected["empty"], abs=1e-12)
    assert expected["incoherent"]["empty_crossed"] < 0.6


@pytest.mark.parametrize("depth", lab.DEPTHS)
def test_real_basic_simulator_and_downloadable_qpy(depth):
    record = json.loads(lab.submit_json(BasicSimulator(), depth, 512))
    assert record["status"] == "complete"
    assert record["job_id"]
    assert record["backend_run_calls"] == 1
    assert sum(record["raw_counts"].values()) == 512
    assert record["analysis"]["mapping"]["agreement_fraction"] == 1
    assert record["analysis"]["empty_counts"]["crossed"] == 512
    assert all(row["wilson_95"] is not None for row in record["analysis"]["rows"])
    artifact = record["logical_circuit"]
    circuit = qpy.load(BytesIO(base64.b64decode(artifact["qpy_base64"])))[0]
    assert circuit == lab.build_experiment(depth)
    with pytest.raises(ValueError, match="already attempted"):
        lab.submit_json(BasicSimulator(), depth, 512)


@pytest.mark.parametrize(
    "raw",
    [
        {"011000": -1},
        {"011000": 1.0},
        {"011000": True},
        {"011000": float("nan")},
        {"11000": 128},
        {"xxxxxx": 128},
        {},
        {"011000": 0},
    ],
)
def test_invalid_counts_are_refused(raw):
    with pytest.raises(ValueError):
        lab.normalize_counts(raw, 6)


def test_incorrect_bit_order_and_shot_total_are_refused():
    with pytest.raises(ValueError, match="mapping check failed"):
        lab.analyze_counts({"101000": 128}, 2, 128, True)
    with pytest.raises(ValueError, match="differs from requested"):
        lab.analyze_counts({"011000": 127}, 2, 128, True)


def test_no_postselection_and_unknown_sampling_has_no_interval():
    analysis = lab.analyze_counts({"011000": 120, "101000": 8}, 2, 128, False)
    assert analysis["returned_total"] == 128
    assert sum(analysis["bat_counts"].values()) == 128
    assert analysis["mapping"]["agreement_fraction"] == 120 / 128
    assert all(row["wilson_95"] is None for row in analysis["rows"])


class DeferredSimulator(BasicSimulator):
    def __init__(self):
        super().__init__()
        self.calls = 0

    def run(self, *args, **kwargs):
        self.calls += 1
        self.real_job = super().run(*args, **kwargs)
        self.fail_status = True
        parent = self

        class Job:
            def job_id(self):
                return "recover-this-job"

            def status(self):
                if parent.fail_status:
                    raise TimeoutError("temporary retrieval error")
                return JobStatus.DONE

            def result(self):
                return parent.real_job.result()

        return Job()


def test_retrieval_failure_preserves_job_and_collects_without_resubmission():
    backend = DeferredSimulator()
    record = json.loads(lab.submit_json(backend, 2, 128))
    assert record["status"] == "retrieval_failed"
    assert record["job_id"] == "recover-this-job"
    backend.fail_status = False
    recovered = json.loads(lab.collect_json())
    assert recovered["status"] == "complete"
    assert recovered["job_id"] == record["job_id"]
    assert backend.calls == 1
    assert recovered["history"][0]["stage"] == "retrieval"
    assert "temporary retrieval error" in recovered["history"][0]["error"]


def test_invalid_provider_values_are_retained_as_json_safe_evidence(monkeypatch):
    backend = DeferredSimulator()
    lab.submit_json(backend, 2, 128)
    backend.fail_status = False
    result = backend.real_job.result()
    monkeypatch.setattr(result, "get_counts", lambda index: {"011000": float("nan")})
    record = json.loads(lab.collect_json())
    assert record["status"] == "refused"
    assert record["analysis"] is None
    assert record["raw_counts"]["011000"]["representation"] == "nan"
    assert record["history"][-1]["stage"] == "analysis"


def test_ambiguous_submission_is_retained_and_never_retried():
    class BrokenSimulator(BasicSimulator):
        def run(self, *args, **kwargs):
            raise TimeoutError("submission response lost")

    backend = BrokenSimulator()
    record = json.loads(lab.submit_json(backend, 2, 128))
    assert record["status"] == "submission_failed"
    assert "reconcile" in record["error"]
    assert json.loads(lab.collect_json())["status"] == "submission_failed"
    with pytest.raises(ValueError, match="already attempted"):
        lab.submit_json(backend, 2, 128)


@pytest.mark.parametrize(
    "depth,shots", [(True, 128), (4.0, 512), (12, 512), (4, True), (4, 256)]
)
def test_invalid_settings_do_not_reserve_an_attempt(depth, shots):
    with pytest.raises(ValueError):
        lab.submit_json(BasicSimulator(), depth, shots)
    assert lab._attempted is False


def test_hardware_is_refused_before_submission():
    class Hardware:
        name = "ionq_qpu"

        def run(self, *args, **kwargs):
            pytest.fail("hardware was called")

    with pytest.raises(ValueError, match="does not submit hardware"):
        lab.submit_json(Hardware(), 2, 128)


def test_wilson_boundary_cases_and_bat_closed_form():
    assert lab.wilson_interval(0, 128)[0] == pytest.approx(0, abs=1e-15)
    assert lab.wilson_interval(128, 128)[1] == pytest.approx(1, abs=1e-15)
    assert lab.expected_results(2)["bat"]["home"] == pytest.approx(0.25, abs=1e-12)
