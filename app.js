'use strict';

/* ================= Storage ================= */
const APP_VERSION = '6';
const STORE_KEY = 'tabata.workouts.v1';
const SOUND_KEY = 'tabata.sound.v1';

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

const DEFAULTS = () => [
  {
    id: uid(), name: 'Classic Tabata',
    prep: 10, warmup: 0,
    intervals: [{ name: 'Work', work: 20, rest: 10 }],
    rounds: 8, cycles: 1, cycleRest: 60, skipLast: false, cooldown: 0,
  },
  {
    id: uid(), name: 'Team circuit',
    prep: 10, warmup: 300,
    intervals: [
      { name: 'Squat jumps', work: 40, rest: 20 },
      { name: 'Push-ups', work: 40, rest: 20 },
      { name: 'Plank', work: 40, rest: 20 },
    ],
    rounds: 3, cycles: 2, cycleRest: 90, skipLast: true, cooldown: 300,
  },
];

function loadWorkouts() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) { const w = JSON.parse(raw); if (Array.isArray(w)) return w; }
  } catch (e) { /* ignore */ }
  const w = DEFAULTS();
  saveWorkouts(w);
  return w;
}
function saveWorkouts(w) { localStorage.setItem(STORE_KEY, JSON.stringify(w)); }

let workouts = loadWorkouts();
let soundOn = localStorage.getItem(SOUND_KEY) !== 'off';

/* ================= Helpers ================= */
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
function fmt(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
function parseTime(str) {
  str = String(str).trim();
  if (!str) return 0;
  if (str.includes(':')) {
    const parts = str.split(':').map((p) => parseInt(p, 10) || 0);
    return parts.reduce((acc, p) => acc * 60 + p, 0);
  }
  return parseInt(str, 10) || 0;
}
const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(v)));

/* ================= Phase builder ================= */
const PHASE_COLORS = { prep: '--prep', warmup: '--warm', work: '--work', rest: '--rest', cyclerest: '--cyclerest', cooldown: '--warm', done: '--prep' };

function buildPhases(w) {
  const ph = [];
  const ints = w.intervals.filter((i) => i.work > 0 || i.rest > 0);
  if (w.prep > 0) ph.push({ type: 'prep', label: 'Get ready', dur: w.prep });
  if (w.warmup > 0) ph.push({ type: 'warmup', label: 'Warm-up', dur: w.warmup });
  for (let c = 1; c <= w.cycles; c++) {
    for (let r = 1; r <= w.rounds; r++) {
      ints.forEach((iv, i) => {
        const lastInCycle = r === w.rounds && i === ints.length - 1;
        const meta = { round: r, cycle: c, ex: i + 1 };
        if (iv.work > 0) ph.push({ type: 'work', label: iv.name || 'Work', dur: iv.work, ...meta });
        if (iv.rest > 0 && !(w.skipLast && lastInCycle)) ph.push({ type: 'rest', label: 'Rest', dur: iv.rest, ...meta });
      });
    }
    if (c < w.cycles && w.cycleRest > 0) ph.push({ type: 'cyclerest', label: 'Cycle rest', dur: w.cycleRest, cycle: c });
  }
  if (w.cooldown > 0) ph.push({ type: 'cooldown', label: 'Cool-down', dur: w.cooldown });
  return ph;
}
const totalOf = (w) => buildPhases(w).reduce((a, p) => a + p.dur, 0);

/* ================= Views ================= */
function show(id) {
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('hidden', v.id !== id));
  window.scrollTo(0, 0);
}

/* ---------- List ---------- */
function summary(w) {
  const ints = w.intervals.map((i) => `${i.work}s/${i.rest}s`).join(' + ');
  const parts = [];
  if (w.warmup) parts.push(`Warm-up ${fmt(w.warmup)}`);
  parts.push(`${w.rounds} × (${ints})`);
  if (w.cycles > 1) parts.push(`× ${w.cycles} cycles`);
  if (w.cooldown) parts.push(`Cool-down ${fmt(w.cooldown)}`);
  return parts.join(' · ');
}

