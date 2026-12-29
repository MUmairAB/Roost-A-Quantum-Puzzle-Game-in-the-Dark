"""Qiskit reference for the Roost probe.

The circuit is the deferred-measurement form of the absorber: q0 is the photon
path (|0> home, |1> cell path) and a bat copies the path into a fresh record
qubit q_k after cycle k. Only terminal measurement is needed. Probabilities are
exact Statevector values ("Qiskit exact reference (local)"), never samples.
"""

import math

from qiskit import QuantumCircuit
from qiskit.quantum_info import Statevector

MAX_DEPTH = 12


def validate_depth(depth: int) -> None:
    if isinstance(depth, bool) or not isinstance(depth, int):
        raise ValueError("depth must be an integer")
    if not 1 <= depth <= MAX_DEPTH:
        raise ValueError(f"depth must be from 1 to {MAX_DEPTH}")


def ideal_step_angle(depth: int) -> float:
    """Per-cycle angle theta = pi / (2N), so a free photon crosses after N cycles."""
    validate_depth(depth)
    return math.pi / (2 * depth)


def outcome_labels(depth: int) -> list[str]:
    """Fixed outcome order: crossed, home, wake_1 ... wake_N."""
    validate_depth(depth)
    return ["crossed", "home"] + [f"wake_{cycle}" for cycle in range(1, depth + 1)]


def build_probe_circuit(
    depth: int, occupied: bool, step_angle: float | None = None
) -> QuantumCircuit:
    """Probe circuit with q0 as the path and, for a bat, records q1 ... qN."""
    if step_angle is None:
        step_angle = ideal_step_angle(depth)
    validate_depth(depth)

    record_qubit_count = depth if occupied else 0
    circuit = QuantumCircuit(1 + record_qubit_count, name=f"probe_d{depth}")
    for cycle in range(1, depth + 1):
        # Qiskit's RY(phi) rotates amplitudes by phi / 2, so ry(2 theta) is R(theta).
        circuit.ry(2 * step_angle, 0)
        if occupied:
            circuit.cx(0, cycle)
    return circuit


def classify_bitstring(bitstring: str) -> str:
    """Map a little-endian bitstring (q0 is the rightmost character) to an outcome.

    wake_k if the first record bit set is q_k; otherwise home or crossed from q0.
    """
    path_bit = bitstring[-1]
    for cycle in range(1, len(bitstring)):
        if bitstring[-1 - cycle] == "1":
            return f"wake_{cycle}"
    return "crossed" if path_bit == "1" else "home"


def qiskit_bitstring_probabilities(
    depth: int, occupied: bool, step_angle: float | None = None
) -> dict[str, float]:
    circuit = build_probe_circuit(depth, occupied, step_angle)
    return Statevector.from_instruction(circuit).probabilities_dict()


def qiskit_distribution(
    depth: int, occupied: bool, step_angle: float | None = None
) -> list[float]:
    """Exact outcome probabilities in the fixed order, from the Qiskit Statevector."""
    bitstring_probabilities = qiskit_bitstring_probabilities(
        depth, occupied, step_angle
    )
    labels = outcome_labels(depth)
    outcome_totals = dict.fromkeys(labels, 0.0)
    for bitstring, probability in bitstring_probabilities.items():
        outcome_totals[classify_bitstring(bitstring)] += float(probability)
    return [outcome_totals[label] for label in labels]


def closed_form_distribution(depth: int, occupied: bool) -> list[float]:
    """Closed-form probabilities, used to test the circuit."""
    theta = ideal_step_angle(depth)
    if not occupied:
        crossed_probability = math.sin(depth * theta) ** 2
        home_probability = math.cos(depth * theta) ** 2
        return [crossed_probability, home_probability] + [0.0] * depth

    wake_probabilities = [
        math.cos(theta) ** (2 * (cycle - 1)) * math.sin(theta) ** 2
        for cycle in range(1, depth + 1)
    ]
    return [0.0, math.cos(theta) ** (2 * depth)] + wake_probabilities


def incoherent_distribution(depth: int, occupied: bool) -> list[float]:
    """Ablation: a classical photon hops paths with probability sin^2(theta)."""
    theta = ideal_step_angle(depth)
    hop_probability = math.sin(theta) ** 2
    home_probability, cell_probability = 1.0, 0.0
    wake_probabilities = []

    for _ in range(depth):
        home_probability, cell_probability = (
            home_probability * (1 - hop_probability)
            + cell_probability * hop_probability,
            home_probability * hop_probability
            + cell_probability * (1 - hop_probability),
        )
        if occupied:
            wake_probabilities.append(cell_probability)
            cell_probability = 0.0
        else:
            wake_probabilities.append(0.0)

    return [cell_probability, home_probability] + wake_probabilities
