import test from 'node:test';
import assert from 'node:assert/strict';
import { createPage } from './dom_stub.js';
import { mountRoost } from '../../app/src/ui.js';
import { createRound } from '../../app/src/game.js';
import { playSampleRound, sampleRoundLogText } from '../../tools/export_sample_round.js';

function start(options = {}, offerDownload = null) {
  const page = createPage(options);
  const app = mountRoost({ doc: page.doc, win: page.win, initialSeed: 0x0135288f, newSeed: () => 0x1234abcd, offerDownload });
  return { ...page, app, session: app.session };
}

function changeDepth(page, depth) {
  page.byId('depth-slider').value = String(depth);
  page.doc.dispatch('input', page.byId('depth-slider'));
}

function practiceToFire(page) {
  page.click('learn-button');
  page.click(page.cells()[5]);
  page.click('lesson-next');
  page.click(page.cells()[10]);
  page.click('mark-button');
  page.click('lesson-next');
  changeDepth(page, 8);
  page.click('lesson-next');
}

function probe(page, action) {
  page.click(page.cells()[action.cell]);
  changeDepth(page, action.depth);
  page.click('fire-button');
  page.flush();
}

test('landing, five action-gated lesson steps, skip, and fresh main round are wired', () => {
  const page = start({ reduced: true });
  assert.equal(page.byId('welcome').hidden, false);
  assert.equal(page.doc.activeElement, page.byId('learn-button'));
  assert.equal(page.cells().length, 16);
  assert.equal(page.byId('mark-section').hidden, true);
  assert.equal(page.byId('depth-section').hidden, true);
  page.click('learn-button');
  assert.equal(page.byId('welcome').hidden, true);
  assert.equal(page.byId('lesson-next').disabled, true);
  page.click(page.cells()[5]);
  assert.equal(page.byId('lesson-next').disabled, false);
  assert.equal(page.cells().filter(cell => cell.dataset.neighbour === 'true').length, 8);
  assert.match(page.byId('lesson-instruction').textContent, /including diagonals/);
  page.click('lesson-next');
  assert.equal(page.byId('mark-section').hidden, false);
  page.click(page.cells()[10]);
  page.click('mark-button');
  assert.equal(page.cells()[10].dataset.marked, 'true');
  assert.match(page.byId('lesson-instruction').textContent, /not proof/);
  page.click('lesson-next');
  assert.equal(page.doc.activeElement, page.byId('depth-slider'));
  assert.equal(page.byId('depth-section').hidden, false);
  assert.equal(page.byId('fire-section').hidden, true);
  changeDepth(page, 8);
  assert.equal(page.byId('photo-odds').textContent, '73%');
  assert.equal(page.byId('wake-odds').textContent, '27%');
  assert.equal(page.byId('cost-value').textContent, '8 battery');
  assert.match(page.byId('depth-slider').getAttribute('aria-valuetext'), /If a bat is here/);
  page.click('lesson-next');
  assert.equal(page.doc.activeElement, page.byId('fire-button'));
  assert.equal(page.byId('fire-section').hidden, false);
  page.click('fire-button');
  assert.match(page.byId('outcome-text').textContent, /Squeak/);
  assert.equal(page.byId('battery-value').textContent, '52 / 60');
  assert.equal(page.byId('hearts-value').textContent, '2 / 3');
  assert.equal(page.byId('photos-value').textContent, '0 / 2');
  assert.equal(page.doc.activeElement, page.byId('lesson-next'));
  page.click('lesson-next');
  assert.match(page.byId('lesson-counter').textContent, /5 OF 5/);
  probe(page, { cell: 11, depth: 1 });
  assert.equal(page.byId('start-cave').hidden, false);
  assert.equal(page.doc.activeElement, page.byId('start-cave'));
  assert.match(page.byId('lesson-instruction').textContent, /empty cell/);
  page.click('start-cave');
  assert.equal(page.cells().length, 36);
  assert.equal(page.byId('lesson-coach').hidden, true);
  assert.equal(page.byId('battery-value').textContent, '60 / 60');
  assert.equal(page.byId('hearts-value').textContent, '3 / 3');
  assert.equal(page.byId('photos-value').textContent, '0 / 6');
  assert.equal(page.win.location.hash, '#cave=0135288f');
  page.app.destroy();
});

