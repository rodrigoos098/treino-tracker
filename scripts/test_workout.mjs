import assert from 'node:assert/strict';
import { DEFAULT_PROGRAM } from '../js/defaults.js';
import { state, saveActiveDraft, loadActiveDraft, clearActiveDraft, commitWorkout } from '../js/store.js';
import { getDraftKey, getWorkoutPlan, initDraftForDay, nextPosition } from '../js/plan.js';
import { activeSession, getActiveSessionSnapshot, restoreActiveSession } from '../js/session.js';
import { daySetProgress, orderedExercises } from '../js/ui/workout-view.js';
import { buildResult } from '../js/ui/finish.js';

const storage = new Map();
globalThis.localStorage = {
  getItem: key => storage.get(key),
  setItem: (key, value) => storage.set(key, value),
  removeItem: key => storage.delete(key)
};
state.plan = DEFAULT_PROGRAM;
state.cfg.wakeLock = false;
const day = getWorkoutPlan('legs');
const [first, second] = day.exercises;
initDraftForDay(day);
const key = getDraftKey(day.id, first.id);
state.draftSets[key] = [
  { reps: '12', kg: '40', rpe: 9, done: true },
  { reps: '12', kg: '40', rpe: 10, done: false }
];
state.substituteChoice[first.id] = 0;
state.exerciseNotes[first.id] = 'Ajuste 3';
const session = {
  startedAt: Date.now() - 60_000,
  workoutId: day.id, order: [second.id, first.id], focus: first.id, list: true, restEndsAt: null
};
saveActiveDraft(session);
const draft = loadActiveDraft();
await restoreActiveSession(draft.activeSession);
assert.deepEqual(getActiveSessionSnapshot(), session);
assert.deepEqual(draft.draftSets[key], state.draftSets[key]);
assert.equal(draft.substituteChoice[first.id], 0);
assert.equal(draft.exerciseNotes[first.id], 'Ajuste 3');
assert.deepEqual(orderedExercises(day).slice(0, 2), [second, first]);
assert.equal(day.exercises[0], first, 'a reordenação não altera o plano');
assert.deepEqual(daySetProgress(day), { done: 1, total: 18 });

const partial = buildResult(day);
assert.equal(partial.record.totalVolume, 480);
assert.equal(partial.record.totalSets, 1);
assert.equal(partial.suggestions.length, 0);
assert.equal(partial.logs[first.id][0].performedName, first.substitutes[0].name);
assert.equal(partial.cfg.currentDay, 'push');
assert.equal(state.cfg.currentDay, 'legs', 'preparar o resultado não avança a rotação');
assert.deepEqual(state.logs, {});
state.draftSets[key][1].done = true;
const full = buildResult(day);
assert.equal(full.record.totalVolume, 960);
assert.equal(full.suggestions.length, 1);
assert.equal(full.record.exercises[0].exerciseNote, 'Ajuste 3');
assert.ok(full.record.durationSec >= 60);

// Falha na transação não deve consumir o rascunho nem gravar cópias parciais.
globalThis.indexedDB = {
  open() {
    const req = { result: {
      transaction() {
        const tx = { objectStore: () => ({ put() {} }), error: new Error('quota') };
        queueMicrotask(() => tx.onabort());
        return tx;
      }
    } };
    queueMicrotask(() => req.onsuccess());
    return req;
  }
};
await assert.rejects(commitWorkout(full.logs, [full.record], full.cfg), /quota/);
assert.deepEqual(loadActiveDraft(), draft);
assert.equal(storage.size, 1);
clearActiveDraft();
assert.equal(loadActiveDraft(), null);
state.logs = full.logs;
state.draftSets = {};
initDraftForDay(day);
assert.equal(state.draftSets[key][0].kg, 40);
assert.equal(state.draftSets[key][0].done, false, 'não duplicar uma sessão no mesmo dia');
assert.equal(state.draftSets[key][0].reps, '');
const optional = getWorkoutPlan('arms');
initDraftForDay(optional);
activeSession.workoutId = optional.id;
assert.equal(buildResult(optional).cfg.currentDay, 'legs');
state.cfg.currentDay = 'power';
assert.deepEqual(nextPosition(), { currentWeek: 2, currentDay: 'legs', awaitingCycleRestart: false });
state.cfg.currentWeek = 12;
assert.equal(nextPosition().awaitingCycleRestart, true);
console.log('Sessão, retomada, confirmação, falha de gravação e rotação: OK');
