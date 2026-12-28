import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { buildCinemaPlayerHtml } from '../src/services/playerHtml.ts';

function setup() {
  const events = [];
  const elements = new Map();
  let nextTimerId = 1;
  const activeTimers = new Map();

  function element(id, tagName = 'DIV') {
    const handlers = {};
    const classes = new Set();
    let hovered = false;
    let keyboardFocused = false;
    let blurCount = 0;
    return {
      id,
      tagName,
      handlers,
      style: { setProperty(name, value) { this[name] = value; } },
      hidden: false,
      value: 0,
      paused: true,
      volume: 0.9,
      playbackRate: 1.0,
      currentTime: 0,
      duration: 120,
      muted: false,
      get blurCount() { return blurCount; },
      setHovered(v) { hovered = v; },
      setKeyboardFocused(v) { keyboardFocused = v; },
      blur() { blurCount++; },
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c),
        toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
      },
      addEventListener(type, fn) { (handlers[type] ??= []).push(fn); },
      fire(type, event = {}) { for (const fn of handlers[type] ?? []) fn(event); },
      matches: (sel) => (sel === ':hover' ? hovered : false),
      querySelector: (sel) => (sel === ':focus-visible' && keyboardFocused ? {} : null),
      contains: () => false,
      play() { this.paused = false; this.fire('play'); return Promise.resolve(); },
      pause() { this.paused = true; this.fire('pause'); },
    };
  }

  elements.set('v', element('v', 'VIDEO'));
  elements.set('idle', element('idle', 'DIV'));
  elements.set('idle-label', element('idle-label', 'SPAN'));
  elements.set('unmute-pill', element('unmute-pill', 'BUTTON'));
  elements.set('hud', element('hud', 'DIV'));
  elements.set('seek', element('seek', 'INPUT'));
  elements.set('toggle', element('toggle', 'BUTTON'));
  elements.set('clock', element('clock', 'SPAN'));
  elements.set('audio', element('audio', 'INPUT'));
  elements.set('exit', element('exit', 'BUTTON'));

  const winHandlers = {};
  const windowObj = {
    nsh: { postMessage: (message) => events.push(JSON.parse(message)) },
    addEventListener(type, fn) { (winHandlers[type] ??= []).push(fn); },
    fire(type, event = {}) { for (const fn of winHandlers[type] ?? []) fn(event); },
  };
  const doc = element('document', '#document');
  doc.body = element('body', 'BODY');
  doc.getElementById = (id) => elements.get(id);
  const origDocFire = doc.fire.bind(doc);
  doc.fire = (type, event = {}) => {
    // Emulate capture-phase dispatch on window before document listeners.
    windowObj.fire(type, event);
    origDocFire(type, event);
  };

  const setTimeoutMock = (fn, ms) => {
    const id = nextTimerId++;
    activeTimers.set(id, { fn, ms });
    return id;
  };
  const clearTimeoutMock = (id) => {
    activeTimers.delete(id);
  };
  const flushTimers = () => {
    const pending = [...activeTimers.entries()];
    activeTimers.clear();
    for (const [, t] of pending) t.fn();
  };

  const context = vm.createContext({
    window: windowObj,
    document: doc,
    setTimeout: setTimeoutMock,
    clearTimeout: clearTimeoutMock,
    console,
  });
  const scripts = [...buildCinemaPlayerHtml().matchAll(/<script>([\s\S]*?)<\/script>/g)];
  vm.runInContext(scripts[0][1], context);
  return {
    api: windowObj.__libretv,
    win: windowObj,
    doc,
    elements,
    events,
    video: elements.get('v'),
    flushTimers,
    pendingTimerCount: () => activeTimers.size,
  };
}

test('loading indicator covers connect, buffer, recovery, source changes and fatal errors', () => {
  const { api, elements, video } = setup();
  const idle = elements.get('idle');
  const label = elements.get('idle-label');
  api.load('https://media.test/channel.mp4', 0, true);
  assert.equal(idle.classList.contains('hidden'), false);
  assert.match(label.textContent, /直播/);
  video.fire('canplay');
  assert.equal(idle.classList.contains('hidden'), true);
  video.paused = false;
  video.fire('waiting');
  assert.equal(idle.classList.contains('hidden'), false);
  assert.match(label.textContent, /缓冲/);
  video.fire('playing');
  assert.equal(idle.classList.contains('hidden'), true);
  video.fire('error');
  assert.equal(idle.classList.contains('is-error'), true);
  assert.match(label.textContent, /失败/);
  api.load('https://media.test/next.mp4', 0, false);
  assert.equal(idle.classList.contains('is-error'), false);
  assert.equal(idle.classList.contains('hidden'), false);
});

