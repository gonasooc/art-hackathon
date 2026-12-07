import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as timeline from '../src/timeline.js';
import { materials, resultOrder } from '../src/resources.js';
import { typedLengthAt } from '../src/typing.js';

const appSource = (await readFile(new URL('../src/app.js', import.meta.url), 'utf8'))
  .replace(/^import .+ from ['"].+['"];?\s*$/gm, '');
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const defaultPrompt = html.match(/<textarea\b[^>]*id="prompt-input"[^>]*>([^<]*)<\/textarea>/)?.[1];
assert.ok(defaultPrompt, 'The standalone composer has its initial prompt');

// Control only the asynchronous browser boundaries. The production application
// handles the clicks, dialogs, visibility changes and playback transitions.
function playerHarness({ waitForImage = false, deferCollapse = false } = {}) {
  const elements = new Map();
  const unlocks = [];
  const images = [];
  const starts = [];
  const submissions = [];
  const frames = new Map();
  const timers = [];
  const windowListeners = new Map();
  let soundtrackOptions;
  let now = 1000;
  let nextFrame = 0;
  let motion;
  const element = () => {
    const listeners = new Map();
    const children = new Map();
    const attributes = new Map();
    const classes = new Set();
    return {
      dataset: {}, style: {}, value: '', textContent: '', innerHTML: '', scrollHeight: 24,
      classList: {
        add(name) { classes.add(name); }, remove(name) { classes.delete(name); },
        toggle(name) { if (classes.has(name)) { classes.delete(name); return false; } classes.add(name); return true; },
      },
      setAttribute(name, value) { attributes.set(name, value); },
      getAttribute(name) { return attributes.get(name); },
      focus() {}, replaceChildren() { children.clear(); }, append() {}, remove() {},
      querySelector(selector) {
        if (!children.has(selector)) children.set(selector, element());
        return children.get(selector);
      },
      querySelectorAll() { return []; }, getContext() { return null; },
      matches() { return false; }, closest() { return null; }, scrollIntoView() {},
      addEventListener(type, listener) { listeners.set(type, listener); },
      emit(type, event = {}) {
        event.target ||= this;
        event.preventDefault ||= () => { event.defaultPrevented = true; };
        return listeners.get(type)?.(event);
      },
      requestSubmit() {
        const promise = this.emit('submit');
        submissions.push(promise);
        return promise;
      },
      showModal() { this.open = true; },
      close() { this.open = false; queueMicrotask(() => this.emit('close')); },
    };
  };
  const get = selector => {
    if (!elements.has(selector)) elements.set(selector, element());
    return elements.get(selector);
  };
  get('#prompt-input').value = defaultPrompt;
  const dialogs = [get('#about-dialog'), get('#chapters-dialog'), get('#settings-dialog')];
  const document = Object.assign(element(), {
    hidden: false,
    querySelector(selector) {
      return selector === 'dialog[open]' ? dialogs.find(dialog => dialog.open) || null : get(selector);
    },
    querySelectorAll(selector) { return selector === 'dialog' ? dialogs : []; },
    createElement: element,
  });
  const context = {
    ...timeline, materials, resultOrder, typedLengthAt, imageSources: waitForImage ? ['fixture'] : [],
    audioEvents: [], musicMotif: [], document,
    window: { addEventListener(type, listener) { windowListeners.set(type, listener); }, scrollTo() {} },
    performance: { now: () => now }, matchMedia: () => ({ matches: false }),
    requestAnimationFrame(callback) { const id = ++nextFrame; frames.set(id, callback); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
    // Timers are recorded but only run when a test calls them.
    setTimeout(callback, delay) { timers.push({ callback, delay, cleared: false }); return timers.length; },
    clearTimeout(id) { if (timers[id - 1]) timers[id - 1].cleared = true; },
    PresentationMotion: class {
      constructor() {
        motion = this;
        this.phase = 'inline';
        this.expansions = 0;
        this.collapses = [];
        this.resets = 0;
      }
      get active() { return this.phase !== 'inline'; }
      expand() { this.expansions += 1; this.phase = 'expanded'; return Promise.resolve(true); }
      collapse() {
        this.phase = 'collapsing';
        if (!deferCollapse) { this.phase = 'inline'; return Promise.resolve(true); }
        return new Promise(resolve => this.collapses.push((result = true) => {
          // A completed animation callback may arrive after a newer view reset.
          // Keep that callback deliverable so the application's own generation
          // check, rather than the fake animation, must reject stale completion.
          // `false` is what a reset() or an externally canceled animation returns.
          if (this.phase === 'collapsing') this.phase = 'inline';
          resolve(result);
        }));
      }
      reset() { this.resets += 1; this.phase = 'inline'; }
      refresh() {}
    },
    Image: class { constructor() { images.push(this); } },
    Soundtrack: class {
      constructor(options) { soundtrackOptions = options; }
      unlock() { return new Promise(resolve => unlocks.push(resolve)); }
      start(time) { starts.push(time); }
      stop() {} pause() {} seek() {} setMuted() {}
    },
  };
  vm.runInNewContext(`${appSource}\nglobalThis.inspectPlayback = () => ({ ...state });`, context);
  return {
    get, document, starts, unlocks, images, submissions,
    get motion() { return motion; },
    get soundtrackOptions() { return soundtrackOptions; },
    pendingTimers: delay => timers.filter(timer => !timer.cleared && timer.delay === delay),
    windowEmit: (type, event = {}) => windowListeners.get(type)?.(event),
    arrow: code => document.emit('keydown', { key: code, code }),
    advance(seconds) {
      now += seconds * 1000;
      const callbacks = [...frames.values()];
      frames.clear();
      for (const callback of callbacks) callback(now);
    },
    seek: seconds => get('#seek').emit('input', { target: { value: String(seconds) } }),
    escape: () => document.emit('keydown', { key: 'Escape', code: 'Escape' }),
    replay: () => get('#replay-button').emit('click'),
    snapshot: context.inspectPlayback,
    start: () => get('#composer-form').requestSubmit(),
    home: () => get('#new-chat-button').emit('click'),
    input: value => { get('#prompt-input').value = value; get('#prompt-input').emit('input'); },
    key: properties => {
      const event = { key: 'Enter', code: 'Enter', shiftKey: false, isComposing: false, keyCode: 13, defaultPrevented: false, ...properties };
      get('#prompt-input').emit('keydown', event);
      return event;
    },
    openDialog: () => document.emit('keydown', { altKey: true, shiftKey: true, code: 'KeyI' }),
    closeDialog: () => get('#about-dialog').close(),
  };
}

test('returning home cancels a start still waiting for audio permission', async () => {
  const player = playerHarness();
  const pending = player.start();
  player.home();
  player.unlocks[0](true);
  await pending;
  assert.equal(player.snapshot().mode, 'home');
  assert.equal(player.snapshot().playing, false);
  assert.equal(player.get('#start-button').disabled, false);
  assert.equal(player.starts.length, 0);
});

test('opening and closing a dialog cannot revive an earlier pending start', async () => {
  const player = playerHarness();
  const pending = player.start();
  player.openDialog();
  player.closeDialog();
  player.unlocks[0](true);
  await pending;
  assert.equal(player.snapshot().mode, 'player');
  assert.equal(player.snapshot().playing, false);
  assert.equal(player.starts.length, 0);
});

test('returning to a previously hidden tab does not revive its pending start', async () => {
  const player = playerHarness();
  const pending = player.start();
  player.document.hidden = true;
  player.document.emit('visibilitychange');
  player.document.hidden = false;
  player.document.emit('visibilitychange');
  player.unlocks[0](true);
  await pending;
  assert.equal(player.snapshot().playing, false);
  assert.equal(player.starts.length, 0);
});

test('an older canceled request does not clear or activate a newer start', async () => {
  const player = playerHarness();
  const first = player.start();
  player.home();
  const second = player.start();
  player.unlocks[0](true);
  await first;
  assert.equal(player.snapshot().starting, true);
  assert.equal(player.get('#start-button').disabled, true);
  assert.equal(player.starts.length, 0);
  player.unlocks[1](true);
  await second;
  assert.equal(player.snapshot().mode, 'player');
  assert.equal(player.snapshot().playing, true);
  assert.equal(player.starts.length, 1);
});

test('returning home also cancels a start waiting for images after audio unlock', async () => {
  const player = playerHarness({ waitForImage: true });
  const pending = player.start();
  player.unlocks[0](true);
  await Promise.resolve();
  player.home();
  player.images[0].onload();
  await pending;
  assert.equal(player.snapshot().mode, 'home');
  assert.equal(player.snapshot().playing, false);
  assert.equal(player.starts.length, 0);
});

test('blank input does not create a message or start playback', async () => {
  const player = playerHarness();
  player.input('  \n\t ');
  assert.equal(player.get('#start-button').disabled, true);
  await player.start();
  assert.equal(player.snapshot().mode, 'home');
  assert.equal(player.unlocks.length, 0);
  assert.equal(player.starts.length, 0);
});

test('submission snapshots the literal prompt and later edits do not change its message', async () => {
  const player = playerHarness();
  const prompt = '<img src=x onerror="alert(1)"> 내 작업을 보여줘.';
  player.input(`  ${prompt}  `);
  const pending = player.start();
  assert.equal(player.snapshot().prompt, prompt);
  assert.equal(player.get('#user-message').textContent, prompt);
  assert.equal(player.get('#user-message').innerHTML, '');
  assert.equal(player.get('#prompt-input').value, '');
  player.input('아직 전송하지 않은 다음 문장');
  player.unlocks[0](true);
  await pending;
  assert.equal(player.snapshot().prompt, prompt);
  assert.equal(player.get('#user-message').textContent, prompt);
  assert.equal(player.get('#prompt-input').value, '아직 전송하지 않은 다음 문장');
});

test('Enter submits once, while Shift+Enter and Korean IME composition do not submit', async () => {
  const player = playerHarness();
  for (const properties of [{ shiftKey: true }, { isComposing: true }, { keyCode: 229 }]) {
    const event = player.key(properties);
    assert.equal(event.defaultPrevented, false);
    assert.equal(player.submissions.length, 0);
    assert.equal(player.unlocks.length, 0);
  }
  assert.equal(player.key({}).defaultPrevented, true);
  assert.equal(player.submissions.length, 1);
  assert.equal(player.unlocks.length, 1);
  player.unlocks[0](true);
  await player.submissions[0];
  assert.equal(player.starts.length, 1);
});

test('new chat resets the submitted message, composer, timeline and visible conversation', async () => {
  const player = playerHarness();
  player.input('이전 대화의 문장');
  const pending = player.start();
  player.unlocks[0](true);
  await pending;
  player.get('#seek').emit('input', { target: { value: '10' } });
  assert.equal(player.snapshot().time, 10);
  player.home();
  assert.equal(player.snapshot().mode, 'home');
  assert.equal(player.snapshot().prompt, defaultPrompt);
  assert.equal(player.snapshot().time, 0);
  assert.equal(player.snapshot().playing, false);
  assert.equal(player.get('#prompt-input').value, defaultPrompt);
  assert.equal(player.get('#user-message').textContent, defaultPrompt);
  assert.equal(player.get('#conversation').hidden, true);
  assert.equal(player.get('#chat-stop-button').hidden, true);
  assert.equal(player.get('#start-button').hidden, false);
  assert.equal(player.get('#start-button').disabled, false);
});

test('the composer stop button cancels a generation still waiting to start', async () => {
  const player = playerHarness();
  const pending = player.start();
  assert.equal(player.get('#chat-stop-button').hidden, false);
  player.get('#chat-stop-button').emit('click');
  player.unlocks[0](true);
  await pending;
  assert.equal(player.snapshot().starting, false);
  assert.equal(player.snapshot().playing, false);
  assert.equal(player.get('#chat-thinking').dataset.state, 'paused');
  assert.equal(player.get('#chat-stop-button').hidden, true);
  assert.equal(player.starts.length, 0);
});

test('submitting again during startup or playback does not replace the running response', async () => {
  const player = playerHarness();
  const first = player.start();
  player.input('두 번째 입력');
  await player.start();
  assert.equal(player.unlocks.length, 1);
  assert.equal(player.snapshot().prompt, defaultPrompt);
  player.unlocks[0](true);
  await first;
  await player.start();
  assert.equal(player.unlocks.length, 1);
  assert.equal(player.starts.length, 1);
  assert.equal(player.snapshot().prompt, defaultPrompt);
  assert.equal(player.get('#prompt-input').value, '두 번째 입력');
});

test('after stopping, a new prompt can start a fresh response', async () => {
  const player = playerHarness();
  const first = player.start();
  player.unlocks[0](true);
  await first;
  player.get('#chat-stop-button').emit('click');
  player.input('새로운 문장');
  const second = player.start();
  player.unlocks[1](true);
  await second;
  assert.equal(player.snapshot().prompt, '새로운 문장');
  assert.equal(player.snapshot().time, 0);
  assert.equal(player.snapshot().playing, true);
  assert.equal(player.starts.length, 2);
});

// A browser tap/click on the player: pointer events, then the one click the
// browser dispatches after them (also after a drag or a long press).
function gesture(player, { dx = 0, dy = 0, hold = 0.05, cancel = false, target, pointerType = 'touch' } = {}) {
  const surface = player.get('#player');
  const base = { pointerId: 7, isPrimary: true, button: 0, pointerType, ...(target ? { target } : {}) };
  surface.emit('pointerdown', { ...base, clientX: 100, clientY: 300 });
  if (dx || dy) surface.emit('pointermove', { ...base, clientX: 100 + dx, clientY: 300 + dy });
  player.advance(hold);
  if (cancel) { surface.emit('pointercancel', { ...base }); return surface.emit('click', { detail: 1, ...(target ? { target } : {}) }); }
  surface.emit('pointerup', { ...base, clientX: 100 + dx, clientY: 300 + dy });
  return surface.emit('click', { detail: 1, ...(target ? { target } : {}) });
}

async function beginPlayback(player) {
  const pending = player.start();
  player.unlocks.at(-1)(true);
  await pending;
}

// Let promise continuations from the VM's realm complete before checking the
// browser-visible result of an animation callback.
const settleBrowserTasks = () => new Promise(resolve => setImmediate(resolve));

test('the first three seconds stay in chat, then the presentation expands once', async () => {
  const player = playerHarness();
  await beginPlayback(player);
  assert.equal(player.motion.expansions, 0);
  assert.equal(player.get('#chat-thinking').dataset.state, 'thinking');
  player.advance(2.9);
  assert.equal(player.snapshot().scene.type, 'wait');
  assert.equal(player.motion.active, false);
  player.advance(0.1);
  assert.equal(player.snapshot().scene.type, 'reveal');
  assert.equal(player.motion.expansions, 1);
  player.advance(0.5);
  assert.equal(player.motion.expansions, 1);
  player.advance(0.5);
  assert.equal(player.snapshot().scene.type, 'process');
  assert.equal(player.motion.expansions, 1);
});

test('completion keeps the last result visible until the return animation settles', async () => {
  const player = playerHarness({ deferCollapse: true });
  await beginPlayback(player);
  const last = timeline.scenes.at(-1);
  player.seek(last.start);
  player.advance(timeline.DURATION - last.start);
  assert.equal(player.snapshot().finishing, true);
  assert.equal(player.snapshot().playing, false);
  assert.equal(player.snapshot().mode, 'player');
  assert.equal(player.snapshot().scene.id, last.id);
  assert.equal(player.get('#player').hidden, false);
  assert.equal(player.get('#credits').hidden, true);
  assert.equal(player.motion.collapses.length, 1);
  player.motion.collapses[0]();
  await settleBrowserTasks();
  assert.equal(player.snapshot().finishing, false);
  assert.equal(player.snapshot().mode, 'credits');
  assert.equal(player.get('#player').hidden, true);
  assert.equal(player.get('#credits').hidden, false);
  assert.equal(player.get('#conversation').hidden, false);
  assert.equal(player.get('#chat-thinking').dataset.state, 'complete');
});

test('a completed return animation cannot restore credits after a new chat', async () => {
  const player = playerHarness({ deferCollapse: true });
  await beginPlayback(player);
  player.seek(timeline.scenes.at(-1).start);
  player.seek(timeline.DURATION);
  assert.equal(player.snapshot().finishing, true);
  player.home();
  assert.equal(player.motion.active, false);
  player.motion.collapses[0]();
  await settleBrowserTasks();
  assert.equal(player.snapshot().mode, 'home');
  assert.equal(player.snapshot().finishing, false);
  assert.equal(player.snapshot().playing, false);
  assert.equal(player.get('#credits').hidden, true);
});

test('replay supersedes an old completion even when its animation resolves later', async () => {
  const player = playerHarness({ deferCollapse: true });
  await beginPlayback(player);
  player.seek(timeline.scenes.at(-1).start);
  player.seek(timeline.DURATION);
  const replay = player.replay();
  assert.equal(player.snapshot().finishing, false);
  assert.equal(player.motion.active, false);
  player.motion.collapses[0]();
  await settleBrowserTasks();
  assert.equal(player.snapshot().mode, 'player');
  assert.equal(player.snapshot().starting, true);
  player.unlocks.at(-1)(true);
  await replay;
  assert.equal(player.snapshot().time, 0);
  assert.equal(player.snapshot().playing, true);
  assert.equal(player.get('#credits').hidden, true);
  player.advance(3);
  assert.equal(player.motion.active, true);
});

test('Escape returns to an inline paused response, and resume respects that dismissal', async () => {
  const player = playerHarness({ deferCollapse: true });
  await beginPlayback(player);
  player.advance(4.5);
  assert.equal(player.motion.active, true);
  player.escape();
  assert.equal(player.snapshot().playing, false);
  assert.equal(player.snapshot().presentationDismissed, true);
  assert.equal(player.snapshot().mode, 'player');
  player.motion.collapses[0]();
  await settleBrowserTasks();
  assert.equal(player.motion.active, false);
  assert.equal(player.get('#chat-thinking').dataset.state, 'paused');
  const resume = player.get('#play-button').emit('click');
  player.unlocks.at(-1)(true);
  await resume;
  player.advance(1);
  assert.equal(player.snapshot().playing, true);
  assert.equal(player.motion.active, false);
  assert.equal(player.motion.expansions, 1);
  const replay = player.replay();
  player.unlocks.at(-1)(true);
  await replay;
  assert.equal(player.snapshot().presentationDismissed, false);
  player.advance(3);
  assert.equal(player.motion.expansions, 2);
});

test('Escape does not interrupt the final return or leave completion stuck', async () => {
  const player = playerHarness({ deferCollapse: true });
  await beginPlayback(player);
  player.seek(timeline.scenes.at(-1).start);
  player.seek(timeline.DURATION);
  player.escape();
  assert.equal(player.motion.collapses.length, 1);
  player.motion.collapses[0]();
  await settleBrowserTasks();
  assert.equal(player.snapshot().mode, 'credits');
  assert.equal(player.snapshot().finishing, false);
});

// 2026-12 playback fixes: touch/pointer pause, notice timing, interrupted
// final return, seeking while a start is pending and the audio clock.

test('tapping the expanded artwork pauses and resumes it, like Space', async () => {
  const player = playerHarness();
  await beginPlayback(player);
  player.advance(4.5);
  assert.equal(player.motion.active, true);
  gesture(player);
  assert.equal(player.snapshot().playing, false);
  assert.equal(player.motion.active, true, 'a pause keeps the artwork full screen');
  assert.equal(player.get('#chat-thinking').dataset.state, 'paused');
  const pausedAt = player.snapshot().time;
  player.advance(2);
  assert.equal(player.snapshot().time, pausedAt);
  const resume = gesture(player, { hold: 0 });
  player.unlocks.at(-1)(true);
  await resume;
  assert.equal(player.snapshot().playing, true);
  assert.equal(player.starts.at(-1), pausedAt);
  assert.equal(player.motion.active, true);
});

test('a tap on a player control, inline or during the final return does not toggle playback', async () => {
  const player = playerHarness({ deferCollapse: true });
  await beginPlayback(player);
  player.advance(1);
  assert.equal(player.motion.active, false);
  gesture(player);
  assert.equal(player.snapshot().playing, true, 'the inline reply keeps its own stop button');
  player.advance(3.5);
  const control = player.get('#play-button');
  gesture(player, { target: { closest: selector => (selector.includes('button') ? control : null) } });
  assert.equal(player.snapshot().playing, true, 'a control handles its own click');
  player.seek(timeline.scenes.at(-1).start);
  player.seek(timeline.DURATION);
  assert.equal(player.snapshot().finishing, true);
  gesture(player);
  assert.equal(player.snapshot().finishing, true);
  assert.equal(player.unlocks.length, 1);
});

test('the paused full-screen artwork offers a pointer return to the conversation, like Escape', async () => {
  const player = playerHarness({ deferCollapse: true });
  await beginPlayback(player);
  player.advance(4.5);
  gesture(player);
  assert.equal(player.snapshot().playing, false);
  player.get('#exit-presentation-button').emit('click');
  assert.equal(player.snapshot().playing, false);
  assert.equal(player.snapshot().presentationDismissed, true);
  assert.equal(player.motion.collapses.length, 1);
  player.motion.collapses[0]();
  await settleBrowserTasks();
  assert.equal(player.motion.active, false);
  assert.equal(player.snapshot().mode, 'player');
  assert.equal(player.get('#chat-thinking').dataset.state, 'paused');
  const resume = player.get('#play-button').emit('click');
  player.unlocks.at(-1)(true);
  await resume;
  player.advance(1);
  assert.equal(player.snapshot().playing, true);
  assert.equal(player.motion.active, false, 'resuming after the return stays in the reply');
});

test('a notice raised while the tab is hidden starts its 4-second timer only when the tab is visible', async () => {
  const player = playerHarness();
  await beginPlayback(player);
  player.advance(4.5);
  player.document.hidden = true;
  player.document.emit('visibilitychange');
  assert.equal(player.get('#notice').hidden, false);
  assert.match(player.get('#notice').textContent, /잠시 멈췄습니다/);
  assert.equal(player.pendingTimers(4000).length, 0);
  player.document.hidden = false;
  player.document.emit('visibilitychange');
  const timers = player.pendingTimers(4000);
  assert.equal(timers.length, 1);
  timers[0].callback();
  assert.equal(player.get('#notice').hidden, true);
});

test('leaving the page during the final return still settles on the completed reply', async () => {
  const player = playerHarness({ deferCollapse: true });
  await beginPlayback(player);
  player.seek(timeline.scenes.at(-1).start);
  player.seek(timeline.DURATION);
  assert.equal(player.snapshot().finishing, true);
  player.document.hidden = true;
  player.document.emit('visibilitychange');
  player.windowEmit('pagehide');
  // PresentationMotion.reset() resolves the pending return with false.
  player.motion.collapses[0](false);
  await settleBrowserTasks();
  player.document.hidden = false;
  player.document.emit('visibilitychange');
  assert.equal(player.snapshot().finishing, false);
  assert.equal(player.snapshot().mode, 'credits');
  assert.equal(player.get('#credits').hidden, false);
  assert.equal(player.get('#chat-thinking').dataset.state, 'complete');
  assert.equal(player.get('#app').dataset.returning, 'false');
  player.openDialog();
  assert.equal(player.get('#about-dialog').open, true, 'dialogs are no longer blocked');
});

test('arrow seeking while the first start waits for audio moves the start position', async () => {
  const player = playerHarness();
  const pending = player.start();
  player.arrow('ArrowRight');
  player.arrow('ArrowRight');
  assert.equal(player.snapshot().time, 10);
  player.unlocks[0](true);
  await pending;
  assert.equal(player.starts[0], 10);
  assert.equal(player.snapshot().time, 10);
  assert.equal(player.snapshot().playing, true);
});

test('arrow seeking while the first start waits for images moves the start position', async () => {
  const player = playerHarness({ waitForImage: true });
  const pending = player.start();
  player.unlocks[0](true);
  await settleBrowserTasks();
  assert.equal(player.snapshot().starting, true, 'audio is ready; images are not');
  player.arrow('ArrowRight');
  player.images[0].onload();
  await pending;
  assert.equal(player.starts[0], 5);
  assert.equal(player.snapshot().time, 5);
});

test('arrow seeking while a resume waits for audio moves the resume position', async () => {
  const player = playerHarness();
  await beginPlayback(player);
  player.advance(8);
  player.get('#chat-stop-button').emit('click');
  assert.equal(player.snapshot().time, 8);
  const resume = player.get('#play-button').emit('click');
  player.arrow('ArrowLeft');
  player.unlocks.at(-1)(true);
  await resume;
  assert.equal(player.starts.at(-1), 3);
  assert.equal(player.snapshot().time, 3);
  player.advance(1);
  assert.equal(player.snapshot().time, 4);
});

test('the soundtrack can read the visual clock while playing, and nothing while paused', async () => {
  const player = playerHarness();
  await beginPlayback(player);
  player.advance(2);
  assert.equal(typeof player.soundtrackOptions?.clock, 'function');
  assert.ok(Math.abs(player.soundtrackOptions.clock() - 2) < 1e-9);
  player.seek(20);
  assert.ok(Math.abs(player.soundtrackOptions.clock() - 20) < 1e-9);
  player.get('#chat-stop-button').emit('click');
  assert.equal(player.soundtrackOptions.clock(), null);
});

// Codex review of the 2026-12-05 fixes.

test('only a short tap or click toggles: drags, long presses, canceled and pointerless clicks do not', async () => {
  const player = playerHarness();
  await beginPlayback(player);
  player.advance(4.5);
  assert.equal(player.motion.active, true);
  gesture(player, { dx: 130, dy: 30, pointerType: 'mouse' });
  assert.equal(player.snapshot().playing, true, 'a mouse drag is not a click');
  gesture(player, { hold: 0.85 });
  assert.equal(player.snapshot().playing, true, 'a long press is not a tap');
  gesture(player, { cancel: true });
  assert.equal(player.snapshot().playing, true, 'a canceled gesture is not a tap');
  player.get('#player').emit('click', { detail: 0 });
  assert.equal(player.snapshot().playing, true, 'a click with no pointer gesture uses the pause button instead');
  gesture(player, { dx: 4, dy: 3 });
  assert.equal(player.snapshot().playing, false, 'a short tap with a little finger movement pauses');
  assert.equal(player.unlocks.length, 1);
  player.get('#player').emit('click', { detail: 1 });
  assert.equal(player.unlocks.length, 1, 'one tap toggles once; a second click without a new gesture does nothing');
});

test('arrow seeking while replay-from-start waits moves from the new start, not the previous time', async () => {
  const player = playerHarness();
  await beginPlayback(player);
  player.seek(30);
  player.get('#chat-stop-button').emit('click');
  assert.equal(player.snapshot().time, 30);
  const replay = player.get('#restart-button').emit('click');
  player.arrow('ArrowRight');
  player.unlocks.at(-1)(true);
  await replay;
  assert.equal(player.starts.at(-1), 5);
  assert.equal(player.snapshot().time, 5);
});

test('arrow seeking while a chosen scene waits moves from that scene, not the previous time', async () => {
  const player = playerHarness();
  await beginPlayback(player);
  player.seek(30);
  player.get('#chapter-list').emit('click', { target: { closest: () => ({ dataset: { time: '4' } }) } });
  assert.equal(player.snapshot().starting, true);
  player.arrow('ArrowRight');
  player.unlocks.at(-1)(true);
  await settleBrowserTasks();
  assert.equal(player.starts.at(-1), 9);
  assert.equal(player.snapshot().time, 9);
});

test('the tab-switch notice disappears when playback actually resumes; other notices stay', async () => {
  const player = playerHarness();
  await beginPlayback(player);
  player.advance(4.5);
  player.document.hidden = true;
  player.document.emit('visibilitychange');
  player.document.hidden = false;
  player.document.emit('visibilitychange');
  assert.equal(player.get('#notice').hidden, false);
  assert.equal(player.pendingTimers(4000).length, 1);
  const resume = player.get('#play-button').emit('click');
  assert.equal(player.get('#notice').hidden, false, 'still paused while audio is prepared');
  player.unlocks.at(-1)(true);
  await resume;
  assert.equal(player.snapshot().playing, true);
  assert.equal(player.get('#notice').hidden, true);
  assert.equal(player.pendingTimers(4000).length, 0);
  // An audio notice raised by the start itself stays for its 4 seconds.
  player.get('#chat-stop-button').emit('click');
  const silent = player.get('#play-button').emit('click');
  player.unlocks.at(-1)(false);
  await silent;
  assert.equal(player.snapshot().playing, true);
  assert.equal(player.get('#notice').hidden, false);
  assert.match(player.get('#notice').textContent, /오디오/);
});
