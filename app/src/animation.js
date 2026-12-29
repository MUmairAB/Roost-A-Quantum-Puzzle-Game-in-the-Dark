import { buildProbeAnimation } from './view_model.js';

// Playback reads a committed event. It never chooses or applies an outcome.
export function createProbePlayback({ event, width, clock, onFrame, onFinish }) {
  const animation = buildProbeAnimation(event, width);
  let frameIndex = 0;
  let timer = null;
  let active = false;
  let finished = false;

  function finish() {
    if (finished) return;
    finished = true;
    active = false;
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
    onFinish();
  }

  function step() {
    if (!active || finished) return;
    if (frameIndex < animation.frames.length) {
      onFrame(animation.frames[frameIndex], animation.title);
      frameIndex += 1;
      timer = clock.setTimeout(step, animation.frameMs);
    } else {
      onFrame({ ...animation.frames.at(-1), caption: animation.finalCaption }, animation.title);
      timer = clock.setTimeout(finish, animation.holdMs);
    }
  }

  return {
    start({ instant = false } = {}) {
      if (active || finished) return;
      active = true;
      if (instant) finish();
      else step();
    },
    finish,
    get active() { return active; },
  };
}
