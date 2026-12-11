import { state } from './store.js';
import { todayISO } from './utils.js';
import { collectLogSessions, lastSlotLog, substituteIndexFromLog, performedFromChoice } from './performed.js';

export const SCHEDULE = ['legs', 'push', 'pull', 'power', 'arms'];

const REST_DAY_IDS = new Set(['rest', 'rest-qui', 'rest-sab', 'rest-dom']);

export function isRestDayId(dayId) {
  return REST_DAY_IDS.has(dayId);
}

export function isOptionalDayId(dayId) {
  const opt = state.plan?.optionalDays;
  return Array.isArray(opt) && opt.includes(dayId);
}

export function getSchedule() {
  const schedule = state.plan?.schedule || SCHEDULE;
  return schedule.filter((id) => !isRestDayId(id));
}

export function getCoreSchedule() {
  const core = getSchedule().filter((id) => !isOptionalDayId(id));
  return core.length ? core : getSchedule();
}

export function defaultDayId() {
  return getSchedule()[0] || 'legs';
}

export function weeksTotal() {
  return state.plan?.weeksTotal || 12;
}

export function dayLabel(dayId) {
  const labels = state.plan?.dayLabels || {
    legs: 'Legs',
    push: 'Push',
    pull: 'Pull',
    power: 'Power',
    arms: 'Arms +'
  };
  return labels[dayId] || dayId;
}

export function getWeekData(weekNum) {
  const w = weekNum || state.cfg.currentWeek || 1;
  return state.plan?.weeks?.[String(w)] || state.plan?.weeks?.[w] || null;
}

export function getDayWorkout(weekNum, dayId) {
  const week = getWeekData(weekNum);
  if (!week) return null;
  const day = week[dayId];
  if (!day) return null;
  return {
    id: dayId,
    week: Number(weekNum),
    name: day.name || (dayLabel(dayId) + (day.focus ? ' · ' + day.focus : '')),
    short: day.short || dayLabel(dayId),
    focus: day.focus || null,
    block: day.block || null,
    note: day.note || null,
    exercises: day.exercises || [],
    optional: day.optional === true || isOptionalDayId(dayId),
    isRest: day.isRest === true || isRestDayId(dayId)
  };
}

/** Current program day (from cfg). */
export function getCurrentDayPlan() {
  return getDayWorkout(state.cfg.currentWeek || 1, state.cfg.currentDay || defaultDayId());
}

/** Selected day in Hoje (may browse within current week chips). */
export function getWorkoutPlan(workoutId) {
  const week = state.cfg.currentWeek || 1;
  const dayId = workoutId || state.selectedWorkout || state.cfg.currentDay;
  return getDayWorkout(week, dayId);
}

export function getRotation() {
  return getSchedule();
}

export function shortWorkoutName(day) {
  if (!day) return '';
  if (typeof day === 'string') return dayLabel(day);
  if (day.short) return day.short;
  return dayLabel(day.id) || (day.name || '').split(' ')[0] || day.name;
}

export function nextDayInSchedule(dayId) {
  const schedule = getCoreSchedule();
  const idx = schedule.indexOf(dayId);
  if (idx < 0) return { weekDelta: 0, dayId: schedule[0] };
  if (idx >= schedule.length - 1) {
    return { weekDelta: 1, dayId: schedule[0] };
  }
  return { weekDelta: 0, dayId: schedule[idx + 1] };
}

/** Advance cfg after completing a training day. */
export function advanceSchedule() {
  const curDay = state.cfg.currentDay || defaultDayId();
  const curWeek = state.cfg.currentWeek || 1;
  const { weekDelta, dayId } = nextDayInSchedule(curDay);
  let nextWeek = curWeek + weekDelta;
  if (nextWeek > weeksTotal()) {
    state.cfg.awaitingCycleRestart = true;
    state.selectedWorkout = curDay;
    state.browseWeek = curWeek;
    state.browseDay = curDay;
    return { week: curWeek, dayId: curDay, awaitingRestart: true };
  }
  state.cfg.awaitingCycleRestart = false;
  state.cfg.currentWeek = nextWeek;
  state.cfg.currentDay = dayId;
  state.cfg.lastWorkoutId = curDay;
  state.selectedWorkout = dayId;
  state.browseWeek = nextWeek;
  state.browseDay = dayId;
  return { week: nextWeek, dayId };
}

