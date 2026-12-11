import assert from 'node:assert/strict';
import { addDays, weekStart, monthStart, summarizeTraining, analyzeLifts } from '../js/analytics.js';
import { clearExercisePr, reconcileLogsAfterSessionRemoval } from '../js/performed.js';
import { DEFAULT_PROGRAM } from '../js/defaults.js';

const core = ['legs', 'push', 'pull', 'power'];
const today = '2026-01-04'; // domingo
const start = weekStart(today);
assert.equal(start, '2025-12-29');
assert.equal(weekStart(start), start);
assert.equal(monthStart('2025-12-31', 1), '2026-01-01');
assert.equal(monthStart('2026-01-31', -1), '2025-12-01');
assert.equal(addDays(monthStart('2024-01-31', 2), -1), '2024-02-29');
assert.equal(addDays('2025-03-09', 1), '2025-03-10');

const weekly = sessions => summarizeTraining(sessions, core, today);
const fullWeek = monday => core.map((workoutId, i) => ({
  workoutId, date: addDays(monday, i), totalVolume: 100, totalSets: 1
}));
const empty = weekly([]);
assert.equal(empty.streak, 0);
assert.equal(empty.volumeChange, null);
assert.equal(empty.completed, 0);
assert.deepEqual(empty.muscles, []);

const previous = fullWeek(addDays(start, -7));
const sessions = [
  ...fullWeek(addDays(start, -28)), // não cruza a semana sem registros
  ...fullWeek(addDays(start, -14)),
  ...previous,
  ...fullWeek(start).slice(0, 3),
  { date: start, dayId: 'legs', totalSets: 1, totalVolume: 50 },
  { date: today, dayId: 'arms', totalSets: 1, totalVolume: 150 },
  { date: today, dayId: 'power', totalSets: 0, exercises: [{ sets: [{ reps: 0, note: 'nota' }] }] },
  { date: today, dayId: 'power', isRest: true, totalSets: 2, totalVolume: 900 },
  { date: today, workoutId: 'rest-qui', totalVolume: 800 },
  { date: '2026-01-05', dayId: 'power', totalVolume: 800 }
];
const partial = weekly(sessions);
assert.equal(partial.streak, 2, 'a semana ainda aberta não encerra a sequência');
assert.equal(partial.completed, 3, 'repetição e Arms não substituem o Power');
assert.equal(partial.frequency.get(start), 2);
assert.equal(partial.frequency.get(today), 1);
assert.equal(partial.current.volume, 500);
assert.equal(partial.previous.volume, 400);
assert.equal(partial.volumeChange, 25);
assert.equal(partial.current.sets, 5);
assert.deepEqual(partial.muscles, [['Outros', 5]]);
assert.equal(weekly([...sessions, { date: today, workoutId: 'power' }]).streak, 3);
assert.equal(weekly([...previous, ...fullWeek(start)]).streak, 2);
assert.equal(weekly(fullWeek(addDays(start, -14))).streak, 0);
assert.equal(summarizeTraining(sessions, core, '2026-01-05').streak, 0);

const bench = 'supino-reto-com-barra';
const sets = [
  { kg: 10, reps: 5, warmup: true }, { kg: 120, reps: 0, note: 'Teste' },
  { kg: 60, reps: 5 }, { kg: 50, reps: 4 }
];
const session = { date: start, dayId: 'power', exercises: [
  { id: bench, sets },
  { id: 'levantamento-terra-convencional', performedKey: 'terra-sumo', sets: [{ kg: 100, reps: 1 }] },
  { id: 'barra-fixa-com-peso-ou-peso-corporal', sets: [{ reps: 10 }] },
  { id: 'cadeira-flexora-sentada', performedKey: 'nordic-curl', sets: [{ reps: 5 }] }
] };
const { muscles, current } = weekly([session]);
assert.equal(current.volume, 600);
assert.equal(current.sets, 5);
assert.deepEqual(Object.fromEntries(muscles), { Peito: 2, Costas: 1, Posteriores: 2 });
const program = Object.values(DEFAULT_PROGRAM.weeks[1])
  .flatMap(day => day.exercises.map(ex => ({ id: ex.id, sets: [{ reps: 1 }] })));
const groups = weekly([{ date: today, exercises: program }]).muscles;
assert.ok(!groups.some(([name]) => name === 'Outros'), 'plano inteiro com grupo principal');
assert.equal(groups.reduce((sum, [, count]) => sum + count, 0), program.length);

const exercises = [
  { id: bench, name: 'Supino' }, { id: 'paralelas', name: 'Paralelas', bodyweight: true }
];
const logs = {
  [bench]: [
    { date: today, sets: [{ kg: 60, reps: 5 }], loggedAt: 30 },
    { date: start, sets },
    { date: '2025-12-30', sets: [{ kg: 200, reps: 10, warmup: true }] },
    { date: '2026-01-02', sets: [{ reps: 7 }], performedKey: 'paralelas', loggedAt: 20 },
    { date: '2026-01-06', sets: [{ kg: 500, reps: 5 }] }
  ],
  outro: [{ date: '2026-01-01', performedKey: bench, sets: [{ kg: 40, reps: 3 }], loggedAt: 10 }]
};
const cfg = {};
const lifts = () => analyzeLifts(logs, exercises, cfg, today);
const initial = lifts();
assert.deepEqual(initial.trends[0].series, [70, 44, 70]);
assert.equal(initial.records[0].id, 'paralelas');
assert.equal(initial.records[0].value, 7);
assert.equal(initial.records[1].date, start, 'empate e série sem reps não criam recorde');
assert.equal(initial.records[1].value, 60);
clearExercisePr(cfg, bench, 10);
assert.equal(lifts().records[0].date, today, 'primeira sessão elegível após exclusão');
clearExercisePr(cfg, bench, 30);
assert.deepEqual(lifts().records.map(r => r.id), ['paralelas']);
assert.deepEqual(lifts().trends, initial.trends, 'o reset não remove a tendência');
reconcileLogsAfterSessionRemoval(logs, [], {
  date: '2026-01-02', exercises: [{ id: bench, sets: [{ reps: 7 }] }]
});
assert.deepEqual(lifts().records, []);

console.log('test_analytics ok');