function renderList() {
  const ul = $('#workout-list');
  ul.replaceChildren();
  if (!workouts.length) ul.append(el('li', 'card muted', 'No workouts yet. Tap + New.'));
  workouts.forEach((w) => {
    const li = el('li', 'card');
    li.append(el('h3', null, w.name));
    li.append(el('div', 'sum', `${summary(w)}\nTotal ${fmt(totalOf(w))}`));
    li.querySelector('.sum').style.whiteSpace = 'pre-line';
    const a = el('div', 'actions');
    const mk = (txt, cls, fn) => { const b = el('button', 'btn ' + cls, txt); b.addEventListener('click', fn); a.append(b); };
    mk('▶ Start', '', () => openTimer(w.id));
    mk('Edit', 'ghost small', () => openEditor(w.id));
    mk('Copy', 'ghost small', () => {
      const copy = JSON.parse(JSON.stringify(w)); copy.id = uid(); copy.name = w.name + ' (copy)';
      workouts.splice(workouts.indexOf(w) + 1, 0, copy); saveWorkouts(workouts); renderList();
    });
    mk('Delete', 'ghost small danger', () => {
      if (confirm(`Delete "${w.name}"?`)) { workouts = workouts.filter((x) => x !== w); saveWorkouts(workouts); renderList(); }
    });
    li.append(a);
    ul.append(li);
  });
}

/* ---------- Editor ---------- */
let draft = null;

/* Press-and-hold repeat for +/- buttons (no double-tap zoom, speeds up while held). */
function holdRepeat(btn, fn) {
  let t = null, n = 0;
  const stop = () => { clearTimeout(t); t = null; };
  const go = () => { fn(); n++; t = setTimeout(go, n < 5 ? 250 : 80); };
  btn.addEventListener('pointerdown', (e) => { e.preventDefault(); n = 0; stop(); go(); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, stop));
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
}

function timeStepper(get, set, step = 5, title = 'Time') {
  const wrap = el('div', 'stepper');
  const minus = el('button', null, '−'); minus.type = 'button';
  const plus = el('button', null, '+'); plus.type = 'button';
  const val = el('button', 'tval', fmt(get())); val.type = 'button';
  const apply = (v) => { set(clampInt(v, 0, 5999)); val.textContent = fmt(get()); updateTotal(); };
  holdRepeat(minus, () => apply(get() - step));
  holdRepeat(plus, () => apply(get() + step));
  val.addEventListener('click', () => openWheel(get(), title, apply));
  wrap.append(minus, val, plus);
  return wrap;
}

/* ---------- Wheel picker ---------- */
const ITEM_H = 44;
function fillWheel(box, max, min = 0, pad = 2) {
  box.replaceChildren();
  box.append(el('div', 'pad'), el('div', 'pad'));
  for (let i = min; i <= max; i++) box.append(el('div', null, String(i).padStart(pad, '0')));
  box.append(el('div', 'pad'), el('div', 'pad'));
}
const wheelValue = (box, max) => clampInt(box.scrollTop / ITEM_H, 0, max);
let wheelCb = null, wheelMode = 'time';
function prepWheel(title, cb, mode) {
  if (document.activeElement) document.activeElement.blur();
  if (!$('#wheel-min').children.length) { fillWheel($('#wheel-min'), 99); fillWheel($('#wheel-sec'), 59); fillWheel($('#wheel-count'), 99, 1, 1); }
  $('#wheel-title').textContent = title;
  wheelCb = cb; wheelMode = mode;
  $('.wheels').className = 'wheels ' + mode;
  $('#wheel-sheet').classList.remove('hidden');
}
function openWheel(sec, title, cb) {
  prepWheel(title, cb, 'time');
  $('#wheel-min').scrollTop = Math.floor(sec / 60) * ITEM_H;
  $('#wheel-sec').scrollTop = (sec % 60) * ITEM_H;
}
function openCountWheel(n, title, cb) {
  prepWheel(title, cb, 'count');
  $('#wheel-count').scrollTop = (n - 1) * ITEM_H;
}
function closeWheel(save) {
  if (save && wheelCb) {
    if (wheelMode === 'count') wheelCb(wheelValue($('#wheel-count'), 98) + 1);
    else wheelCb(wheelValue($('#wheel-min'), 99) * 60 + wheelValue($('#wheel-sec'), 59));
  }
  wheelCb = null;
  $('#wheel-sheet').classList.add('hidden');
}
$('#wheel-done').addEventListener('click', () => closeWheel(true));
$('#wheel-cancel').addEventListener('click', () => closeWheel(false));
document.querySelector('#wheel-sheet .sheet-backdrop').addEventListener('click', () => closeWheel(false));
// Tap a number in a wheel to jump to it.
['#wheel-min', '#wheel-sec', '#wheel-count'].forEach((id) => $(id).addEventListener('click', (e) => {
  const items = [...e.currentTarget.children];
  const i = items.indexOf(e.target) - 2;
  if (i >= 0 && !e.target.classList.contains('pad')) e.currentTarget.scrollTo({ top: i * ITEM_H, behavior: 'smooth' });
}));