export function jumpToWeekDay(week, dayId) {
  const w = Math.max(1, Math.min(weeksTotal(), Number(week) || 1));
  const schedule = getSchedule();
  const d = schedule.includes(dayId) ? dayId : schedule[0];
  state.cfg.currentWeek = w;
  state.cfg.currentDay = d;
  state.cfg.awaitingCycleRestart = false;
  state.selectedWorkout = d;
  state.browseWeek = w;
  state.browseDay = d;
}

export function restartCycle() {
  jumpToWeekDay(1, defaultDayId());
}

export function findDay(dayId) {
  return getDayWorkout(state.cfg.currentWeek || 1, dayId);
}

export function findExercise(dayId, exId) {
  const day = findDay(dayId);
  if (!day) return null;
  return day.exercises.find(e => e.id === exId) || null;
}

export function getAllExercises() {
  const seen = new Map();
  const weeks = state.plan?.weeks || {};
  Object.keys(weeks).forEach(wk => {
    const week = weeks[wk];
    const dayIds = getSchedule().length ? getSchedule() : Object.keys(week || {});
    dayIds.forEach(dayId => {
      const day = week[dayId];
      (day?.exercises || []).forEach(ex => {
        if (!seen.has(ex.id)) {
          seen.set(ex.id, {
            ...ex,
            dayName: day.name || dayLabel(dayId),
            dayId
          });
        }
      });
    });
  });
  return [...seen.values()];
}

export function getExerciseById(exerciseId) {
  for (const ex of getAllExercises()) {
    if (ex.id === exerciseId) return ex;
  }
  return null;
}

export function workingSetsCount(ex) {
  if (!ex) return 1;
  if (typeof ex.workingSets === 'number') return ex.workingSets;
  if (typeof ex.sets === 'number') return ex.sets;
  return 1;
}

export function warmupSetsCount(ex) {
  return warmupSetsSuggested(ex);
}

/** Prefer lower bound of warmup range for draft length. */
export function warmupSetsSuggested(ex) {
  if (!ex?.warmupSets) return 0;
  const m = String(ex.warmupSets).match(/(\d+)/);
  return m ? Number(m[1]) : 0;
}

export function getDraftKey(dayId, exId) {
  const week = state.cfg.currentWeek || 1;
  return week + '::' + dayId + '::' + exId;
}

export function pruneDrafts() {
  const week = state.cfg.currentWeek || 1;
  const day = getCurrentDayPlan();
  const valid = new Set();
  if (day) {
    day.exercises.forEach(ex => valid.add(getDraftKey(day.id, ex.id)));
  }
  // Also keep drafts for other days in current week while browsing chips
  getSchedule().forEach(dayId => {
    const d = getDayWorkout(week, dayId);
    (d?.exercises || []).forEach(ex => valid.add(getDraftKey(dayId, ex.id)));
  });
  Object.keys(state.draftSets).forEach(key => {
    if (!valid.has(key)) delete state.draftSets[key];
  });
}

export function syncDraftLength(draft, targetSets, bodyweight) {
  // Warm-ups are prescribed in the UI but not tracked — keep only working sets
  const working = draft.filter(s => !s.warmup);
  while (working.length < targetSets) {
    working.push({
      reps: '',
      kg: bodyweight ? '' : '',
      done: false,
      warmup: false,
      rpe: '',
      note: ''
    });
  }
  if (working.length > targetSets) working.length = targetSets;
  draft.length = 0;
  draft.push(...working);
}

export function currentPerformed(ex) {
  const choice = state.substituteChoice[ex.id];
  return performedFromChoice(state.plan, ex, choice);
}

/** If the user hasn't picked a variant this session, restore last week's. */
export function ensureSlotSubstitute(ex) {
  if (!ex) return;
  if (Object.prototype.hasOwnProperty.call(state.substituteChoice, ex.id)) return;
  const last = lastSlotLog(state.logs, ex.id);
  if (!last) {
    state.substituteChoice[ex.id] = null;
    return;
  }
  const idx = substituteIndexFromLog(ex, last);
  state.substituteChoice[ex.id] = idx;
}

export function lastPerformedLabel(ex) {
  const last = lastSlotLog(state.logs, ex.id);
  if (!last) return null;
  return last.performedName || null;
}

export function isDraftUntouched(draft) {
  return (draft || []).every(s =>
    !s.done &&
    (s.reps === '' || s.reps === undefined || s.reps === null) &&
    !s.note &&
    (s.rpe === '' || s.rpe === undefined || s.rpe === null)
  );
}

function sessionHasWork(entry) {
  return (entry?.sets || []).some(s => !s.warmup && Number(s.reps) > 0);
}

