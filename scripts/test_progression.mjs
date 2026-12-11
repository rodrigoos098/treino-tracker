import assert from 'node:assert/strict';
import { DEFAULT_PROGRAM } from '../js/defaults.js';
import { analyzeProgression, suggestProgression } from '../js/progression.js';
import { KEYS, state } from '../js/store.js';
import { bindProgression, incrementFor, progressionPanel } from '../js/ui/progression.js';

const week = DEFAULT_PROGRAM.weeks['1'];
const [curl, hack, stiff] = week.legs.exercises;
const [deadlift, bench, squat, press, pullup] = week.power.exercises;
const set = (kg, reps, rir) => ({ kg, reps, rir, done: true });
const warmup = { warmup: true, reps: 3, kg: 200 };
const first = set(25, 12, 1);
const final = { done: true, kg: '25', reps: '12', rpe: '10' };
const completed = [warmup, first, final];

assert.equal(suggestProgression(curl, completed).suggestedKg, 27.5);
const custom = suggestProgression(curl, completed, 1.25, 'lb');
assert.equal(custom.currentKg, 25);
assert.equal(custom.suggestedKg, 26.25);
assert.match(custom.message, /26,25 lb/);
assert.equal(suggestProgression({ ...curl, bodyweight: true }, completed), null);
assert.equal(suggestProgression({ ...curl, reps: 'livre' }, completed), null);
for (const step of [0, -2, Infinity, 'abc']) {
  assert.equal(suggestProgression(curl, completed, step), null);
}
assert.equal(suggestProgression(curl, [warmup, first]), null);
for (const change of [
  { done: false }, { done: undefined }, { reps: '' }, { reps: 11 }, { reps: 12.5 },
  { kg: 0 }, { kg: 20 }, { kg: Infinity }, { rpe: '' }, { rpe: 0 }, { rpe: 11 },
  { rir: -1 }, { rir: 11 }, { rir: 'abc' }
]) {
  assert.equal(suggestProgression(curl, [first, { ...final, ...change }]), null, JSON.stringify(change));
}
assert.equal(suggestProgression(curl, [{ ...first, rir: 0, rpe: 8 }, final]), null, 'RIR explícito prevalece');
assert.ok(suggestProgression(hack, [first, final]), '0–1 RIR na última');
assert.equal(suggestProgression(stiff, [first, final]), null, 'S1–S2 exigem reserva');
assert.ok(suggestProgression({ sets: 1, reps: '8', lastSetRpe: 8 }, [set(10, 8, 2)]));
assert.equal(suggestProgression({ sets: 1, reps: '8', lastSetRpe: 8 }, [set(10, 8, 1)]), null);
assert.equal(suggestProgression(pullup, [first, final, final]), null, 'S2 da barra fixa exige 1 RIR');
assert.ok(suggestProgression(pullup, [first, first, final]));

// Power: o top set guia a progressão; os dois back-offs precisam cumprir a faixa e o esforço.
const top = set(100, 5, 2);
const back = set(90, 5, 2);
const power = [warmup, top, back, back];
assert.equal(suggestProgression(bench, power).suggestedKg, 102.5);
assert.ok(suggestProgression(deadlift, power));
assert.equal(suggestProgression(deadlift, [set(100, 5, 1), back, back]), null);
assert.equal(suggestProgression(bench, [top]), null);
assert.equal(suggestProgression(bench, [set(100, 4, 2), back, back]), null);
for (const change of [{ done: false }, { reps: 4 }, { kg: 0 }, { kg: 100 }, { rir: 0 }, { rir: '' }]) {
  assert.equal(suggestProgression(bench, [top, back, { ...back, ...change }]), null);
}
assert.equal(suggestProgression(squat, [top, back, set(90, 6, 1)]), null);
assert.ok(suggestProgression(bench, [top, back, set(90, 6, 1)]));
assert.equal(suggestProgression(press, power), null);
assert.ok(suggestProgression(press, [set(50, 6, 2), set(45, 6, 1), set(45, 7, 1)]));

const log = (day, kg, reps, rir = 1) => ({
  date: `2026-12-0${day}`, sets: [warmup, set(kg, reps, rir), set(kg, reps, rir)]
});
const plateau = [log(1, 15, 8), log(2, 25, 10), log(3, 25, 10), log(4, 25, 10)];
const frozen = structuredClone(plateau);
const analysis = analyzeProgression(curl, [...plateau, { sets: [warmup] }, { sets: [] }]);
assert.deepEqual(plateau, frozen);
assert.equal(analysis.stagnant, true);
assert.equal(analysis.deload, false);
assert.equal(analysis.suggestion, null);
assert.deepEqual(analysis.recent.map(row => row.totalReps), [20, 20, 20]);
assert.equal(analysis.recent[0].date, '2026-12-02');
assert.equal(analyzeProgression(curl, plateau.slice(-2)).stagnant, false);
assert.equal(analyzeProgression(curl, [{ sets: completed }], 1.25).suggestion.suggestedKg, 26.25);
assert.equal(analyzeProgression(curl, [{ sets: completed }]).recent[0].meanRir, 0.5);
const drop = [log(1, 25, 12), log(2, 25, 11), log(3, 25, 10)];
assert.equal(analyzeProgression(curl, drop).deload, true);
for (const last of [log(3, 26, 10), log(3, 25, 10, 2), log(3, 25, 10, null), { sets: [first] }]) {
  assert.equal(analyzeProgression(curl, [...drop.slice(0, 2), last]).deload, false);
}

state.plan = DEFAULT_PROGRAM;
state.logs = { [curl.id]: drop };
assert.match(progressionPanel(curl), /Possível deload/);
assert.match(progressionPanel(curl), /-2 reps no total/);
assert.doesNotMatch(progressionPanel({ ...curl, bodyweight: true }), /<select/);
state.substituteChoice[curl.id] = 0;
assert.doesNotMatch(progressionPanel(curl), /Possível deload/);
const key = 'mesa-flexora-deitada';
state.logs.outro = plateau.map(entry => ({ ...entry, performedKey: key }));
assert.match(progressionPanel(curl), /Estagnação/);

// Simula os dois destinos de saveCfg para testar o listener delegado sem navegador.
let saved;
globalThis.localStorage = { setItem(k, v) { if (k === KEYS.cfg) saved = JSON.parse(v); } };
const success = result => {
  const req = { result };
  queueMicrotask(() => req.onsuccess());
  return req;
};
globalThis.indexedDB = { open: () => success({
  transaction: () => ({ objectStore: () => ({ put: () => success() }) })
}) };
globalThis.document = { documentElement: { setAttribute() {} } };
const listeners = {};
const root = { dataset: {}, addEventListener(type, fn) {
  assert.ok(!listeners[type], 'listener duplicado');
  listeners[type] = fn;
} };
let renders = 0;
bindProgression(root, () => renders++);
bindProgression(root, () => renders++);
const change = value => listeners.change({ target: { value, dataset: { progressStep: key } } });
await change('-1');
assert.equal(renders, 0);
listeners.toggle({ target: { open: true, dataset: { progression: key } } });
await change('1.25');
assert.equal(renders, 1);
assert.equal(saved.increments[key], 1.25);
assert.equal(incrementFor(curl), 1.25);
assert.match(progressionPanel(curl), /data-progression="mesa-flexora-deitada" open/);
state.substituteChoice[curl.id] = null;
assert.equal(incrementFor(curl), 2.5);
console.log('Progressão, histórico e incremento por exercício: OK');
