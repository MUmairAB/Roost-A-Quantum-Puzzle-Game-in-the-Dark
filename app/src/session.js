// Owns presentation state and keeps practice, normal rounds and pending motion apart.
import { applyAction, createRound, roundLog } from './game.js';
import { buildViewModel, outcomeMessage } from './view_model.js';
import { parseCaveCode } from './random.js';
import { createPractice, CLUE_CELL, PRACTICE_TARGET, lessonView, tutorialActionReason } from './tutorial.js';

export const UI_VERSION = '2.0.0';

function roundPanel(round) {
  return {
    round,
    selection: { cell: round.opened.findIndex(open => !open), depth: 1 },
    message: 'Choose an unexplored cell. Read nearby clues before you spend battery.',
    lastEvent: null,
  };
}

export class RoostSession {
  constructor({ initialSeed, newSeed }) {
    this.initialSeed = initialSeed;
    this.newSeed = newSeed;
    this.mode = 'welcome';
    this.practice = createPractice();
    this.normal = null;
    this.pending = null;
    this.sequence = 0;
  }

  get panel() { return this.mode === 'game' ? this.normal : this.practice; }

  view() {
    const panel = this.panel;
    const model = buildViewModel(panel.round, panel.selection);
    const isPractice = this.mode !== 'game';
    const tutorial = isPractice ? lessonView(panel) : null;
    const tutorialReason = this.mode === 'welcome'
      ? 'Choose Learn by playing to begin, or skip to your own cave.'
      : isPractice ? tutorialActionReason(panel, 'probe', panel.selection.cell) : null;
    const blockedReason = this.pending ? 'The probe is resolving. You can skip its animation.' : tutorialReason ?? model.selection.fireBlockedReason;
    const markReason = this.mode === 'welcome'
      ? 'Start the lesson to mark a cell.'
      : isPractice ? tutorialActionReason(panel, 'mark', panel.selection.cell) : null;
    return {
      ...model, mode: this.mode, isPractice, tutorial, uiVersion: UI_VERSION,
      message: panel.message, busy: Boolean(this.pending),
      canResume: Boolean(this.normal), lastEvent: panel.lastEvent,
      selection: {
        ...model.selection, canFire: !blockedReason, fireBlockedReason: blockedReason,
        canMark: !this.pending && !markReason && model.selection.canMark,
        markBlockedReason: this.pending ? 'Wait for the probe to resolve.' : markReason ?? (!model.selection.canMark ? 'Only unexplored cells can be marked.' : null),
      },
    };
  }

  startTutorial() {
    this.finishProbe();
    this.practice = createPractice();
    this.mode = 'practice';
    return this.view();
  }

  play() {
    this.finishProbe();
    if (!this.normal) this.normal = roundPanel(createRound({ seed: this.initialSeed }));
    this.mode = 'game';
    return this.view();
  }

  nextLesson() {
    if (this.mode !== 'practice' || this.pending || !lessonView(this.practice).canNext) return false;
    this.practice.lesson.step += 1;
    this.practice.message = '';
    if (this.practice.lesson.step === 2) this.practice.selection.cell = PRACTICE_TARGET;
    if (this.practice.lesson.step === 4) {
      this.practice.selection.cell = 7; // D2 is the public clue for the independent move.
      this.practice.selection.depth = 1;
    }
    return true;
  }

  select(cell) {
    if (this.pending) return false;
    if (this.mode === 'welcome') this.startTutorial();
    if (!Number.isInteger(cell) || cell < 0 || cell >= this.panel.round.opened.length) return false;
    this.panel.selection.cell = cell;
    if (this.mode === 'practice' && this.practice.lesson.step === 0) {
      if (cell === CLUE_CELL) {
        this.practice.lesson.inspected = true;
        this.practice.message = 'B2 has eight neighbours. Seven are open; C3 is the only unexplored one.';
      } else {
        this.practice.message = 'Start with B2: the highlighted 1 counts its eight neighbours, including diagonals.';
      }
    }
    return true;
  }

  setDepth(depth) {
    if (this.pending || this.mode === 'welcome' || !Number.isInteger(depth)) return false;
    if (this.mode === 'practice' && this.practice.lesson.step < 2) return false;
    const previous = this.panel.selection.depth;
    this.panel.selection.depth = Math.max(1, Math.min(this.panel.round.config.maxDepth, depth));
    if (this.mode === 'practice' && this.practice.lesson.step === 2 && previous !== this.panel.selection.depth) {
      this.practice.lesson.adjusted = true;
    }
    return previous !== this.panel.selection.depth;
  }

  mark() {
    const view = this.view();
    if (!view.selection.canMark) {
      if (!this.pending) this.panel.message = view.selection.markBlockedReason;
      return false;
    }
    const result = applyAction(this.panel.round, { type: 'mark', cell: this.panel.selection.cell });
    if (result.error) { this.panel.message = result.error.message; return false; }
    this.panel.round = result.state;
    this.panel.message = `${outcomeMessage(result.events, result.state.config.width)} A mark is a free note, not proof.`;
    if (this.mode === 'practice' && this.practice.lesson.step === 1) this.practice.lesson.marked = result.state.marked[PRACTICE_TARGET];
    return true;
  }

  fire() {
    const view = this.view();
    if (!view.selection.canFire) {
      if (!this.pending) this.panel.message = view.selection.fireBlockedReason;
      return null;
    }
    const owner = this.panel;
    const { cell, depth } = owner.selection;
    const result = applyAction(owner.round, { type: 'probe', cell, depth });
    if (result.error) { owner.message = result.error.message; return null; }
    // Commit once, before any animation. Finishing/aborting motion never calls the reducer.
    owner.round = result.state;
    owner.lastEvent = result.events[0];
    this.pending = { token: ++this.sequence, owner, mode: this.mode, event: result.events[0], events: result.events };
    return this.pending;
  }

  finishProbe(token = this.pending?.token) {
    if (!this.pending || token !== this.pending.token) return false;
    const { owner, mode, event, events } = this.pending;
    this.pending = null;
    owner.message = outcomeMessage(events, owner.round.config.width);
    if (mode === 'practice') {
      if (owner.lesson.step === 3) owner.lesson.fired = true;
      else if (owner.lesson.step === 4) owner.lesson.complete = true;
      if (owner.round.status !== 'playing') owner.lesson.complete = true;
    }
    return event;
  }

  retry() {
    this.finishProbe();
    if (this.mode !== 'game') return this.startTutorial();
    this.normal = roundPanel(createRound({ seed: this.normal.round.seed }));
    return this.view();
  }

  newCave() {
    this.finishProbe();
    this.normal = roundPanel(createRound({ seed: this.newSeed() }));
    this.mode = 'game';
    return this.view();
  }

  loadCode(text) {
    const seed = parseCaveCode(String(text).trim().toLowerCase());
    if (seed === null) return false;
    this.finishProbe();
    this.initialSeed = seed;
    this.normal = roundPanel(createRound({ seed }));
    this.mode = 'game';
    return true;
  }

  exportLog() {
    if (this.mode !== 'game' || this.normal.round.status === 'playing' || this.pending) return null;
    return roundLog(this.normal.round);
  }
}