function countStepper(get, set, title = 'Repeat') {
  const wrap = el('div', 'stepper');
  const minus = el('button', null, '−'); minus.type = 'button';
  const plus = el('button', null, '+'); plus.type = 'button';
  const val = el('button', 'tval cval', String(get())); val.type = 'button';
  const apply = (v) => { set(clampInt(v, 1, 99)); val.textContent = get(); updateTotal(); };
  holdRepeat(minus, () => apply(get() - 1));
  holdRepeat(plus, () => apply(get() + 1));
  val.addEventListener('click', () => openCountWheel(get(), title, apply));
  wrap.append(minus, val, plus);
  return wrap;
}

function updateTotal() { if (draft) $('#edit-total').textContent = fmt(totalOf(draft)); }

function renderIntervals() {
  const box = $('#intervals');
  box.replaceChildren();
  draft.intervals.forEach((iv, i) => {
    const card = el('div', 'interval');
    const head = el('div', 'ihead');
    const name = el('input'); name.type = 'text'; name.value = iv.name; name.placeholder = `Exercise ${i + 1}`; name.maxLength = 30;
    name.addEventListener('input', () => { iv.name = name.value; });
    head.append(name);
    const btn = (txt, title, fn, disabled) => { const b = el('button', null, txt); b.type = 'button'; b.title = title; b.disabled = disabled; if (disabled) b.style.opacity = .3; b.addEventListener('click', fn); head.append(b); };
    btn('↑', 'Move up', () => { [draft.intervals[i - 1], draft.intervals[i]] = [draft.intervals[i], draft.intervals[i - 1]]; renderIntervals(); }, i === 0);
    btn('↓', 'Move down', () => { [draft.intervals[i + 1], draft.intervals[i]] = [draft.intervals[i], draft.intervals[i + 1]]; renderIntervals(); }, i === draft.intervals.length - 1);
    btn('✕', 'Remove', () => { draft.intervals.splice(i, 1); renderIntervals(); }, draft.intervals.length === 1);
    card.append(head);
    const r1 = el('div', 'irow'); r1.append(el('span', null, 'Work'), timeStepper(() => iv.work, (v) => { iv.work = v; }, 5, 'Work time'));
    const r2 = el('div', 'irow'); r2.append(el('span', null, 'Rest'), timeStepper(() => iv.rest, (v) => { iv.rest = v; }, 5, 'Rest time'));
    card.append(r1, r2);
    box.append(card);
  });
  updateTotal();
}

function openEditor(id) {
  const src = id ? workouts.find((w) => w.id === id) : null;
  draft = src ? JSON.parse(JSON.stringify(src)) : {
    id: uid(), name: 'New workout', prep: 10, warmup: 0,
    intervals: [{ name: 'Work', work: 20, rest: 10 }],
    rounds: 8, cycles: 1, cycleRest: 60, skipLast: false, cooldown: 0,
  };
  $('#f-name').value = draft.name;
  $('#f-skiplast').checked = !!draft.skipLast;
  document.querySelectorAll('#edit-form .time').forEach((d) => {
    const f = d.dataset.field;
    const label = d.parentElement.querySelector('span').textContent;
    d.replaceChildren(timeStepper(() => draft[f], (v) => { draft[f] = v; }, f === 'warmup' || f === 'cooldown' ? 30 : 5, label));
  });
  document.querySelectorAll('#edit-form .count').forEach((d) => {
    const f = d.dataset.field;
    d.replaceChildren(countStepper(() => draft[f], (v) => { draft[f] = v; }, d.parentElement.querySelector('span').textContent));
  });
  renderIntervals();
  show('view-edit');
}

$('#f-name').addEventListener('input', (e) => { draft.name = e.target.value; });
$('#f-skiplast').addEventListener('change', (e) => { draft.skipLast = e.target.checked; updateTotal(); });
$('#btn-add-int').addEventListener('click', () => {
  const last = draft.intervals[draft.intervals.length - 1];
  draft.intervals.push({ name: '', work: last ? last.work : 20, rest: last ? last.rest : 10 });
  renderIntervals();
});
$('#btn-cancel').addEventListener('click', () => { draft = null; show('view-list'); });
$('#btn-save').addEventListener('click', () => {
  if (document.activeElement) document.activeElement.blur(); // commit typed values
  setTimeout(() => {
    draft.name = draft.name.trim() || 'Workout';
    if (totalOf(draft) <= 0) { alert('This workout has no time in it yet.'); return; }
    const i = workouts.findIndex((w) => w.id === draft.id);
    if (i >= 0) workouts[i] = draft; else workouts.push(draft);
    saveWorkouts(workouts); draft = null; renderList(); show('view-list');
  }, 0);
});
$('#btn-new').addEventListener('click', () => openEditor(null));
$('#btn-test-sound').addEventListener('click', () => { initAudio(); const was = soundOn; soundOn = true; sounds.tick(); setTimeout(() => { sounds.work(); soundOn = was; }, 400); });

