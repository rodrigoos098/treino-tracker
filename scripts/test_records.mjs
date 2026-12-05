import { DEFAULT_PROGRAM } from '../js/defaults.js';
import { syncPowerDays } from '../js/power-order.js';
import {
  reconcileLogsAfterSessionRemoval, clearExercisePr, entryCountsForPr
} from '../js/performed.js';
import { notifyBucket as restBucket } from '../js/rest-notify.js';

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const plan = structuredClone(DEFAULT_PROGRAM);
const day = plan.weeks['1'].power;
const squatAt = day.exercises.findIndex(ex => ex.id === 'agachamento-livre-barra-alta-profundo');
const deadAt = day.exercises.findIndex(ex => ex.id === 'levantamento-terra-convencional');
const squat = day.exercises[squatAt];
const dead = day.exercises[deadAt];
day.exercises[squatAt] = dead;
day.exercises[deadAt] = squat;
day.focus = 'Agachamento · Supino · Terra · Militar · Barra Fixa';
day.note = 'Segue a ordem oficial do Powerlifting (Agachamento, Supino e Terra).';
const bench = day.exercises.find(ex => ex.id === 'supino-reto-com-barra');
const why = bench.sections.find(sec => sec.heading.startsWith('Justificativa'));
why.text = 'Posicioná-lo como o segundo levantamento (ordem oficial SBD).';
const legsFirst = plan.weeks['1'].legs.exercises[0].id;
const squatSets = squat.workingSets;
const squatRest = squat.restSeconds;

assert(syncPowerDays(plan) === true, 'sync changes old order');
assert(day.exercises[0].id === 'levantamento-terra-convencional', 'deadlift first');
assert(day.exercises[1].id === 'supino-reto-com-barra', 'bench stays between');
assert(day.exercises[2].id === 'agachamento-livre-barra-alta-profundo', 'squat third');
assert(day.exercises[3].id === 'desenvolvimento-militar-em-pe-com-barra', 'military stays');
assert(day.exercises[4].id === 'barra-fixa-com-peso-ou-peso-corporal', 'pull-up stays');
assert(squat.workingSets === squatSets && squat.restSeconds === squatRest, 'squat prescription kept');
assert(dead.restSeconds === 240 && dead.workingSets === 3, 'deadlift prescription kept');
assert(!day.note.includes('ordem oficial'), 'note dropped old order');
assert(day.focus.startsWith('Terra'), 'focus order');
assert(!why.text.includes('ordem oficial'), 'bench why updated');
assert(plan.weeks['1'].legs.exercises[0].id === legsFirst, 'legs untouched');
assert(plan.weeks['2'].push.exercises.length === DEFAULT_PROGRAM.weeks['2'].push.exercises.length, 'push untouched');
assert(syncPowerDays(plan) === false, 'sync is idempotent');

const logs = {
  'agachamento-livre-barra-alta-profundo': [
    { date: '2026-12-01', sets: [{ kg: 100, reps: 5 }], performedKey: 'agachamento-livre-barra-alta-profundo', loggedAt: 20 }
  ],
  'supino-reto-com-barra': [
    { date: '2026-12-01', sets: [{ kg: 80, reps: 5 }], performedKey: 'supino-reto-com-barra', loggedAt: 20 },
    { date: '2026-11-01', sets: [{ kg: 70, reps: 5 }], performedKey: 'supino-reto-com-barra', loggedAt: 5 }
  ]
};
const older = {
  id: 'old',
  date: '2026-12-01',
  endedAt: 10,
  exercises: [{
    id: 'agachamento-livre-barra-alta-profundo',
    name: 'Agachamento',
    performedKey: 'agachamento-livre-barra-alta-profundo',
    sets: [{ kg: 90, reps: 5 }]
  }]
};
const removed = {
  id: 'new',
  date: '2026-12-01',
  endedAt: 20,
  totalVolume: 900,
  exercises: [
    {
      id: 'agachamento-livre-barra-alta-profundo',
      name: 'Agachamento',
      performedKey: 'agachamento-livre-barra-alta-profundo',
      sets: [{ kg: 100, reps: 5 }]
    },
    {
      id: 'supino-reto-com-barra',
      name: 'Supino',
      performedKey: 'supino-reto-com-barra',
      sets: [{ kg: 80, reps: 5 }]
    }
  ]
};
assert(reconcileLogsAfterSessionRemoval(logs, [older], removed) === true, 'reconcile changes logs');
assert(logs['agachamento-livre-barra-alta-profundo'][0].sets[0].kg === 90, 'squat last load restored');
assert(logs['agachamento-livre-barra-alta-profundo'][0].loggedAt === 10, 'restored timestamp');
assert(!logs['supino-reto-com-barra'].some(e => e.date === '2026-12-01'), 'bench row from deleted session removed');
assert(logs['supino-reto-com-barra'].some(e => e.date === '2026-11-01' && e.sets[0].kg === 70), 'older bench day kept');

const only = {
  squat: [
    { date: '2026-12-03', sets: [{ kg: 110, reps: 3 }], performedKey: 'squat' },
    { date: '2026-12-01', sets: [{ kg: 100, reps: 5 }], performedKey: 'squat' }
  ]
};
reconcileLogsAfterSessionRemoval(only, [], {
  date: '2026-12-03',
  exercises: [{ id: 'squat', sets: [{ kg: 110, reps: 3 }], performedKey: 'squat' }]
});
assert(only.squat.length === 1 && only.squat[0].sets[0].kg === 100, 'deleting latest leaves previous load');

const cfg = {};
clearExercisePr(cfg, 'squat', 50);
assert(entryCountsForPr({ performedKey: 'squat', loggedAt: 1, slotId: 'squat' }, cfg) === false, 'old squat PR ignored');
assert(entryCountsForPr({ performedKey: 'bench', loggedAt: 1, slotId: 'bench' }, cfg) === true, 'other exercise PR kept');
assert(entryCountsForPr({ performedKey: 'squat', loggedAt: 60, slotId: 'squat' }, cfg) === true, 'new squat work counts');
assert(cfg.prResets.bench === undefined, 'reset map is per exercise');

assert(restBucket(64, 1) === 64, 'one second bucket');
assert(restBucket(64, 5) === 12, 'five second bucket');
assert(restBucket(9, 5) !== restBucket(4, 5), 'bucket changes inside the rest');

console.log('test_records ok');
