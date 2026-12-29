// Light DOM presentation. Only the public view model reaches cells and labels.
import { RoostSession, UI_VERSION } from './session.js';
import { CLUE_CELL, practiceNeighbours } from './tutorial.js';
import { neighbourIndices } from './board.js';
import { priceList } from './probe.js';
import { formatPercent, locationHashForSeed, seedFromLocationHash } from './view_model.js';
import { formatCaveCode, parseCaveCode } from './random.js';
import { icon, batArt, heroArt } from './art.js';
import { createProbePlayback } from './animation.js';

const MOVE_KEYS = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], w: [-1, 0], s: [1, 0], a: [0, -1], d: [0, 1] };
const CELL_NAMES = { dark: 'Unexplored', open: 'Clue', photographed: 'Photographed', woken: 'Woken', missed: 'Not found', revealed: 'Revealed' };

export function mountRoost({ doc, win, initialSeed, newSeed, offerDownload = null }) {
  const root = doc.getElementById('roost');
  const byId = id => doc.getElementById(id);
  const session = new RoostSession({ initialSeed, newSeed });
  const reducedMotion = win.matchMedia('(prefers-reduced-motion: reduce)');
  const clock = { setTimeout: (callback, delay) => win.setTimeout(callback, delay), clearTimeout: timer => win.clearTimeout(timer) };
  let paused = false;
  let playback = null;
  let cellButtons = [];
  let gridShape = '';
  let lastMode = null;
  let lastResult = null;
  let pendingCode = null;
  let downloadBusy = false;
  let destroyed = false;
  const listeners = [];
  const feedbackTimers = new Set();

  function listen(target, name, callback) {
    target.addEventListener(name, callback);
    listeners.push(() => target.removeEventListener(name, callback));
  }

  for (const element of root.querySelectorAll('[data-icon]')) element.innerHTML = icon(element.dataset.icon);
  byId('hero-art').innerHTML = heroArt();
  byId('ui-version').textContent = UI_VERSION;

  function show(id, visible) { byId(id).hidden = !visible; }
  function text(id, value) { byId(id).textContent = value ?? ''; }
  function disable(id, disabled) {
    byId(id).disabled = disabled;
    byId(id).setAttribute('aria-disabled', String(disabled));
  }

  function motionPreference() {
    root.dataset.motion = reducedMotion.matches ? 'reduced' : paused ? 'paused' : 'on';
    text('motion-toggle', reducedMotion.matches ? 'Reduced motion' : paused ? 'Resume motion' : 'Pause motion');
    byId('motion-toggle').setAttribute('aria-pressed', String(paused || reducedMotion.matches));
    byId('motion-toggle').disabled = reducedMotion.matches;
  }

  function syncHash() {
    if (session.mode !== 'game') return;
    try { win.history.replaceState(null, '', locationHashForSeed(session.normal.round.seed)); }
    catch { /* Opaque sandbox origins may refuse history writes; code entry still works. */ }
  }

  function buildGrid(view) {
    const shape = `${view.mode === 'game' ? 'game' : 'practice'}:${view.width}:${view.height}`;
    if (shape === gridShape) return;
    gridShape = shape;
    cellButtons = [];
    const grid = byId('grid');
    grid.replaceChildren();
    grid.style.setProperty('--columns', String(view.width));
    grid.setAttribute('aria-label', `${view.isPractice ? 'Practice cave' : 'Cave'}, columns A to ${view.columnLabels.at(-1)}, rows 1 to ${view.height}`);
    const label = (value, isColumn = false) => {
      const element = doc.createElement('span');
      element.className = `grid-label${isColumn ? ' column' : ''}`;
      element.textContent = value;
      element.setAttribute('aria-hidden', 'true');
      grid.append(element);
    };
    label('');
    view.columnLabels.forEach(value => label(value, true));
    for (let row = 0; row < view.height; row += 1) {
      label(String(row + 1));
      for (let column = 0; column < view.width; column += 1) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'cell';
        button.dataset.index = String(row * view.width + column);
        button.tabIndex = -1;
        grid.append(button);
        cellButtons.push(button);
      }
    }
  }

  function cellMarkup(cell) {
    if (cell.kind === 'photographed') return `<span class="photo-frame">${batArt()}</span>`;
    if (cell.kind === 'woken') return `<span class="woken-bat">${batArt(true)}</span>`;
    if (cell.kind === 'missed') return batArt();
    if (cell.marked) return icon('flag');
    return null;
  }

  function transientFeedback(button, kind) {
    if (paused || reducedMotion.matches || !kind) return;
    button.dataset.feedback = kind;
    const timer = win.setTimeout(() => {
      button.dataset.feedback = '';
      feedbackTimers.delete(timer);
    }, 600);
    feedbackTimers.add(timer);
  }

  function renderCells(view) {
    let clue = view.cells[view.selection.cell].kind === 'open' ? view.selection.cell : null;
    if (view.isPractice && view.tutorial.step < 2) clue = CLUE_CELL;
    const teachNeighbours = view.isPractice && view.tutorial.step < 2
      ? session.practice.lesson.inspected ? practiceNeighbours() : []
      : clue === null ? [] : neighbourIndices(clue, view.width, view.height);
    const highlighted = new Set(teachNeighbours);
    for (const cell of view.cells) {
      const button = cellButtons[cell.index];
      const oldKind = button.dataset.kind;
      const oldMarked = button.dataset.marked;
      button.dataset.kind = cell.kind;
      button.dataset.marked = String(cell.marked);
      button.dataset.selected = String(cell.selected);
      button.dataset.clue = String(clue === cell.index);
      button.dataset.neighbour = String(highlighted.has(cell.index));
      button.setAttribute('aria-label', cell.ariaLabel.replace(', dark', ', unexplored').replace(', lit', ', open'));
      button.setAttribute('aria-pressed', String(cell.selected));
      button.setAttribute('aria-disabled', String(view.busy));
      button.tabIndex = cell.selected ? 0 : -1;
      const signature = `${cell.kind}:${cell.text}:${cell.marked}`;
      if (button.dataset.rendered !== signature) {
        const markup = cellMarkup(cell);
        if (markup) button.innerHTML = markup;
        else button.textContent = cell.text;
        button.dataset.rendered = signature;
        if (oldKind && (oldKind !== cell.kind || oldMarked !== String(cell.marked))) {
          transientFeedback(button, cell.marked ? 'mark' : cell.kind);
        }
      }
    }
    const clueCell = clue === null ? null : view.cells[clue];
    text('clue-caption-text', clueCell
      ? `${clueCell.name}: ${clueCell.count} ${clueCell.count === 1 ? 'bat' : 'bats'} in its neighbours, including diagonals.`
      : view.isPractice && !session.practice.lesson.complete
        ? 'Tap an open clue to highlight the neighbours it counts.'
        : 'A flag is your note. A photo or wake confirms a bat.');
  }

  function renderResources(view) {
    for (const item of view.statusItems.filter(item => item.key !== 'cave')) {
      const element = byId(`${item.key}-value`);
      const changed = element.textContent !== item.value;
      element.textContent = item.value;
      if (changed && lastMode === view.mode && !paused && !reducedMotion.matches) {
        element.classList.remove('resource-change');
        element.classList.add('resource-change');
        const timer = win.setTimeout(() => { element.classList.remove('resource-change'); feedbackTimers.delete(timer); }, 500);
        feedbackTimers.add(timer);
      }
    }
  }

  function renderLesson(view) {
    show('lesson-coach', view.isPractice);
    show('practice-badge', view.isPractice);
    show('practice-skip', view.isPractice);
    show('practice-note', view.isPractice);
    show('code-toggle', !view.isPractice);
    show('lesson-next', view.isPractice && view.mode !== 'welcome' && view.tutorial.step < 4);
    if (!view.isPractice) return;
    const welcome = view.mode === 'welcome';
    const lesson = view.tutorial;
    text('lesson-title', welcome ? 'Meet your practice cave.' : lesson.title);
    text('lesson-instruction', welcome ? 'Start with the highlighted 1. You’ll read its neighbours, mark a suspected bat, choose depth, and try a probe before your own cave.' : lesson.instruction);
    text('lesson-counter', session.practice.lesson.complete ? 'LESSON COMPLETE' : `STEP ${lesson.step + 1} OF 5`);
    for (let step = 0; step < 5; step += 1) {
      const element = byId(`step-${step}`);
      if (step === lesson.step) element.setAttribute('aria-current', 'step');
      else element.removeAttribute('aria-current');
      element.dataset.complete = String(step < lesson.step || session.practice.lesson.complete);
    }
    text('lesson-next', lesson.nextLabel);
    disable('lesson-next', !lesson.canNext || view.busy);
    show('start-cave', session.practice.lesson.complete);
    text('start-cave', view.canResume ? 'Return to your cave →' : 'Start a new cave →');
    text('practice-skip', view.canResume ? 'Skip tutorial — return to cave' : 'Skip tutorial — play');
    text('practice-note', view.canResume ? 'Your normal round is saved while you practise. Return whenever you’re ready.' : 'Practice has its own battery, hearts and outcomes. Your full cave starts fresh.');
  }

  function renderControls(view) {
    const { selection, priceList: prices } = view;
    const complete = view.isPractice && session.practice.lesson.complete;
    const step = view.tutorial?.step;
    const revealMark = !view.isPractice || (view.mode === 'practice' && step >= 1 && !complete);
    const revealDepth = !view.isPractice || (view.mode === 'practice' && step >= 2 && !complete);
    const revealFire = !view.isPractice || (view.mode === 'practice' && step >= 3 && !complete);
    show('mark-section', revealMark);
    show('depth-section', revealDepth);
    show('fire-section', revealFire);
    show('inspect-tip', !revealDepth || complete);
    show('depth-comparison', view.isPractice && step === 2);
    show('outcome-examples', view.isPractice && session.practice.lesson.fired && !view.busy);
    text('selection-title', complete ? 'Before your own cave' : `Selected ${selection.name}`);
    const cell = view.cells[selection.cell];
    text('selection-kind', complete ? 'Ready' : cell.marked ? '⚑ Marked' : CELL_NAMES[cell.kind]);
    text('inspect-tip-text', complete
      ? 'Find all six bats with at least one heart left. Photos and wakes both find a bat; only photos add to your collection. No hearts, or no battery with bats left, ends the round.'
      : step === 1 ? 'The 1 at B2 has only one unexplored neighbour: C3. That is where this clue places its bat.'
        : 'A number counts bats in its eight neighbours, including the corners. Tap B2 to see them.');
    text('mark-label', `${cell.marked ? 'Unmark' : 'Mark'} ${selection.name}`);
    disable('mark-button', !selection.canMark);
    text('mark-hint', selection.canMark ? 'A free note, not proof.' : selection.markBlockedReason);
    byId('depth-slider').value = String(selection.depth);
    byId('depth-slider').max = String(selection.depthMax);
    byId('depth-slider').setAttribute('aria-valuetext', `${selection.depth} cycles, ${prices.cost} battery. If a bat is here: ${prices.photoText} photo, ${prices.wakeText} wake.`);
    disable('depth-slider', view.busy || !revealDepth);
    disable('depth-down', view.busy || !selection.canDecrease);
    disable('depth-up', view.busy || !selection.canIncrease);
    text('depth-value', selection.depth);
    text('cost-value', `${prices.cost} battery`);
    text('photo-odds', prices.photoText);
    text('wake-odds', prices.wakeText);
    const odds = priceList(selection.depth);
    byId('photo-bar').style.width = `${100 * odds.photoIfBat}%`;
    byId('wake-bar').style.width = `${100 * odds.wakeIfBat}%`;
    const shallow = priceList(1);
    text('compare-shallow', `Depth 1 · Cost 1 · ${formatPercent(shallow.photoIfBat)} photo / ${formatPercent(shallow.wakeIfBat)} wake`);
    text('compare-deep', `Depth ${selection.depth} · Cost ${prices.cost} · ${prices.photoText} photo / ${prices.wakeText} wake`);
    text('fire-label', view.busy ? 'Probe resolving…' : `Fire at ${selection.name} · ${prices.cost} battery`);
    disable('fire-button', !selection.canFire);
    text('action-hint', view.mode === 'practice' && step === 3 && session.practice.lesson.fired && !view.busy
      ? view.tutorial.instruction
      : selection.fireBlockedReason ?? (view.isPractice ? 'The same model and odds as the full game.' : 'Read the clues, choose your depth, then fire.'));
    for (const [id, anchor] of [['mark-section', 'mark'], ['depth-section', 'depth'], ['fire-section', 'fire']]) {
      byId(id).dataset.teaching = String(view.mode === 'practice' && view.tutorial.anchor === anchor && !complete && !view.busy);
    }
    show('probe-animation', view.busy);
  }

  function renderOutcome(view) {
    const event = view.lastEvent;
    text('outcome-text', view.busy ? `Probing ${view.selection.name} at depth ${view.selection.depth}…` : view.message || 'Read the instruction above, then try the highlighted control.');
    const outcome = event?.outcome;
    const kind = outcome === 'home' ? 'photo' : outcome === 'crossed' ? 'empty' : outcome ? 'wake' : '';
    byId('outcome').dataset.kind = view.busy ? '' : kind;
    if (event && !view.busy) {
      byId('outcome-art').innerHTML = kind === 'photo' ? batArt() : kind === 'wake' ? batArt(true) : icon('sun');
      text('outcome-change', `Last probe: −${event.depth} battery${kind === 'photo' ? ' · +1 photo · hearts unchanged' : kind === 'wake' ? ' · −1 heart · no photo' : ' · empty cell opened · hearts unchanged'}`);
    } else {
      byId('outcome-art').replaceChildren();
      text('outcome-change', '');
    }
  }

  function renderResult(view) {
    const result = view.result;
    text('result-title', result.title);
    text('result-explanation', result.status === 'won'
      ? 'Every bat was photographed or woken, and you have a heart left. Try the same cave to explore a different battery plan.'
      : result.status === 'lost_woke'
        ? 'No hearts remain. A wake costs one heart, even when it finds the last bat. Try again with clues and a different depth plan.'
        : 'The battery ran out with bats still to find. Safe cells need only depth 1; deeper probes can protect hearts where you suspect a bat.');
    byId('result-art').innerHTML = batArt(result.status !== 'won');
    byId('result-stats').replaceChildren();
    for (const item of result.stats) {
      const term = doc.createElement('dt');
      term.textContent = item.label;
      const value = doc.createElement('dd');
      value.textContent = item.value;
      byId('result-stats').append(term, value);
    }
    byId('result-probes').replaceChildren();
    for (const line of result.probeLines) {
      const item = doc.createElement('li');
      item.textContent = line.replace(/^\d+\. /, '');
      byId('result-probes').append(item);
    }
  }

  function render() {
    if (destroyed) return;
    const view = session.view();
    root.dataset.mode = view.mode;
    root.dataset.busy = String(view.busy);
    show('welcome', view.mode === 'welcome');
    show('replay-lesson', view.mode !== 'welcome');
    text('replay-lesson', view.mode === 'practice' ? 'Restart lesson' : 'Replay tutorial');
    text('mode-label', view.isPractice ? 'LEARN BY PLAYING' : 'READ THE CAVE. CHOOSE YOUR LIGHT.');
    text('cave-title', view.isPractice ? 'Practice cave' : 'Your cave');
    text('cave-code', view.isPractice ? formatCaveCode(session.initialSeed) : view.caveCode);
    renderLesson(view);
    renderResources(view);
    buildGrid(view);
    renderCells(view);
    const over = !view.isPractice && !view.isPlaying && !view.busy;
    show('control-panel', !over);
    show('result-panel', over);
    if (over) renderResult(view);
    else renderControls(view);
    renderOutcome(view);
    if (over && lastResult !== session.normal.round) {
      text('download-status', '');
      byId('result-title').focus();
    }
    lastResult = over ? session.normal.round : null;
    lastMode = view.mode;
    return view;
  }

  function stopPlayback() {
    playback?.finish();
    playback = null;
  }

  function focusSelection() { cellButtons[session.panel.selection.cell]?.focus(); }

  function beginLesson() {
    stopPlayback();
    session.startTutorial();
    show('code-panel', false);
    render();
    focusSelection();
  }

  function startGame() {
    stopPlayback();
    session.play();
    render();
    syncHash();
    focusSelection();
  }

  function fire() {
    const pending = session.fire();
    render();
    if (!pending) return;
    playback = createProbePlayback({
      event: pending.event, width: pending.owner.round.config.width, clock,
      onFrame(frame, title) {
        if (destroyed || session.pending?.token !== pending.token) return;
        text('probe-title', title);
        text('probe-caption', frame.caption);
        byId('path-home').style.width = `${frame.homePercent}%`;
        byId('path-cell').style.width = `${frame.cellPercent}%`;
        text('path-home-value', frame.homeText);
        text('path-cell-value', frame.cellText);
      },
      onFinish() {
        playback = null;
        session.finishProbe(pending.token);
        const focusWasSkip = doc.activeElement === byId('skip-animation');
        const focusWasFire = doc.activeElement === byId('fire-button');
        const view = render();
        if (!view) return;
        if (view.isPractice && session.practice.lesson.complete) {
          byId('start-cave').focus();
        } else if (view.isPractice && session.practice.lesson.fired) {
          byId('lesson-next').focus();
        } else if (view.isPlaying && (focusWasSkip || focusWasFire)) focusSelection();
      },
    });
    playback.start({ instant: reducedMotion.matches || paused });
  }

  function selectCell(cell, focus = true) {
    if (!session.select(cell)) return;
    render();
    if (focus) focusSelection();
  }

  function setDepth(depth) { session.setDepth(depth); render(); }

  function openHelp(open) {
    show('help-panel', open);
    byId('help-toggle').setAttribute('aria-expanded', String(open));
    if (open) byId('help-title').focus();
    else byId('help-toggle').focus();
  }

  function askLoadCode(code) {
    if (parseCaveCode(code) === null) {
      text('code-error', 'Enter exactly eight hexadecimal characters (0–9 and a–f).');
      return;
    }
    if (session.normal?.round.status === 'playing' && session.normal.round.actions.length > 0) {
      pendingCode = code;
      text('pending-code-text', `Start cave ${code}? This replaces your current round. Its cave code can reproduce it with the same moves.`);
      show('pending-code-panel', true);
      byId('accept-code').focus();
    } else loadCode(code);
  }

  function loadCode(code) {
    stopPlayback();
    if (!session.loadCode(code)) return;
    pendingCode = null;
    show('pending-code-panel', false);
    show('code-panel', false);
    byId('code-toggle').setAttribute('aria-expanded', 'false');
    text('code-error', '');
    render();
    syncHash();
    focusSelection();
  }

  async function downloadLog() {
    if (downloadBusy) return;
    const log = session.exportLog();
    if (!log) return;
    downloadBusy = true;
    disable('download-button', true);
    const name = `roost-round-${log.cave_code}.json`;
    const content = `${JSON.stringify(log, null, 2)}\n`;
    try {
      if (offerDownload) {
        await offerDownload(name, 'application/json', content);
        text('download-status', 'Round log ready in the Qollab console below the game.');
      } else {
        const blob = new win.Blob([content], { type: 'application/json' });
        const url = win.URL.createObjectURL(blob);
        const link = doc.createElement('a');
        link.href = url;
        link.download = name;
        doc.body.append(link);
        link.click();
        link.remove();
        win.setTimeout(() => win.URL.revokeObjectURL(url), 1000);
        text('download-status', 'Round log download offered. Keep it to verify this round.');
      }
    } catch (error) {
      text('download-status', `Download could not be offered: ${error.message}. Try again before leaving this run.`);
    } finally {
      downloadBusy = false;
      disable('download-button', false);
    }
  }

  listen(byId('learn-button'), 'click', beginLesson);
  listen(byId('replay-lesson'), 'click', beginLesson);
  for (const id of ['welcome-skip', 'practice-skip', 'start-cave']) listen(byId(id), 'click', startGame);
  listen(byId('lesson-next'), 'click', () => {
    if (!session.nextLesson()) return;
    render();
    if (session.practice.lesson.step === 2) byId('depth-slider').focus();
    else if (session.practice.lesson.step === 3) byId('fire-button').focus();
    else focusSelection();
  });
  listen(byId('grid'), 'click', event => {
    const button = event.target.closest('.cell');
    if (button) selectCell(Number(button.dataset.index));
  });
  listen(byId('mark-button'), 'click', () => { session.mark(); render(); });
  listen(byId('depth-down'), 'click', () => setDepth(session.panel.selection.depth - 1));
  listen(byId('depth-up'), 'click', () => setDepth(session.panel.selection.depth + 1));
  listen(byId('depth-slider'), 'input', () => setDepth(Number(byId('depth-slider').value)));
  listen(byId('fire-button'), 'click', fire);
  listen(byId('skip-animation'), 'click', stopPlayback);
  listen(byId('motion-toggle'), 'click', () => { paused = !paused; motionPreference(); if (paused) stopPlayback(); });
  const motionChanged = () => { motionPreference(); if (reducedMotion.matches) stopPlayback(); };
  if (reducedMotion.addEventListener) listen(reducedMotion, 'change', motionChanged);
  listen(byId('help-toggle'), 'click', () => openHelp(byId('help-panel').hidden));
  listen(byId('help-close'), 'click', () => openHelp(false));
  listen(byId('retry-button'), 'click', () => { stopPlayback(); session.retry(); render(); syncHash(); focusSelection(); });
  listen(byId('new-cave-button'), 'click', () => { stopPlayback(); session.newCave(); render(); syncHash(); focusSelection(); });
  listen(byId('download-button'), 'click', downloadLog);
  listen(byId('code-toggle'), 'click', () => {
    const open = byId('code-panel').hidden;
    show('code-panel', open);
    byId('code-toggle').setAttribute('aria-expanded', String(open));
    if (open) { byId('code-input').value = formatCaveCode(session.normal.round.seed); byId('code-input').focus(); }
  });
  listen(byId('code-panel'), 'submit', event => {
    event.preventDefault();
    askLoadCode(byId('code-input').value.trim().toLowerCase());
  });
  listen(byId('accept-code'), 'click', () => { if (pendingCode) loadCode(pendingCode); });
  listen(byId('keep-cave'), 'click', () => { pendingCode = null; show('pending-code-panel', false); syncHash(); focusSelection(); });
  listen(win, 'hashchange', () => {
    let seed = null;
    try { seed = seedFromLocationHash(win.location.hash); } catch { return; }
    if (seed !== null && seed !== session.normal?.round.seed) askLoadCode(formatCaveCode(seed));
  });
  listen(win, 'pagehide', stopPlayback);
  listen(doc, 'visibilitychange', () => { if (doc.hidden) stopPlayback(); });
  listen(doc, 'keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey || !root.contains(event.target)) return;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (key === 'Escape' && !byId('help-panel').hidden) { event.preventDefault(); openHelp(false); return; }
    if (event.target === byId('code-input')) return;
    if (session.pending) {
      if (key !== 'Tab' && !event.repeat) { event.preventDefault(); stopPlayback(); }
      return;
    }
    if (key === 'h') { event.preventDefault(); openHelp(byId('help-panel').hidden); return; }
    if (byId('help-panel').contains(event.target) || session.mode === 'welcome') return;
    if (session.mode === 'game' && session.normal.round.status !== 'playing') {
      if (key === 'r' || key === 'n') {
        event.preventDefault();
        if (key === 'r') session.retry(); else session.newCave();
        render(); syncHash(); focusSelection();
      }
      return;
    }
    const isSlider = event.target === byId('depth-slider');
    const isCell = event.target.closest('.cell');
    const otherControl = !isCell && event.target.closest('button, input, a, summary');
    if (key in MOVE_KEYS && !(isSlider && key.startsWith('Arrow'))) {
      event.preventDefault();
      const { width, height } = session.panel.round.config;
      const { cell } = session.panel.selection;
      const [rowStep, columnStep] = MOVE_KEYS[key];
      const row = Math.max(0, Math.min(height - 1, Math.floor(cell / width) + rowStep));
      const column = Math.max(0, Math.min(width - 1, cell % width + columnStep));
      selectCell(row * width + column);
    } else if (/^[0-9]$/.test(key)) {
      event.preventDefault(); setDepth(key === '0' ? 10 : Number(key));
    } else if (['-', '_', '+', '='].includes(key)) {
      event.preventDefault(); setDepth(session.panel.selection.depth + (key === '-' || key === '_' ? -1 : 1));
    } else if ((key === 'Enter' || key === ' ') && !otherControl && !event.repeat) {
      event.preventDefault();
      if (session.mode === 'practice' && session.practice.lesson.step === 0) selectCell(session.panel.selection.cell);
      else fire();
    } else if (key === 'm' && !event.repeat) {
      event.preventDefault(); session.mark(); render();
    }
  });

  motionPreference();
  render();
  byId('learn-button').focus();
  return {
    session,
    destroy() {
      stopPlayback();
      destroyed = true;
      listeners.forEach(remove => remove());
      feedbackTimers.forEach(timer => win.clearTimeout(timer));
      feedbackTimers.clear();
    },
  };
}