/* ================= Sound ================= */
let actx = null;
// 'ambient' mixes the beeps with other apps' audio (e.g. a music app) instead of
// interrupting it. It must be set before any audio is created. Note: ambient audio
// is muted when the iPhone is in Silent mode.
function setAudioSession() {
  try { if (navigator.audioSession && navigator.audioSession.type !== 'ambient') navigator.audioSession.type = 'ambient'; } catch (e) { /* ignore */ }
}
setAudioSession();
function initAudio() {
  setAudioSession();
  if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
  if (actx.state === 'suspended') actx.resume();
  // Tiny silent buffer unlocks audio on iOS.
  const b = actx.createBuffer(1, 1, 22050); const s = actx.createBufferSource(); s.buffer = b; s.connect(actx.destination); s.start(0);
}
function beep(freq = 880, dur = 0.15, when = 0, vol = 0.9) {
  if (!soundOn || !actx) return;
  if (actx.state !== 'running') actx.resume(); // recover after another app interrupted audio
  const t = actx.currentTime + when;
  const o = actx.createOscillator(); const g = actx.createGain();
  o.type = 'square'; o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol * 0.5, t + 0.01);
  g.gain.setValueAtTime(vol * 0.5, t + dur - 0.03);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(actx.destination); o.start(t); o.stop(t + dur + 0.02);
}
const sounds = {
  tick: () => beep(880, 0.15),
  work: () => beep(1320, 0.6),
  rest: () => beep(660, 0.6),
  other: () => beep(990, 0.45),
  done: () => { beep(1320, 0.25, 0); beep(1320, 0.25, 0.35); beep(1760, 0.7, 0.7); },
};
function updateSoundBtn() { $('#btn-sound').textContent = soundOn ? '🔊' : '🔇'; }
$('#btn-sound').addEventListener('click', () => { soundOn = !soundOn; localStorage.setItem(SOUND_KEY, soundOn ? 'on' : 'off'); updateSoundBtn(); });

/* ================= Wake lock ================= */
let wakeLock = null;
async function lockScreen() {
  try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch (e) { /* ignore */ }
}
function unlockScreen() { if (wakeLock) { wakeLock.release(); wakeLock = null; } }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && T && T.running) { lockScreen(); if (actx && actx.state !== 'running') actx.resume(); }
});

/* ================= Timer engine ================= */
let T = null; // { w, phases, idx, endAt, remaining, running, lastSec, done, interval }

function openTimer(id) {
  const w = workouts.find((x) => x.id === id);
  const phases = buildPhases(w);
  if (!phases.length) return;
  T = { w, phases, idx: 0, remaining: phases[0].dur * 1000, endAt: 0, running: false, started: false, done: false, lastSec: null };
  $('#t-name').textContent = w.name;
  renderPhaseList();
  updateSoundBtn();
  render();
  show('view-timer');
}

function renderPhaseList() {
  const ol = $('#t-phases'); ol.replaceChildren();
  T.phases.forEach((p) => {
    const li = el('li');
    const dot = el('span', 'dot'); dot.style.background = `var(${PHASE_COLORS[p.type]})`;
    let lbl = p.label;
    if (p.type === 'work' || p.type === 'rest') lbl += `  · R${p.round}` + (T.w.cycles > 1 ? ` C${p.cycle}` : '');
    li.append(dot, el('span', 'lbl', lbl), el('span', 'dur', fmt(p.dur)));
    ol.append(li);
  });
}

const now = () => performance.now();

function play() {
  initAudio();
  if (T.done) { // restart
    T.idx = 0; T.remaining = T.phases[0].dur * 1000; T.done = false; T.started = false;
  }
  T.endAt = now() + T.remaining;
  T.running = true;
  if (!T.started) { T.started = true; phaseStartSound(); }
  T.lastSec = Math.ceil(T.remaining / 1000);
  lockScreen();
  clearInterval(T.interval);
  T.interval = setInterval(tick, 100);
  render();
}
function pause() {
  T.remaining = Math.max(0, T.endAt - now());
  T.running = false;
  clearInterval(T.interval);
  unlockScreen();
  render();
}
function goTo(idx) {
  idx = clampInt(idx, 0, T.phases.length - 1);
  T.idx = idx; T.done = false;
  T.remaining = T.phases[idx].dur * 1000;
  if (T.running) { T.endAt = now() + T.remaining; phaseStartSound(); }
  T.lastSec = Math.ceil(T.remaining / 1000);
  render();
}
function finish() {
  T.running = false; T.done = true; T.remaining = 0;
  clearInterval(T.interval);
  unlockScreen();
  sounds.done();
  render();
}
function phaseStartSound() {
  const t = T.phases[T.idx].type;
  if (t === 'work') sounds.work(); else if (t === 'rest' || t === 'cyclerest') sounds.rest(); else sounds.other();
}

