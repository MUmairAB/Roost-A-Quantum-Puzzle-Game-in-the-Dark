# Roost: A Quantum Puzzle Game in the Dark

This repository contains a small browser game about a quantum effect called interaction-free measurement. The player has to photograph the bats that sleep in a dark cave without waking them up. The repository includes:

- the game, which runs in the browser;
- a Qiskit experiment that runs the same quantum probe as a circuit; and
- a Python reference that checks the odds and the saved rounds of the game.

Roost was submitted to the [Qollab x IonQ Hackathon 2026](https://qollab.xyz/explore/hackathon-2026/acenet). The judged version is on [Qollab](https://qollab.xyz/u/MUmairAB/roost).

## Demo video

Click the picture to watch the video on [YouTube](https://youtu.be/MZ3HpSuQ6QE).

[![Watch the Roost demo on YouTube](figures/demo_video.jpg)](https://youtu.be/MZ3HpSuQ6QE)

## 1. The game

Six bats are hidden in a cave with 6 × 6 cells. The player starts with 60 battery and 3 hearts.

1. Select a cell and a probe depth from 1 to 12. The depth is also the battery cost.
2. If the cell is empty, it always opens and shows how many of its neighbours have a bat.
3. If there is a bat, the probe either takes a photo or wakes the bat up. Every bat that wakes up costs one heart.
4. The round is won when all bats are found and at least one heart is left.

A deeper probe is safer but costs more battery, so the player has to decide where a deep probe is worth it. A practice cave with 4 × 4 cells and 2 bats explains the rules in five steps. Every cave has a code, and the same code with the same moves always gives the same result.

![A round of Roost with one photo and one bat that woke up](figures/game.png)

The game can also be played with the keyboard: arrow keys or WASD to move, 1 to 9 and 0 for the depth, − and + to change it, Enter to fire, M to mark a cell, and H for help.

## 2. The quantum part

The probe follows the quantum Zeno effect. The light is moved towards the cell in N small steps, where N is the probe depth:

- **Empty cell**: the small steps add up, and after N steps all the light has reached the other side. This opens the cell.
- **Cell with a bat**: the bat blocks the path, which acts as a measurement after every step. If the light is found on the starting side every time, it never touched the bat, but we still learn that the bat is there. This gives a photo. Otherwise, the bat wakes up.

The probability of a photo is cos<sup>2N</sup>(π / 2N). It gets closer to 100% when the probe is deeper:

| Probe depth N | Photo | Bat wakes up |
| --- | --- | --- |
| 1 | 0% | 100% |
| 2 | 25.0% | 75.0% |
| 4 | 53.1% | 46.9% |
| 8 | 73.3% | 26.7% |
| 12 | 81.4% | 18.6% |

## 3. Qiskit experiment

Below the game, the same probe can be run as a circuit on Qiskit's local simulator. One circuit contains a probe of an empty cell and a probe of a cell with a bat. Depths 2, 4, and 8 use 6, 8, and 12 qubits.

This is one run with depth 4 and 512 shots:

| Outcome | Measured | Ideal | Without interference |
| --- | --- | --- | --- |
| Empty cell opens | 100% | 100% | 37.5% |
| Bat is photographed | 51.2% | 53.1% | 53.1% |
| Bat wakes up | 48.8% | 46.9% | 46.9% |

The last column is a classical model in which the light moves with the same probabilities but without interference. It gives the same odds for a bat, but an empty cell would open in only 37.5% of the cases. Interference is the reason why an empty cell always opens.

![Results of the Qiskit probe experiment](figures/probe_experiment.png)

## 4. Limitations

- The game uses the ideal probabilities and a seeded random number generator. It does not run a quantum circuit for every move.
- The model has no noise and no loss of light. It was not run on quantum hardware.
- The photo odds can also be produced by a classical random process. The game explains a quantum effect and does not claim a quantum advantage.
- The difficulty was not tested with a larger group of players.

## 5. Repository structure

```text
run_app.py               Starts the game on your computer
app/                     Web page and the Qiskit experiment (roost_lab.py)
app/src/                 Rules, drawing, tutorial, and controls of the game
app/roost_reference/     Python reference for the odds, the caves, and saved rounds
tests/                   Checks of the game, the experiment, and the local server
tools/                   Scripts that create the test data
figures/                 Figures in this README
```

## 6. Setup

Python 3.12 or newer is recommended.

```bash
git clone https://github.com/MUmairAB/Roost-A-Quantum-Puzzle-Game-in-the-Dark.git
cd Roost-A-Quantum-Puzzle-Game-in-the-Dark
python -m venv .venv
source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

The game itself needs only Python. The packages are used by the Qiskit experiment and the tests.

## 7. Running the code

Start the game and open http://127.0.0.1:8000 in the browser:

```bash
python run_app.py
```

Run the tests. The game tests need [Node.js](https://nodejs.org/) 20 or newer:

```bash
python -m pytest
node --test tests/web/*.test.js
```

A finished round can be downloaded from the game and checked with the Python reference:

```bash
cd app
python -m roost_reference.verify_round_log ../tests/fixtures/sample_round_log.json
```

## 8. References

- Elitzur and Vaidman, *Quantum Mechanical Interaction-Free Measurements*, Found. Phys. 23, 987 (1993), [arXiv:hep-th/9305002](https://arxiv.org/abs/hep-th/9305002)
- Kwiat et al., *High-efficiency quantum interrogation measurements via the quantum Zeno effect*, Phys. Rev. Lett. 83, 4725 (1999), [arXiv:quant-ph/9909083](https://arxiv.org/abs/quant-ph/9909083)

The random number generator and the games that inspired Roost are listed in [CREDITS.md](CREDITS.md).

## 9. License

[MIT](LICENSE)