test('keyboard lesson actions, depth shortcuts, help focus and blocked fire work', () => {
  const page = start({ reduced: true });
  page.click('learn-button');
  const inspect = page.key('Enter');
  assert.equal(inspect.defaultPrevented, true);
  assert.equal(page.session.practice.lesson.inspected, true);
  page.click('lesson-next');
  page.key('ArrowRight'); page.key('s');
  assert.equal(page.session.practice.selection.cell, 10);
  page.key('m');
  assert.equal(page.session.practice.round.probesFired, 0);
  assert.equal(page.session.practice.round.marked[10], true);
  page.click('lesson-next');
  page.key('0'); page.key('+'); page.key('=');
  assert.equal(page.byId('depth-value').textContent, '12');
  page.key('-');
  assert.equal(page.byId('depth-value').textContent, '11');
  page.key('h');
  assert.equal(page.byId('help-panel').hidden, false);
  assert.equal(page.doc.activeElement, page.byId('help-title'));
  page.key('Enter');
  assert.equal(page.session.practice.round.probesFired, 0);
  page.key('Escape');
  assert.equal(page.byId('help-panel').hidden, true);
  assert.equal(page.doc.activeElement, page.byId('help-toggle'));
  page.click('practice-skip');
  page.click(page.cells()[0]);
  assert.equal(page.byId('fire-button').disabled, true);
  assert.match(page.byId('action-hint').textContent, /already lit/);
  page.key('Enter');
  assert.equal(page.session.normal.round.probesFired, 0);
  page.app.destroy();
});

test('animation locks duplicate firing, supports pause/reduced-motion changes and preserves committed results', () => {
  for (const interrupt of ['skip', 'key', 'pause', 'reduce', 'visibility', 'pagehide', 'tutorial', 'resize', 'finish']) {
    const page = start();
    page.click('welcome-skip');
    page.click(page.cells()[13]);
    changeDepth(page, 8);
    page.click('fire-button');
    assert.equal(page.byId('probe-animation').hidden, false);
    assert.equal(page.byId('fire-button').disabled, true);
    const committed = page.session.normal.round;
    page.doc.dispatch('click', page.byId('fire-button')); // Even a synthetic repeat is guarded.
    assert.equal(page.session.normal.round, committed);
    if (interrupt === 'skip') page.click('skip-animation');
    else if (interrupt === 'key') page.key('Enter', page.cells()[13]);
    else if (interrupt === 'pause') page.click('motion-toggle');
    else if (interrupt === 'reduce') page.reduceMotion(true);
    else if (interrupt === 'visibility') { page.doc.hidden = true; page.doc.dispatch('visibilitychange', null); }
    else if (interrupt === 'pagehide') page.win.emit('pagehide');
    else if (interrupt === 'tutorial') page.click('replay-lesson');
    else if (interrupt === 'resize') page.win.emit('resize');
    page.flush();
    assert.equal(page.session.normal.round, committed);
    assert.equal(page.session.normal.round.probesFired, 1);
    assert.equal(page.session.pending, null);
    if (interrupt === 'tutorial') page.click('practice-skip');
    assert.equal(page.byId('probe-animation').hidden, true);
    assert.match(page.byId('outcome-text').textContent, /Photographed/);
    assert.equal(page.byId('photos-value').textContent, '1 / 6');
    page.app.destroy();
  }
});

test('skip during practice animation and restart never alter or reset an existing cave', () => {
  const page = start();
  page.click('welcome-skip');
  probe(page, { cell: 13, depth: 8 });
  const original = page.session.normal.round;
  page.click('replay-lesson');
  page.click(page.cells()[5]); page.click('lesson-next');
  page.click(page.cells()[10]); page.click('mark-button'); page.click('lesson-next');
  changeDepth(page, 8); page.click('lesson-next'); page.click('fire-button');
  assert.equal(page.session.pending.mode, 'practice');
  page.click('practice-skip');
  page.flush();
  assert.equal(page.session.mode, 'game');
  assert.equal(page.byId('lesson-next').hidden, true);
  assert.equal(page.session.normal.round, original);
  assert.equal(page.byId('battery-value').textContent, '52 / 60');
  page.click('replay-lesson');
  assert.equal(page.session.practice.round.probesFired, 0);
  assert.equal(page.session.practice.lesson.step, 0);
  page.app.destroy();
});