function tick() {
  if (!T || !T.running) return;
  let rem = T.endAt - now();
  let advanced = false;
  while (rem <= 0) {
    if (T.idx >= T.phases.length - 1) { finish(); return; }
    T.idx++;
    T.endAt += T.phases[T.idx].dur * 1000;
    rem = T.endAt - now();
    advanced = true;
  }
  T.remaining = rem;
  const sec = Math.ceil(rem / 1000);
  if (advanced) { phaseStartSound(); T.lastSec = sec; }
  else if (sec !== T.lastSec) {
    T.lastSec = sec;
    if (sec >= 1 && sec <= 3) sounds.tick();
  }
  render();
}

function render() {
  if (!T) return;
  const p = T.phases[T.idx];
  const view = $('#view-timer');
  const remSec = T.remaining / 1000;
  const total = T.phases.reduce((a, x) => a + x.dur, 0);
  const after = T.phases.slice(T.idx + 1).reduce((a, x) => a + x.dur, 0);
  const left = T.done ? 0 : remSec + after;

  view.style.setProperty('--phase', `var(${PHASE_COLORS[T.done ? 'done' : p.type]})`);
  $('#t-phase').textContent = T.done ? 'Finished!' : (T.started || T.running ? p.label : 'Ready: ' + p.label);
  const c = Math.ceil(remSec);
  $('#t-count').textContent = T.done ? '0' : (c >= 60 ? fmt(c) : String(c));
  $('#t-count').classList.toggle('long', !T.done && c >= 60);

  let meta = '';
  if (!T.done && p.round) {
    meta = `Round ${p.round}/${T.w.rounds}`;
    if (T.w.intervals.length > 1) meta = `Exercise ${p.ex}/${T.w.intervals.length} · ` + meta;
    if (T.w.cycles > 1) meta += ` · Cycle ${p.cycle}/${T.w.cycles}`;
  } else if (!T.done && p.type === 'cyclerest') meta = `Cycle ${p.cycle} of ${T.w.cycles} done`;
  $('#t-meta').textContent = meta;

  $('#t-elapsed').textContent = fmt(Math.floor(total - left));
  $('#t-left').textContent = fmt(Math.ceil(left));
  $('#t-bar').style.width = `${total ? ((total - left) / total) * 100 : 0}%`;

  const nx = T.phases[T.idx + 1];
  $('#t-next').textContent = T.done ? '' : (nx ? `Next: ${nx.label} ${fmt(nx.dur)}` : 'Last phase');

  $('#btn-play').textContent = T.done ? 'Again' : (T.running ? 'Pause' : (T.started ? 'Resume' : 'Start'));

  const lis = $('#t-phases').children;
  for (let i = 0; i < lis.length; i++) {
    const cur = i === T.idx && !T.done;
    lis[i].classList.toggle('current', cur);
    lis[i].classList.toggle('done', T.done || i < T.idx);
    const d = lis[i].querySelector('.dur');
    d.textContent = cur ? fmt(Math.ceil(remSec)) : fmt(T.phases[i].dur);
  }
  if (render.lastIdx !== T.idx) {
    render.lastIdx = T.idx;
    const cur = lis[T.idx];
    if (cur) cur.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

$('#btn-play').addEventListener('click', () => { if (T.running) pause(); else play(); });
$('#btn-next').addEventListener('click', () => { if (T.done) return; if (T.idx >= T.phases.length - 1) finish(); else goTo(T.idx + 1); });
$('#btn-prev').addEventListener('click', () => {
  if (T.done) { T.done = false; goTo(T.phases.length - 1); return; }
  const elapsed = T.phases[T.idx].dur - T.remaining / 1000;
  goTo(elapsed > 2 ? T.idx : T.idx - 1);
});
$('#btn-stop').addEventListener('click', () => {
  if (T.running && !confirm('Stop this workout?')) return;
  clearInterval(T.interval); unlockScreen(); T = null; render.lastIdx = null;
  renderList(); show('view-list');
});

/* ================= Boot ================= */
renderList();
show('view-list');
$('#app-version').textContent = 'Version ' + APP_VERSION + (navigator.audioSession ? '' : ' · audio mixing not supported on this iOS');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
