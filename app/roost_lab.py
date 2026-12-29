"""One-job Roost probe experiment on the supplied Qiskit simulator."""

import base64
from datetime import datetime, timezone
from hashlib import sha256
from importlib import metadata
from io import BytesIO
import json
from math import isfinite, sqrt
from numbers import Integral, Real

import qiskit
from qiskit import QuantumCircuit, qpy, transpile
from qiskit.providers.basic_provider import BasicSimulator

from roost_reference.probe_reference import (
    build_probe_circuit,
    classify_bitstring,
    incoherent_distribution,
    outcome_labels,
    qiskit_distribution,
)

LAB_VERSION = "1.0.0"
DEPTHS = (2, 4, 8)
SHOTS = (128, 512, 1024)
SEED = 20261011
_attempted = False
_job = None
_record = None


def validate_settings(depth, shots):
    if isinstance(depth, bool) or depth not in DEPTHS or not isinstance(depth, int):
        raise ValueError("Depth must be 2, 4, or 8.")
    if isinstance(shots, bool) or shots not in SHOTS or not isinstance(shots, int):
        raise ValueError("Shots must be 128, 512, or 1024.")


def build_experiment(depth):
    validate_settings(depth, 512)
    circuit = QuantumCircuit(depth + 4, name=f"roost_probe_lab_d{depth}")
    circuit.compose(build_probe_circuit(depth, True), range(depth + 1), inplace=True)
    circuit.compose(build_probe_circuit(depth, False), [depth + 1], inplace=True)
    circuit.x(depth + 2)
    circuit.measure_all()
    return circuit


def circuit_artifact(circuit):
    stream = BytesIO()
    qpy.dump(circuit, stream)
    content = stream.getvalue()
    return {
        "qpy_base64": base64.b64encode(content).decode(),
        "qpy_sha256": sha256(content).hexdigest(),
        "qubits": circuit.num_qubits,
        "operations": dict(circuit.count_ops()),
    }


def backend_info(backend):
    name = getattr(backend, "name", "unknown")
    if callable(name):
        name = name()
    noise = getattr(getattr(backend, "options", None), "noise_model", None)
    return {
        "name": str(name),
        "class": f"{type(backend).__module__}.{type(backend).__qualname__}",
        "noise_model": None if noise is None else str(noise),
        "basic_simulator": isinstance(backend, BasicSimulator),
    }


def expected_results(depth):
    bat = qiskit_distribution(depth, True)
    empty = qiskit_distribution(depth, False)
    classical_bat = incoherent_distribution(depth, True)
    classical_empty = incoherent_distribution(depth, False)
    return {
        "bat": dict(zip(outcome_labels(depth), bat)),
        "empty": {"crossed": empty[0], "home": empty[1]},
        "incoherent": {
            "bat_photo": classical_bat[1],
            "bat_wake": sum(classical_bat[2:]),
            "empty_crossed": classical_empty[0],
        },
    }


def normalize_counts(raw_counts, width):
    if not raw_counts:
        raise ValueError("The backend returned no counts.")
    counts = {}
    for raw_bits, value in raw_counts.items():
        bits = str(raw_bits).replace(" ", "")
        if len(bits) != width or set(bits) - {"0", "1"}:
            raise ValueError(f"Expected {width}-bit outcome strings; got {raw_bits!r}.")
        if isinstance(value, bool) or not isinstance(value, Integral) or value < 0:
            raise ValueError(
                "Counts must be nonnegative integers; probabilities are not counts."
            )
        counts[bits] = counts.get(bits, 0) + int(value)
    if not sum(counts.values()):
        raise ValueError("The backend returned zero total counts.")
    return counts


def wilson_interval(successes, total):
    z = 1.959963984540054
    fraction = successes / total
    denominator = 1 + z * z / total
    center = (fraction + z * z / (2 * total)) / denominator
    half_width = (
        z
        * sqrt(fraction * (1 - fraction) / total + z * z / (4 * total * total))
        / denominator
    )
    return [center - half_width, center + half_width]


def analyze_counts(raw_counts, depth, requested_shots, sampled):
    counts = normalize_counts(raw_counts, depth + 4)
    total = sum(counts.values())
    if total != requested_shots:
        raise ValueError(
            f"Returned total {total} differs from requested {requested_shots}; comparison refused."
        )
    marker_counts = {}
    bat_counts = dict.fromkeys(outcome_labels(depth), 0)
    empty_counts = {"crossed": 0, "home": 0}
    for bits, count in counts.items():
        marker_counts[bits[:2]] = marker_counts.get(bits[:2], 0) + count
        bat_counts[classify_bitstring(bits[-(depth + 1) :])] += count
        empty_counts["crossed" if bits[-(depth + 2)] == "1" else "home"] += count
    mode = [
        bits
        for bits, count in marker_counts.items()
        if count == max(marker_counts.values())
    ]
    if mode != ["01"]:
        raise ValueError(
            f"Constant-bit mapping check failed: modal pair {mode}, expected 01."
        )
    expected = expected_results(depth)
    specifications = [
        (
            "Empty: far detector",
            empty_counts["crossed"],
            expected["empty"]["crossed"],
            expected["incoherent"]["empty_crossed"],
        ),
        (
            "Bat: photo",
            bat_counts["home"],
            expected["bat"]["home"],
            expected["incoherent"]["bat_photo"],
        ),
        (
            "Bat: wake",
            sum(value for key, value in bat_counts.items() if key.startswith("wake_")),
            sum(
                value
                for key, value in expected["bat"].items()
                if key.startswith("wake_")
            ),
            expected["incoherent"]["bat_wake"],
        ),
        ("Bat: far detector", bat_counts["crossed"], expected["bat"]["crossed"], 0.0),
    ]
    return {
        "returned_total": total,
        "mapping": {
            "expected_pair": "01",
            "modal_pair": mode,
            "agreement_fraction": marker_counts.get("01", 0) / total,
            "note": "Partial ordering check; no postselection.",
        },
        "bat_counts": bat_counts,
        "empty_counts": empty_counts,
        "rows": [
            {
                "label": label,
                "count": count,
                "fraction": count / total,
                "ideal": ideal,
                "incoherent": classical,
                "wilson_95": wilson_interval(count, total) if sampled else None,
            }
            for label, count, ideal, classical in specifications
        ],
    }


