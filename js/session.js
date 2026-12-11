import { state, saveActiveDraft } from './store.js';
import { collectLogSessions, entryCountsForPr } from './performed.js';
import {
  askRestNotificationPermission, beginRestNotification, dismissRestNotification,
  finishRestNotification, noteRestBackgrounded, noteRestForegrounded, syncRestNotification
} from './rest-notify.js';
import { pinRestToast } from './ui/rest-overlay.js';
import { epley1RM, todayISO } from './utils.js';
import { getWorkoutPlan, shortWorkoutName } from './plan.js';

/** @type {{ workoutId: string|null, startedAt: number|null, restEndsAt: number|null, restIntervalId: number|null, wakeLock: any }} */
export const activeSession = {
  workoutId: null,
  startedAt: null,
  restEndsAt: null,
  restIntervalId: null,
  wakeLock: null
};

let restTickCallback = null;

export function parseRepsRange(repsStr) {
  if (!repsStr || typeof repsStr !== 'string') return { min: 0, max: 0 };
  const cleaned = repsStr.trim();
  const range = cleaned.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
  if (range) {
    const min = Number(range[1]);
    const max = Number(range[2]);
    return { min: Math.min(min, max), max: Math.max(min, max) };
  }
  const single = cleaned.match(/^(\d+)$/);
  if (single) {
    const n = Number(single[1]);
    return { min: n, max: n };
  }
  return { min: 0, max: 0 };
}

/** Top set of prescriptions like "1×3–5 + 2×5–6". Returns null for plain hypertrophy ranges. */
export function parseTopSetReps(repsStr) {
  if (!repsStr || typeof repsStr !== 'string') return null;
  const m = repsStr.trim().match(/^1\s*[×x]\s*(\d+)\s*[-–—]\s*(\d+)/i);
  if (!m) return null;
  const min = Number(m[1]);
  const max = Number(m[2]);
  if (!min || !max) return null;
  return { min: Math.min(min, max), max: Math.max(min, max) };
}

export function getActiveSessionSnapshot() {
  return {
    workoutId: activeSession.workoutId,
    startedAt: activeSession.startedAt,
    restEndsAt: activeSession.restEndsAt
  };
}

function reacquireWakeLock() {
  if (!activeSession.startedAt || !state.cfg.wakeLock || activeSession.wakeLock) return;
  requestWakeLock().then(lock => {
    if (lock && activeSession.startedAt && !activeSession.wakeLock) activeSession.wakeLock = lock;
  });
}

/** Wake Lock and Web Audio need a user gesture. The next tap covers a restored session. */
export function armForegroundGestures() {
  if (typeof document === 'undefined' || document.documentElement.dataset.wakeGesture) return;
  document.documentElement.dataset.wakeGesture = '1';
  const once = () => {
    document.removeEventListener('pointerdown', once, true);
    reacquireWakeLock();
    unlockAudio();
  };
  document.addEventListener('pointerdown', once, true);
}

export async function restoreActiveSession(snap) {
  if (!snap || typeof snap !== 'object') return;
  if (snap.startedAt) {
    activeSession.workoutId = snap.workoutId || null;
    activeSession.startedAt = Number(snap.startedAt) || null;
    if (!activeSession.startedAt) activeSession.workoutId = null;
  }
  if (snap.restEndsAt && Number(snap.restEndsAt) > Date.now()) {
    startRestTimer(Math.ceil((Number(snap.restEndsAt) - Date.now()) / 1000));
  }
  if (activeSession.startedAt) {
    reacquireWakeLock();
    armForegroundGestures();
  }
}

async function requestWakeLock() {
  if (!state.cfg.wakeLock) return null;
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return null;
  try {
    const sentinel = await navigator.wakeLock.request('screen');
    sentinel.addEventListener('release', () => {
      if (activeSession.wakeLock === sentinel) activeSession.wakeLock = null;
    });
    return sentinel;
  } catch (err) {
    console.warn('Wake Lock unavailable', err);
    return null;
  }
}

async function releaseWakeLock() {
  if (activeSession.wakeLock) {
    try {
      await activeSession.wakeLock.release();
    } catch {
      /* ignore */
    }
    activeSession.wakeLock = null;
  }
}