function lastSessionForPerformed(ex) {
  const { key } = currentPerformed(ex);
  const sessions = collectLogSessions(state.logs, key);
  for (let i = sessions.length - 1; i >= 0; i--) {
    if (sessionHasWork(sessions[i])) return sessions[i];
  }
  return null;
}

/** Working sets from the last real session of the movement being performed. */
export function getLastWorkingSets(ex) {
  const last = lastSessionForPerformed(ex);
  return (last?.sets || []).filter(s => !s.warmup && Number(s.reps) > 0);
}

/**
 * Note to show the next time this exercise slot appears in Hoje.
 * Uses the immediately previous session (not an older one) and hides after today's log exists.
 * Also surfaces per-set notes already stored on that session.
 */
export function previousExerciseNote(ex) {
  const entries = state.logs?.[ex?.id];
  if (!Array.isArray(entries) || !entries.length) return null;
  const today = todayISO();
  if (entries.some(e => e && e.date === today)) return null;
  const prev = [...entries].reverse().find(e => e && e.date && e.date < today);
  if (!prev) return null;
  const exerciseNote = String(prev.exerciseNote || '').trim();
  const setNotes = [];
  let n = 0;
  (prev.sets || []).forEach(s => {
    if (!s || s.warmup) return;
    n += 1;
    const note = String(s.note || '').trim();
    if (note) setNotes.push({ n, note });
  });
  if (!exerciseNote && !setNotes.length) return null;
  return { exerciseNote, setNotes };
}

export function seedDraftFromLast(dayId, ex) {
  const key = getDraftKey(dayId, ex.id);
  const target = workingSetsCount(ex);
  const date = todayISO();
  const { key: performedKey } = currentPerformed(ex);
  const todayLog = (state.logs[ex.id] || []).find(s => s.date === date);
  const todayKey = todayLog
    ? (todayLog.performedKey || performedFromChoice(state.plan, ex, todayLog.substituteIndex).key)
    : null;
  const todayHasWork = sessionHasWork(todayLog);
  if (todayLog && todayKey === performedKey && todayHasWork) {
    state.draftSets[key] = todayLog.sets
      .filter(s => !s.warmup)
      .map(s => ({
        reps: s.reps ?? '',
        kg: s.kg ?? '',
        done: !!s.done,
        warmup: false,
        rpe: s.rpe ?? '',
        note: s.note ?? ''
      }));
    syncDraftLength(state.draftSets[key], target, ex.bodyweight);
    return;
  }
  const last = lastSessionForPerformed(ex);
  const prevWorking = (last?.sets || []).filter(s => !s.warmup);
  state.draftSets[key] = Array.from({ length: target }, (_, i) => {
    const prev = prevWorking[i];
    return {
      reps: '',
      kg: ex.bodyweight ? '' : (prev?.kg ?? ''),
      done: false,
      warmup: false,
      rpe: '',
      note: ''
    };
  });
}

export function initDraftForDay(day) {
  if (!day || day.isRest || isRestDayId(day.id)) return;
  pruneDrafts();
  day.exercises.forEach(ex => {
    ensureSlotSubstitute(ex);
    const key = getDraftKey(day.id, ex.id);
    const target = workingSetsCount(ex);
    if (state.draftSets[key]) {
      syncDraftLength(state.draftSets[key], target, ex.bodyweight);
      return;
    }
    seedDraftFromLast(day.id, ex);
  });
}

/** Resolve display name / youtube for session (with optional substitute). */
export function resolveExerciseDisplay(ex) {
  const choice = state.substituteChoice[ex.id];
  if (choice == null || choice === '' || choice < 0) {
    return { name: ex.name, youtubeUrl: ex.youtubeUrl, usingSubstitute: false };
  }
  const sub = (ex.substitutes || [])[Number(choice)];
  if (!sub) {
    return { name: ex.name, youtubeUrl: ex.youtubeUrl, usingSubstitute: false };
  }
  return { name: sub.name, youtubeUrl: sub.youtubeUrl || ex.youtubeUrl, usingSubstitute: true };
}

// Legacy no-ops kept so old imports don't crash during transition
export function nextWorkoutId(lastId) {
  if (!lastId) return state.cfg.currentDay || defaultDayId();
  return nextDayInSchedule(lastId).dayId;
}

export function moveDay() { return false; }
export function moveExercise() { return false; }
export function findDayIndex(dayId) {
  return getSchedule().indexOf(dayId);
}