test('fullscreen, exit and capture-phase shortcuts reach the native window bridge even when video has focus', () => {
  const { doc, video, events, elements, api } = setup();
  let prevented = 0;
  doc.fire('keydown', { key: 'F11', target: video, preventDefault: () => prevented++ });
  doc.fire('keydown', { key: 'Escape', target: video, preventDefault: () => prevented++ });
  video.fire('dblclick');
  elements.get('exit').onclick();
  assert.deepEqual(events.map((e) => e.type), ['fullscreen', 'exitFullscreen', 'fullscreen', 'exitFullscreen']);
  assert.equal(prevented, 2);

  // Space toggles playback when focused on <video>
  doc.fire('keydown', { code: 'Space', target: video, preventDefault: () => prevented++ });
  assert.equal(video.paused, false);
  doc.fire('keydown', { code: 'Space', target: video, preventDefault: () => prevented++ });
  assert.equal(video.paused, true);

  // ArrowRight seeks +10s and m toggles mute
  doc.fire('keydown', { key: 'ArrowRight', target: video, preventDefault: () => prevented++ });
  assert.equal(video.currentTime, 10);
  doc.fire('keydown', { key: 'm', target: video, preventDefault: () => prevented++ });
  assert.equal(video.muted, true);

  api.setFullscreen(true);
  assert.equal(doc.body.classList.contains('fullscreen'), true);
  api.setFullscreen(false);
  assert.equal(doc.body.classList.contains('fullscreen'), false);
});

test('fullscreen controls preserve playback position, format hh:mm:ss and synchronize native audio', () => {
  const { api, elements, video, events } = setup();
  video.duration = 5432; // 01:30:32
  api.load('https://example.test/video.mp4', 35, false);
  video.onloadedmetadata();
  video.fire('loadedmetadata');
  assert.equal(video.currentTime, 35);
  assert.equal(elements.get('clock').textContent, '00:35 / 01:30:32');

  api.setFullscreen(true);
  assert.equal(video.currentTime, 35);
  elements.get('toggle').onclick();
  assert.equal(video.paused, true);
  assert.equal(elements.get('toggle').blurCount, 1);

  elements.get('seek').value = 60;
  elements.get('seek').oninput();
  assert.equal(video.currentTime, 60);

  elements.get('audio').oninput({ target: { value: '0.4' } });
  video.fire('volumechange');
  assert.deepEqual(events.at(-1), { type: 'audio', muted: false, volume: 0.4 });

  // Setting slider to 0 synchronizes muted=true
  elements.get('audio').oninput({ target: { value: '0' } });
  video.fire('volumechange');
  assert.deepEqual(events.at(-1), { type: 'audio', muted: true, volume: 0 });

  api.setFullscreen(false);
  assert.equal(video.currentTime, 60);
});

test('fullscreen HUD auto-hides after pointer click and mouseleave, but stays visible on hover or keyboard focus', () => {
  const { api, doc, elements, video, flushTimers, pendingTimerCount } = setup();
  const hud = elements.get('hud');
  api.load('https://example.test/video.mp4', 0, false);
  video.onloadedmetadata();
  api.setFullscreen(true);
  assert.equal(video.paused, false);
  assert.equal(pendingTimerCount(), 1);

  // Clicking toggle blurs pointer focus so auto-hide is not permanently blocked
  elements.get('toggle').onclick(); // pauses
  assert.equal(doc.body.classList.contains('hide-hud'), false);
  elements.get('toggle').onclick(); // resumes
  assert.equal(video.paused, false);
  assert.equal(pendingTimerCount(), 1);
  flushTimers();
  assert.equal(doc.body.classList.contains('hide-hud'), true);

  // Hovering HUD keeps it visible until mouseleave
  hud.setHovered(true);
  hud.fire('mouseenter');
  assert.equal(doc.body.classList.contains('hide-hud'), false);
  assert.equal(pendingTimerCount(), 0);
  hud.setHovered(false);
  hud.fire('mouseleave');
  assert.equal(pendingTimerCount(), 1);
  flushTimers();
  assert.equal(doc.body.classList.contains('hide-hud'), true);

  // Keyboard :focus-visible inside HUD prevents auto-hide
  hud.setKeyboardFocused(true);
  doc.fire('focusin');
  assert.equal(doc.body.classList.contains('hide-hud'), false);
  assert.equal(pendingTimerCount(), 0);
});

test('switching episodes preserves playback rate, volume and mute preferences across browser reset', () => {
  const { api, video } = setup();
  api.setRate(1.5);
  api.setVolume(0.65);
  api.setMuted(true);

  // Simulate switching to episode 2 where browser resets video.playbackRate back to 1.0
  api.load('https://example.test/ep2.mp4', 0, false);
  video.playbackRate = 1.0;
  video.onloadedmetadata();
  video.fire('loadedmetadata');

  assert.equal(video.playbackRate, 1.5);
  assert.equal(video.volume, 0.65);
  assert.equal(video.muted, true);
});

test('live fullscreen hides seeking and reports live status', () => {
  const { api, elements } = setup();
  api.load('https://example.test/live.mp4', 0, true);
  api.setFullscreen(true);
  assert.equal(elements.get('seek').hidden, true);
  assert.equal(elements.get('clock').textContent, '直播');
});

test('glass HUD tracks playback position, volume and mute', () => {
  const { elements, video } = setup();
  video.currentTime = 30;
  video.fire('timeupdate');
  assert.equal(elements.get('seek').style['--fill'], '25%');
  video.volume = 0.4;
  video.fire('volumechange');
  assert.equal(elements.get('audio').style['--fill'], '40%');
  video.muted = true;
  video.fire('volumechange');
  assert.equal(elements.get('audio').style['--fill'], '0%');
});
