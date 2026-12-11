import { analyzePerformedSessions, entryCountsForPr, slugExerciseName } from './performed.js';
import { isRestDayId } from './plan.js';
import { todayISO } from './utils.js';

// A data salva já é local. Aritmética em UTC evita pular dias no horário de verão.
export function addDays(iso, days) {
  const date = new Date(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function weekStart(iso) {
  return addDays(iso, -((new Date(iso).getUTCDay() + 6) % 7));
}

export function monthStart(iso, offset = 0) {
  const date = new Date(iso);
  date.setUTCMonth(date.getUTCMonth() + offset, 1);
  return date.toISOString().slice(0, 10);
}

function validSets(sets) {
  return (sets || []).filter(s => s && !s.warmup && Number(s.reps) > 0);
}

// Uma série conta uma vez, pelo alvo principal do exercício. As substituições
// equivalentes herdam o grupo da posição original quando não há correspondência.
const MUSCLES = [
  [/^(crucifixo-inverso|elevacao-lateral|desenvolvimento|militar)/, 'Ombros'],
  [/^(supino|chest-press|crucifixo|bench)/, 'Peito'],
  [/^(remada|puxada|barra-fixa|chin-up)/, 'Costas'],
  [/^(levantamento-terra|terra|deadlift|stiff|rdl|cadeira-flexora|mesa-flexora)/, 'Posteriores'],
  [/^(agachamento|squat|cadeira-extensora|leg-press)/, 'Quadríceps'],
  [/^(abducao|elevacao-pelvica)/, 'Glúteos'],
  [/^(abdominal|elevacao-de-pernas)/, 'Abdômen'],
  [/^panturrilha/, 'Panturrilhas'],
  [/^triceps/, 'Tríceps'],
  [/^rosca-inversa/, 'Antebraços'],
  [/^rosca/, 'Bíceps'],
  [/^encolhimento/, 'Trapézio']
];

function muscleGroup(ex) {
  for (const key of [ex.performedKey, ex.id, slugExerciseName(ex.name)]) {
    const match = key && MUSCLES.find(([pattern]) => pattern.test(key));
    if (match) return match[1];
  }
  return 'Outros';
}

export function isRestSession(session) {
  return !!session.isRest || isRestDayId(session.dayId || session.workoutId);
}

export function sessionTotals(session) {
  let sets = 0, volume = 0;
  for (const ex of session.exercises || []) {
    for (const set of validSets(ex.sets)) {
      sets++;
      volume += (Number(set.kg) || 0) * Number(set.reps);
    }
  }
  return {
    sets: Number(session.totalSets ?? sets),
    volume: Number(session.totalVolume ?? volume)
  };
}

function weeklyMuscles(sessions) {
  const counts = new Map();
  for (const session of sessions) {
    let remaining = sessionTotals(session).sets;
    for (const ex of session.exercises || []) {
      const sets = validSets(ex.sets).length;
      if (!sets) continue;
      const group = muscleGroup(ex);
      counts.set(group, (counts.get(group) || 0) + sets);
      remaining -= sets;
    }
    if (remaining > 0) counts.set('Outros', (counts.get('Outros') || 0) + remaining);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

function emptyWeek() {
  return { days: new Set(), sessions: [], sets: 0, volume: 0 };
}

export function summarizeTraining(sessions, coreDays, today = todayISO()) {
  const start = weekStart(today);
  const weeks = new Map();
  const frequency = new Map();
  for (const session of sessions) {
    const { date } = session;
    if (!date || date > today || !Number.isFinite(Date.parse(date)) || isRestSession(session)) continue;
    const { sets, volume } = sessionTotals(session);
    // Uma anotação sem repetições não é treino. Sessões antigas podem não ter detalhes.
    if (!sets && !volume && (session.totalSets != null || session.exercises?.length)) continue;
    const monday = weekStart(date);
    if (!weeks.has(monday)) weeks.set(monday, emptyWeek());
    const week = weeks.get(monday);
    week.sessions.push(session);
    week.days.add(session.dayId || session.workoutId);
    week.sets += sets;
    week.volume += volume;
    frequency.set(date, (frequency.get(date) || 0) + 1);
  }
  const current = weeks.get(start) || emptyWeek();
  const previous = weeks.get(addDays(start, -7)) || emptyWeek();
  const completed = coreDays.filter(id => current.days.has(id)).length;
  const goalMet = monday => coreDays.length > 0 && coreDays.every(id => weeks.get(monday)?.days.has(id));
  // A semana em curso ainda pode atingir a meta: não quebra a sequência anterior.
  let cursor = goalMet(start) ? start : addDays(start, -7);
  let streak = 0;
  while (goalMet(cursor)) {
    streak++;
    cursor = addDays(cursor, -7);
  }
  return {
    start, current, previous, completed, streak, frequency,
    muscles: weeklyMuscles(current.sessions),
    volumeChange: previous.volume > 0 ? (current.volume / previous.volume - 1) * 100 : null
  };
}

const MAIN_LIFTS = new Map([
  ['levantamento-terra-convencional', 'Terra'],
  ['supino-reto-com-barra', 'Supino reto'],
  ['agachamento-livre-barra-alta-profundo', 'Agachamento'],
  ['desenvolvimento-militar-em-pe-com-barra', 'Militar'],
  ['barra-fixa-com-peso-ou-peso-corporal', 'Barra fixa'],
  ['stiff-rdl-com-barra', 'Stiff / RDL']
]);

// Mesma fonte dos gráficos individuais: apenas o movimento realizado, nunca
// uma cópia das séries das sessões, que podem ter sido corrigidas ou excluídas.
export function analyzeLifts(logs, exercises, cfg, today = todayISO()) {
  const byKey = new Map();
  for (const [slotId, entries] of Object.entries(logs)) {
    for (const entry of entries) {
      if (!entry?.date || entry.date > today) continue;
      const key = entry.performedKey || slotId;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push({ ...entry, slotId });
    }
  }
  const records = [];
  const trends = [];
  for (const ex of exercises) {
    const entries = byKey.get(ex.id);
    if (!entries) continue;
    entries.sort((a, b) => a.date.localeCompare(b.date) || (a.loggedAt || 0) - (b.loggedAt || 0));
    const series = [];
    const best = new Map();
    for (const entry of entries) {
      const sets = validSets(entry.sets);
      if (!sets.length) continue;
      const metrics = analyzePerformedSessions([{ sets }], ex.bodyweight);
      if (MAIN_LIFTS.has(ex.id) && metrics.bestE1RM > 0) series.push(metrics.bestE1RM);
      if (!entryCountsForPr(entry, cfg)) continue;
      const values = ex.bodyweight
        ? { maxReps: metrics.bestReps, totalReps: metrics.bestTotalReps }
        : { maxKg: metrics.bestKg, e1rm: metrics.bestE1RM, volume: metrics.bestVol };
      for (const [metric, value] of Object.entries(values)) {
        if (value > (best.get(metric)?.value || 0)) {
          best.set(metric, { metric, value, date: entry.date, loggedAt: entry.loggedAt || 0 });
        }
      }
    }
    if (series.length) {
      trends.push({ id: ex.id, name: MAIN_LIFTS.get(ex.id), series: series.slice(-8) });
    }
    // Apenas o recorde vigente mais recente de cada movimento; empates não renovam a data.
    const latest = [...best.values()].sort(newestFirst)[0];
    if (latest) records.push({ ...latest, id: ex.id, name: ex.name });
  }
  return { records: records.sort(newestFirst).slice(0, 4), trends };
}

function newestFirst(a, b) {
  return b.date.localeCompare(a.date) || b.loggedAt - a.loggedAt;
}