export async function startSession(workoutId, opts = {}) {
  const keepRest = !!(opts.preserveRest && activeSession.restEndsAt && activeSession.restEndsAt > Date.now());
  if (!keepRest) stopRestTimer();
  await releaseWakeLock();
  activeSession.workoutId = workoutId;
  activeSession.startedAt = Date.now();
  if (!keepRest) activeSession.restEndsAt = null;
  activeSession.wakeLock = await requestWakeLock();
  unlockAudio();
  return activeSession;
}

export async function endSession() {
  stopRestTimer();
  await releaseWakeLock();
  const record = {
    workoutId: activeSession.workoutId,
    startedAt: activeSession.startedAt,
    endedAt: Date.now(),
    durationSec: getSessionDurationSec()
  };
  activeSession.workoutId = null;
  activeSession.startedAt = null;
  activeSession.restEndsAt = null;
  activeSession.wakeLock = null;
  return record;
}

export function getSessionDurationSec() {
  if (!activeSession.startedAt) return 0;
  return Math.max(0, Math.floor((Date.now() - activeSession.startedAt) / 1000));
}

let audioCtx = null;

export function unlockAudio() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const buffer = audioCtx.createBuffer(1, 1, 22050);
    const src = audioCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(audioCtx.destination);
    src.start(0);
  } catch {
    /* ignore */
  }
}

async function persistLiveSession() {
  saveActiveDraft(getActiveSessionSnapshot());
}

async function playRestBeep() {
  if (state.cfg.restSound === false) return;
  try {
    unlockAudio();
    if (!audioCtx) return;
    if (audioCtx.state === 'suspended') await audioCtx.resume();
    const now = audioCtx.currentTime;
    [0, 0.22].forEach((offset, idx) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = idx === 0 ? 880 : 1175;
      gain.gain.setValueAtTime(0.001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.18, now + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.16);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.18);
    });
  } catch {
    /* ignore */
  }
}

function notifyRestDone() {
  if (state.cfg.vibrate && navigator.vibrate) {
    try { navigator.vibrate([120, 60, 120]); } catch { /* ignore */ }
  }
  playRestBeep();
  finishRestNotification();
}

function onRestVisibility() {
  if (typeof document === 'undefined') return;
  if (document.visibilityState === 'visible') {
    noteRestForegrounded();
    syncRestToast();
    reacquireWakeLock();
    return;
  }
  if (!activeSession.restEndsAt) return;
  noteRestBackgrounded();
  syncRestNotification(getRestRemainingSec(), { force: true });
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', onRestVisibility);
}

export function onRestTick(cb) {
  restTickCallback = cb;
}

