import { DEFAULT_PROGRAM } from './defaults.js';

const SQUAT_ID = 'agachamento-livre-barra-alta-profundo';
const DEAD_ID = 'levantamento-terra-convencional';
const BENCH_ID = 'supino-reto-com-barra';
const WHY = 'Justificativa científica (acervo Jeff Nippard)';

function canonicalPowerDay() {
  const weeks = DEFAULT_PROGRAM?.weeks || {};
  return weeks['1']?.power || weeks[1]?.power || null;
}

function copyWhy(saved, canon) {
  const savedSec = (saved?.sections || []).find(sec => sec.heading === WHY);
  const canonSec = (canon?.sections || []).find(sec => sec.heading === WHY);
  if (!savedSec || !canonSec || savedSec.text === canonSec.text) return false;
  savedSec.text = canonSec.text;
  return true;
}

/** Puts deadlift before bench and squat on a saved Power day. Sets, reps and rest stay. */
export function syncPowerDays(plan) {
  const canonical = canonicalPowerDay();
  if (!plan?.weeks || !canonical?.exercises?.length) return false;
  let changed = false;
  for (const week of Object.values(plan.weeks)) {
    const day = week?.power;
    if (!day?.exercises) continue;
    if (syncOne(day, canonical)) changed = true;
  }
  return changed;
}

function syncOne(day, canonical) {
  let changed = false;
  if (canonical.focus && day.focus !== canonical.focus) {
    day.focus = canonical.focus;
    changed = true;
  }
  if (canonical.note && day.note !== canonical.note) {
    day.note = canonical.note;
    changed = true;
  }

  const order = canonical.exercises.map(ex => ex.id);
  const current = day.exercises.map(ex => ex.id);
  const sameIds = current.length === order.length && order.every(id => current.includes(id));
  if (sameIds && current.join('|') !== order.join('|')) {
    const byId = new Map(day.exercises.map(ex => [ex.id, ex]));
    day.exercises = order.map(id => byId.get(id));
    changed = true;
  } else {
    const squatAt = day.exercises.findIndex(ex => ex.id === SQUAT_ID);
    const deadAt = day.exercises.findIndex(ex => ex.id === DEAD_ID);
    if (squatAt >= 0 && deadAt >= 0 && squatAt < deadAt) {
      const tmp = day.exercises[squatAt];
      day.exercises[squatAt] = day.exercises[deadAt];
      day.exercises[deadAt] = tmp;
      changed = true;
    }
  }

  for (const id of [DEAD_ID, BENCH_ID, SQUAT_ID]) {
    const saved = day.exercises.find(ex => ex.id === id);
    const canon = canonical.exercises.find(ex => ex.id === id);
    if (copyWhy(saved, canon)) changed = true;
  }
  return changed;
}
