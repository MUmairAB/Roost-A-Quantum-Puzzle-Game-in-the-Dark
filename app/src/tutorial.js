// A separate practice round teaches the real game rules; no scripted outcomes.
import { createRound, DEFAULT_CONFIG } from './game.js';
import { neighbourIndices } from './board.js';

export const PRACTICE_SEED = 161;
export const PRACTICE_CONFIG = Object.freeze({ ...DEFAULT_CONFIG, width: 4, height: 4, bats: 2 });
export const CLUE_CELL = 5; // B2: seven open neighbours and unopened C3.
export const PRACTICE_TARGET = 10;
export const LESSON_STEPS = Object.freeze(['Read a clue', 'Mark a suspected bat', 'Choose your depth', 'Fire a probe', 'Try it yourself']);

export function createPractice() {
  return {
    round: createRound({ seed: PRACTICE_SEED, config: PRACTICE_CONFIG }),
    selection: { cell: CLUE_CELL, depth: 1 },
    lesson: { step: 0, inspected: false, marked: false, adjusted: false, fired: false, complete: false },
    message: '',
    lastEvent: null,
  };
}

export function practiceNeighbours() {
  return neighbourIndices(CLUE_CELL, PRACTICE_CONFIG.width, PRACTICE_CONFIG.height);
}

export function lessonView(practice) {
  const { lesson, selection, lastEvent } = practice;
  const titles = ['Read the cave, one clue at a time.', 'Leave a note for yourself.', 'Choose how much light to spend.', 'Send one photon. See what happens.', 'Your turn to read the cave.'];
  const instructions = [
    lesson.inspected
      ? 'The 1 at B2 counts bats in these eight neighbours, including diagonals. Seven are open. Only C3 is unexplored.'
      : 'Tap the 1 at B2. We’ll show the eight cells it counts.',
    lesson.marked
      ? 'Your flag is a free note, not proof. It spends no battery and does not find a bat. You can remove it with Unmark.'
      : selection.cell === PRACTICE_TARGET
        ? 'C3 is selected. Press Mark C3 to remember your deduction.'
        : 'B2 counts one bat. C3 is its only unexplored neighbour. Select C3, then mark it.',
    'Move the depth control. Each cycle costs 1 battery. More cycles lower wake risk if a bat is here; the odds do not tell you whether one is here.',
    lesson.fired
      ? lastEvent?.outcome === 'home'
        ? 'A photo! The bat is found and still asleep. Battery fell by the depth; photos rose by one. Hearts stay the same.'
        : 'A wake is possible at this depth. The bat is found, but you lose one heart and get no photo. You can still win with a heart left.'
      : `Fire at C3 when you’re ready. Depth ${selection.depth} costs ${selection.depth} battery. The result is sampled from the displayed odds.`,
    'A found bat still counts in nearby clues. Choose an unexplored cell you think is empty, set your depth, and fire. Use depth 1 when clues prove a cell is safe.',
  ];
  if (lesson.complete) {
    return {
      step: 4, title: 'You’re ready for your own cave.',
      instruction: lastEvent?.outcome === 'crossed'
        ? 'You opened an empty cell. Its number counts neighbouring bats; a zero also opens safe neighbours. Find all six bats in the full cave and photograph as many as you can.'
        : 'You found another bat. A mark alone cannot prove a cell is safe. In the full cave, find all six bats and photograph as many as you can.',
      canNext: false, nextLabel: '', anchor: 'board',
    };
  }
  return {
    step: lesson.step, title: titles[lesson.step], instruction: instructions[lesson.step],
    canNext: [lesson.inspected, lesson.marked, lesson.adjusted, lesson.fired, false][lesson.step],
    nextLabel: ['Use this clue →', 'Choose your probe →', 'Try this depth →', 'Make your own move →', ''][lesson.step],
    anchor: ['board', 'mark', 'depth', 'fire', 'board'][lesson.step],
  };
}

export function tutorialActionReason(practice, type, cell) {
  const { lesson } = practice;
  if (lesson.complete) return 'Practice is complete. Start your cave or replay the lesson.';
  if (type === 'mark') {
    if (lesson.step === 0) return 'First tap the 1 at B2 to read its neighbours.';
    if (lesson.step < 4 && cell !== PRACTICE_TARGET) return 'Look at B2’s neighbours. Only C3 is unexplored; select C3 to mark your deduction.';
    return null;
  }
  if (lesson.step < 3) return ['First inspect B2, then choose “Use this clue”.', 'Mark C3, then choose “Choose your probe”.', 'Change the depth, then choose “Try this depth”.'][lesson.step];
  if (lesson.step === 3 && lesson.fired) return 'Read the result, then choose “Make your own move”.';
  if (lesson.step === 3 && cell !== PRACTICE_TARGET) return 'For this guided probe, select the cell you marked: C3.';
  return null;
}