export function formatDuration(totalSec) {
  const s = Math.max(0, Math.floor(Number(totalSec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
}

export function syncRestToast() {
  const el = document.getElementById('rest-toast');
  const valueEl = document.getElementById('rest-timer-value');
  if (!el) return;
  const rem = getRestRemainingSec();
  if (valueEl) valueEl.textContent = formatDuration(rem);
  if (rem > 0) {
    el.hidden = false;
    el.classList.add('show');
    if (!el.classList.contains('is-placed')) {
      requestAnimationFrame(() => {
        if (!el.hidden) pinRestToast(el);
      });
    }
  } else {
    el.classList.remove('show');
    el.hidden = true;
  }
}

export function startRestTimer(seconds, onDone) {
  const secs = Math.max(1, Number(seconds) || state.cfg.restSeconds || 90);
  unlockAudio();
  stopRestTimer(false);
  activeSession.restEndsAt = Date.now() + secs * 1000;
  syncRestToast();
  beginRestNotification();
  askRestNotificationPermission(() => {
    if (activeSession.restEndsAt) syncRestNotification(getRestRemainingSec(), { force: true });
  });
  activeSession.restIntervalId = setInterval(() => {
    const remaining = Math.max(0, Math.ceil((activeSession.restEndsAt - Date.now()) / 1000));
    if (restTickCallback) restTickCallback(remaining);
    const valueEl = document.getElementById('rest-timer-value');
    if (valueEl) valueEl.textContent = formatDuration(remaining);
    syncRestNotification(remaining);
    if (remaining <= 0) {
      activeSession.restEndsAt = null;
      stopRestTimer(false);
      syncRestToast();
      persistLiveSession();
      notifyRestDone();
      if (restTickCallback) restTickCallback(0);
      if (typeof onDone === 'function') onDone();
    }
  }, 250);
  if (restTickCallback) restTickCallback(secs);
  persistLiveSession();
  return secs;
}

export function skipRest() {
  stopRestTimer();
  syncRestToast();
  persistLiveSession();
  if (restTickCallback) restTickCallback(0);
}

export function stopRestTimer(clearEndsAt = true) {
  if (activeSession.restIntervalId) {
    clearInterval(activeSession.restIntervalId);
    activeSession.restIntervalId = null;
  }
  if (clearEndsAt) {
    activeSession.restEndsAt = null;
    dismissRestNotification();
  }
  syncRestToast();
}

export function getRestRemainingSec() {
  if (!activeSession.restEndsAt) return 0;
  return Math.max(0, Math.ceil((activeSession.restEndsAt - Date.now()) / 1000));
}

function workingSets(sets) {
  return (sets || []).filter(s => !s.warmup);
}

function sessionMetrics(sets, bodyweight) {
  const ws = workingSets(sets);
  let maxKg = 0;
  let maxReps = 0;
  let volume = 0;
  let maxE1RM = 0;
  let totalReps = 0;
  ws.forEach(s => {
    const reps = Number(s.reps) || 0;
    const kg = Number(s.kg) || 0;
    maxReps = Math.max(maxReps, reps);
    totalReps += reps;
    if (!bodyweight) {
      maxKg = Math.max(maxKg, kg);
      volume += kg * reps;
      maxE1RM = Math.max(maxE1RM, epley1RM(kg, reps));
    }
  });
  return { maxKg, maxReps, volume, maxE1RM, totalReps };
}

function unitLabel() {
  return state.cfg.unit || 'kg';
}

function prEntry(type, name, value, previous, display, previousDisplay) {
  const prev = previous > 0 ? previousDisplay : null;
  const label = prev ? (name + ': ' + prev + ' → ' + display) : ('PR ' + name + ': ' + display);
  return { type, name, value, previous, display, previousDisplay: prev, label };
}

/**
 * Compare current working sets against previous log sessions (ignore warmup).
 * @returns {{ type: string, name: string, value: number, previous: number, display: string, previousDisplay: string|null, label: string }[]}
 */
export function detectPRs(exerciseId, sets, performedKey) {
  const ex = (() => {
    const weeks = state.plan?.weeks || {};
    for (const wk of Object.keys(weeks)) {
      for (const dayId of Object.keys(weeks[wk] || {})) {
        const found = (weeks[wk][dayId]?.exercises || []).find(e => e.id === exerciseId);
        if (found) return found;
      }
    }
    for (const day of (state.plan?.days || [])) {
      const found = day.exercises.find(e => e.id === exerciseId);
      if (found) return found;
    }
    return null;
  })();
  const bodyweight = !!ex?.bodyweight;
  const current = sessionMetrics(sets, bodyweight);
  const history = collectLogSessions(state.logs, performedKey || exerciseId)
    .filter(s => entryCountsForPr(s, state.cfg));
  const prs = [];
  const u = unitLabel();

  if (!workingSets(sets).length) return prs;

  if (bodyweight) {
    let bestReps = 0;
    let bestTotal = 0;
    history.forEach(s => {
      const m = sessionMetrics(s.sets, true);
      bestReps = Math.max(bestReps, m.maxReps);
      bestTotal = Math.max(bestTotal, m.totalReps);
    });
    if (current.maxReps > bestReps) {
      prs.push(prEntry('maxReps', 'Melhor série', current.maxReps, bestReps,
        current.maxReps + ' reps', bestReps + ' reps'));
    }
    if (current.totalReps > bestTotal) {
      prs.push(prEntry('totalReps', 'Total de reps', current.totalReps, bestTotal,
        String(current.totalReps), String(bestTotal)));
    }
  } else {
    let bestKg = 0;
    let bestE1 = 0;
    let bestVol = 0;
    history.forEach(s => {
      const m = sessionMetrics(s.sets, false);
      bestKg = Math.max(bestKg, m.maxKg);
      bestE1 = Math.max(bestE1, m.maxE1RM);
      bestVol = Math.max(bestVol, m.volume);
    });
    if (current.maxKg > bestKg) {
      prs.push(prEntry('maxKg', 'Carga', current.maxKg, bestKg,
        current.maxKg + u, bestKg + u));
    }
    if (current.maxE1RM > bestE1) {
      const now = Math.round(current.maxE1RM);
      const prev = Math.round(bestE1);
      prs.push(prEntry('e1rm', 'e1RM', Math.round(current.maxE1RM * 10) / 10, bestE1,
        now + u, prev + u));
    }
    if (current.volume > bestVol) {
      prs.push(prEntry('volume', 'Volume', current.volume, bestVol,
        String(Math.round(current.volume)), String(Math.round(bestVol))));
    }
  }
  return prs;
}

/**
 * If all working sets hit the top of the reps range, suggest +2.5 kg.
 */
export function suggestProgression(exercise, sets) {
  if (!exercise || exercise.bodyweight) return null;
  const unit = state.cfg.unit || 'kg';
  const allWorking = workingSets(sets);
  const topRange = parseTopSetReps(exercise.reps);
  if (topRange) {
    const first = allWorking[0];
    const reps = Number(first?.reps) || 0;
    const kg = Number(first?.kg) || 0;
    if (reps < topRange.max || kg <= 0) return null;
    const next = Math.round((kg + 2.5) * 10) / 10;
    return {
      currentKg: kg,
      suggestedKg: next,
      message: 'Top set bateu ' + topRange.max + ' reps — tente ' + next + unit + ' na próxima'
    };
  }
  const { max } = parseRepsRange(exercise.reps);
  if (!max) return null;
  const ws = allWorking.filter(s => Number(s.reps) > 0);
  const targetSets = exercise.workingSets || exercise.sets || 1;
  if (ws.length < targetSets) return null;
  const allHitTop = ws.every(s => Number(s.reps) >= max);
  if (!allHitTop) return null;
  const loads = ws.map(s => Number(s.kg) || 0).filter(k => k > 0);
  if (!loads.length) return null;
  const base = Math.max(...loads);
  const next = Math.round((base + 2.5) * 10) / 10;
  return {
    currentKg: base,
    suggestedKg: next,
    message: 'Bateu ' + max + ' reps em todas as séries — tente ' + next + unit + ' na próxima'
  };
}

export function buildSessionRecord({ workoutId, workoutName, startedAt, endedAt, exercises, week, dayId, isRest }) {
  const day = getWorkoutPlan(workoutId || dayId);
  const start = startedAt || Date.now();
  const end = endedAt || Date.now();
  const durationSec = Math.max(0, Math.floor((end - start) / 1000));
  let totalVolume = 0;
  let totalSets = 0;
  (exercises || []).forEach(ex => {
    workingSets(ex.sets).forEach(s => {
      const reps = Number(s.reps) || 0;
      const kg = Number(s.kg) || 0;
      if (reps > 0) {
        totalSets++;
        totalVolume += kg * reps;
      }
    });
  });
  return {
    id: 'sess-' + start + '-' + Math.random().toString(36).slice(2, 8),
    date: todayISO(),
    workoutId: workoutId || dayId || null,
    workoutName: workoutName || (day ? (day.name || shortWorkoutName(day)) : ''),
    week: week ?? state.cfg.currentWeek ?? null,
    dayId: dayId || workoutId || null,
    isRest: !!isRest,
    startedAt: start,
    endedAt: end,
    durationSec,
    durationMin: Math.round(durationSec / 60),
    totalVolume: Math.round(totalVolume * 10) / 10,
    totalSets,
    exercises: exercises || []
  };
}

/** Rest seconds for an exercise (book mid-range) with cfg fallback. */
export function restSecondsForExercise(ex) {
  if (ex && typeof ex.restSeconds === 'number' && ex.restSeconds > 0) return ex.restSeconds;
  return state.cfg.restSeconds || 90;
}