test('normal-round hidden cells, labels, data and odds do not disclose occupancy', () => {
  const presentations = [];
  for (const bats of [[3, 8], [3, 10]]) {
    const page = start({ reduced: true });
    page.click('welcome-skip');
    page.session.normal.round = createRound({ seed: 99, config: { width: 4, height: 3, bats: 2, battery: 20, hearts: 2, maxDepth: 12 }, cave: { batCells: bats, startCell: 0 } });
    page.click(page.cells()[10]);
    changeDepth(page, 8);
    const selected = page.cells()[10];
    presentations.push({ label: selected.getAttribute('aria-label'), data: { ...selected.dataset }, text: selected.textContent, markup: selected.innerHTML, photo: page.byId('photo-odds').textContent, wake: page.byId('wake-odds').textContent, hint: page.byId('action-hint').textContent, kind: page.byId('selection-kind').textContent });
    assert.equal(selected.innerHTML, '');
    assert.equal(selected.textContent, '');
    page.app.destroy();
  }
  assert.deepEqual(presentations[0], presentations[1]);
});

test('won result, console log export, same-cave replay and new cave preserve original semantics', async () => {
  const downloads = [];
  const page = start({ reduced: true }, (name, type, content) => downloads.push({ name, type, content }));
  page.click('welcome-skip');
  for (const action of playSampleRound().actions) probe(page, action);
  assert.equal(page.byId('result-panel').hidden, false);
  assert.equal(page.byId('control-panel').hidden, true);
  assert.equal(page.doc.activeElement, page.byId('result-title'));
  assert.equal(page.byId('result-title').textContent, 'Every bat accounted for!');
  assert.match(page.byId('result-explanation').textContent, /photographed or woken/);
  assert.equal(page.byId('result-probes').children.length, 10);
  page.click('download-button');
  await Promise.resolve();
  assert.deepEqual(downloads, [{ name: 'roost-round-0135288f.json', type: 'application/json', content: sampleRoundLogText() }]);
  assert.match(page.byId('download-status').textContent, /Qollab console/);
  page.key('r');
  assert.equal(page.session.normal.round.probesFired, 0);
  assert.equal(page.byId('result-panel').hidden, true);
  for (const action of playSampleRound().actions) probe(page, action);
  page.key('n');
  assert.equal(page.win.location.hash, '#cave=1234abcd');
  assert.equal(page.byId('battery-value').textContent, '60 / 60');
  page.app.destroy();
});

test('cave-code entry survives blocked history; hash changes ask before replacing an active round', () => {
  const page = start({ reduced: true, blockedHistory: true });
  page.click('welcome-skip');
  page.click('code-toggle');
  assert.equal(page.doc.activeElement, page.byId('code-input'));
  page.byId('code-input').value = 'BAD';
  page.doc.dispatch('submit', page.byId('code-panel'));
  assert.match(page.byId('code-error').textContent, /eight/);
  page.byId('code-input').value = 'DEADBEEF';
  page.doc.dispatch('submit', page.byId('code-panel'));
  assert.equal(page.byId('cave-code').textContent, 'deadbeef');
  probe(page, { cell: 19, depth: 8 });
  const current = page.session.normal.round;
  page.win.location.hash = '#cave=00000001';
  page.win.emit('hashchange');
  assert.equal(page.byId('pending-code-panel').hidden, false);
  assert.equal(page.session.normal.round, current);
  page.click('keep-cave');
  assert.equal(page.session.normal.round, current);
  page.win.location.hash = '#cave=00000002'; page.win.emit('hashchange');
  page.click('accept-code');
  assert.equal(page.session.normal.round.seed, 2);
  assert.equal(page.session.normal.round.probesFired, 0);
  page.app.destroy();
});

test('both loss panels explain their cause and still offer log export and retry', () => {
  for (const reason of ['lost_woke', 'lost_battery']) {
    const page = start({ reduced: true });
    page.click('welcome-skip');
    if (reason === 'lost_woke') for (const cell of [13, 16, 18]) probe(page, { cell, depth: 1 });
    else while (page.session.normal.round.status === 'playing') {
      const round = page.session.normal.round;
      const cell = round.opened.findIndex((open, index) => !open && !round.batCells.includes(index));
      probe(page, { cell, depth: 12 });
    }
    assert.equal(page.session.normal.round.status, reason);
    assert.equal(page.byId('result-panel').hidden, false);
    assert.match(page.byId('result-explanation').textContent, reason === 'lost_woke' ? /No hearts remain/ : /battery ran out/);
    page.click('download-button');
    assert.equal(page.downloads.length, 1);
    assert.equal(JSON.parse(page.downloads[0].content).result.status, reason);
    page.click('retry-button');
    assert.equal(page.session.normal.round.status, 'playing');
    page.app.destroy();
  }
});