def info_json(backend):
    return json.dumps(backend_info(backend), allow_nan=False)


def preserve_raw_value(value):
    if isinstance(value, bool):
        return value
    if isinstance(value, Integral):
        return int(value)
    if isinstance(value, Real) and isfinite(value):
        return float(value)
    return {"type": type(value).__name__, "representation": repr(value)}


def record_error(stage, error):
    _record["error"] = str(error)
    _record["history"].append(
        {
            "stage": stage,
            "error": str(error),
            "utc": datetime.now(timezone.utc).isoformat(),
        }
    )


def submit_json(backend, depth=4, shots=512):
    global _attempted, _job, _record
    validate_settings(depth, shots)
    if _attempted:
        raise ValueError(
            "This Run already attempted a job. Collect or download it; do not resubmit."
        )
    info = backend_info(backend)
    if not info["basic_simulator"] and "simulator" not in info["name"].lower():
        raise ValueError(
            "Select a simulator. This experiment does not submit hardware jobs."
        )
    circuit = build_experiment(depth)
    compiled = transpile(
        circuit, backend=backend, optimization_level=0, seed_transpiler=0
    )
    try:
        ionq_version = metadata.version("qiskit-ionq")
    except metadata.PackageNotFoundError:
        ionq_version = None
    _record = {
        "schema": "roost-probe-lab",
        "schema_version": 1,
        "lab_version": LAB_VERSION,
        "created_utc": datetime.now(timezone.utc).isoformat(),
        "status": "submitting",
        "depth": depth,
        "requested_shots": shots,
        "backend": info,
        "environment": {"qiskit": qiskit.__version__, "qiskit_ionq": ionq_version},
        "transpilation": {"optimization_level": 0, "seed_transpiler": 0},
        "run_options": {"seed_simulator": SEED} if info["basic_simulator"] else {},
        "logical_circuit": circuit_artifact(circuit),
        "compiled_circuit": circuit_artifact(compiled),
        "bit_order": "q0 is rightmost; bat q0..qN; empty qN+1; constants qN+2=1,qN+3=0",
        "expected": expected_results(depth),
        "job_id": None,
        "raw_counts": None,
        "analysis": None,
        "error": None,
        "history": [],
        "backend_run_calls": 1,
        "execution_label": (
            "sampled ideal simulation: Qiskit BasicSimulator"
            if info["basic_simulator"]
            else "Selected simulator: descriptive backend counts; sampling/noise semantics not independently established"
        ),
        "interval_note": "95% marginal Wilson intervals only for BasicSimulator; no simultaneous guarantee or correctness verdict.",
    }
    # Reserve even an ambiguous submission failure; never retry backend.run.
    _attempted = True
    try:
        _job = backend.run(compiled, shots=shots, **_record["run_options"])
    except Exception as error:
        _record["status"] = "submission_failed"
        record_error(
            "submission",
            f"{type(error).__name__}: {error}. A job may exist; reconcile provider jobs before another Run.",
        )
        return download_json()
    try:
        _record["job_id"] = str(_job.job_id())
    except Exception as error:
        _record["job_id_error"] = f"{type(error).__name__}: {error}"
    _record["status"] = "pending"
    return collect_json()


def collect_json():
    if _job is None:
        if _record is None:
            raise ValueError("No job has been attempted.")
        return download_json()
    if _record["status"] in {"complete", "refused", "job_failed"}:
        return download_json()
    try:
        status = _job.status()
        status_name = getattr(status, "name", str(status))
        _record["job_status"] = status_name
        if status_name in {"ERROR", "CANCELLED"}:
            _record["status"] = "job_failed"
            _record["error"] = f"Job ended with {status_name}; raw job ID retained."
        elif status_name == "DONE":
            result = _job.result()
            _record["result_type"] = (
                f"{type(result).__module__}.{type(result).__name__}"
            )
            _record["result_experiment_count"] = len(result.results)
            if len(result.results) != 1:
                raise ValueError("Expected exactly one circuit result.")
            raw_counts = dict(result.get_counts(0))
            _record["raw_counts"] = {
                str(bits): preserve_raw_value(value)
                for bits, value in raw_counts.items()
            }
            try:
                _record["analysis"] = analyze_counts(
                    raw_counts,
                    _record["depth"],
                    _record["requested_shots"],
                    _record["backend"]["basic_simulator"],
                )
            except (ValueError, TypeError) as error:
                _record["status"] = "refused"
                record_error("analysis", error)
            else:
                _record["status"] = "complete"
                _record["error"] = None
    except Exception as error:
        _record["status"] = "retrieval_failed"
        record_error(
            "retrieval",
            f"{type(error).__name__}: {error}. Check this job again; no resubmission is needed.",
        )
    return download_json()


def download_json():
    if _record is None:
        raise ValueError("No experiment record is available.")
    return json.dumps(_record, allow_nan=False)
