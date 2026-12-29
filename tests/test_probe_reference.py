"""Qiskit probe circuits against the closed forms and bug-revealing variants."""

import math

import pytest

from roost_reference.probe_reference import (
    MAX_DEPTH,
    build_probe_circuit,
    classify_bitstring,
    closed_form_distribution,
    ideal_step_angle,
    incoherent_distribution,
    outcome_labels,
    qiskit_bitstring_probabilities,
    qiskit_distribution,
)

TOLERANCE = 1e-12
DEPTHS = range(1, MAX_DEPTH + 1)


@pytest.mark.parametrize("depth", DEPTHS)
@pytest.mark.parametrize("occupied", [False, True])
def test_closed_form_matches_qiskit(depth, occupied):
    qiskit_values = qiskit_distribution(depth, occupied)
    closed_form_values = closed_form_distribution(depth, occupied)
    assert len(qiskit_values) == len(outcome_labels(depth)) == depth + 2
    for qiskit_value, closed_form_value in zip(qiskit_values, closed_form_values):
        assert qiskit_value == pytest.approx(closed_form_value, abs=TOLERANCE)
    assert sum(qiskit_values) == pytest.approx(1, abs=TOLERANCE)


@pytest.mark.parametrize("depth", DEPTHS)
def test_free_photon_crosses_with_certainty(depth):
    crossed_probability = qiskit_distribution(depth, False)[0]
    assert crossed_probability == pytest.approx(1, abs=TOLERANCE)


def test_exact_photo_probabilities():
    assert qiskit_distribution(2, True)[1] == pytest.approx(1 / 4, abs=TOLERANCE)
    assert qiskit_distribution(3, True)[1] == pytest.approx(27 / 64, abs=TOLERANCE)


def test_depth_two_bitstrings_with_q0_rightmost():
    bitstring_probabilities = qiskit_bitstring_probabilities(2, True)
    assert set(bitstring_probabilities) == {"000", "010", "101", "111"}
    for probability in bitstring_probabilities.values():
        assert probability == pytest.approx(0.25, abs=TOLERANCE)

    # q0 (rightmost) is the path; q1 and q2 record absorption at cycles 1 and 2.
    assert classify_bitstring("000") == "home"
    assert classify_bitstring("010") == "wake_1"
    assert classify_bitstring("111") == "wake_1"
    assert classify_bitstring("101") == "wake_2"
    assert classify_bitstring("001") == "crossed"


@pytest.mark.parametrize("depth", DEPTHS)
def test_impossible_bat_outcome_has_probability_zero(depth):
    # "No record set and q0 = 1" would be a photon crossing a bat cell.
    bitstring_probabilities = qiskit_bitstring_probabilities(depth, True)
    impossible_bitstring = "0" * depth + "1"
    assert bitstring_probabilities.get(impossible_bitstring, 0.0) == 0.0
    assert qiskit_distribution(depth, True)[0] == 0.0


def test_circuit_uses_terminal_measurement_form_only():
    circuit = build_probe_circuit(12, True)
    assert circuit.num_qubits == 13
    operation_names = set(circuit.count_ops())
    assert operation_names == {"ry", "cx"}
    assert build_probe_circuit(12, False).num_qubits == 1


@pytest.mark.parametrize("depth", range(2, MAX_DEPTH + 1))
def test_incoherent_ablation_differs_for_depth_two_and_more(depth):
    coherent_crossed = qiskit_distribution(depth, False)[0]
    incoherent_crossed = incoherent_distribution(depth, False)[0]
    assert coherent_crossed - incoherent_crossed > 0.4


def test_incoherent_ablation_reference_values():
    assert incoherent_distribution(1, False)[0] == pytest.approx(1, abs=TOLERANCE)
    assert incoherent_distribution(2, False)[0] == pytest.approx(0.5, abs=TOLERANCE)
    assert incoherent_distribution(3, False)[0] == pytest.approx(0.4375, abs=TOLERANCE)
    # Absorption makes the bat case effectively classical, so those agree.
    for depth in DEPTHS:
        assert incoherent_distribution(depth, True) == pytest.approx(
            closed_form_distribution(depth, True), abs=TOLERANCE
        )


@pytest.mark.parametrize("depth", DEPTHS)
def test_half_angle_bug_gives_one_half(depth):
    # Forgetting that RY(phi) rotates amplitudes by phi / 2 halves theta.
    half_angle = ideal_step_angle(depth) / 2
    crossed_probability = qiskit_distribution(depth, False, half_angle)[0]
    assert crossed_probability == pytest.approx(0.5, abs=TOLERANCE)
    assert math.fabs(crossed_probability - 1) > 0.4


@pytest.mark.parametrize("depth", [0, 13, 2.5, True])
def test_invalid_depth_is_rejected(depth):
    with pytest.raises(ValueError):
        qiskit_distribution(depth, True)
