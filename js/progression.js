// O RPE de registros antigos vale 10 - RIR. Campo vazio não é falha (RIR 0).
function number(value) {
  if (typeof value === 'string' && value.trim()) value = Number(value);
  return Number.isFinite(value) ? value : null;
}

function reserve(set) {
  if (set.rir != null && set.rir !== '') {
    const rir = number(set.rir);
    return rir != null && rir >= 0 && rir <= 10 ? rir : null;
  }
  const rpe = number(set.rpe);
  return rpe > 0 && rpe <= 10 ? 10 - rpe : null;
}

function prescription(ex) {
  const reps = String(ex?.reps ?? '').replace(/\s/g, '').replace(/[–—]/g, '-');
  const plain = reps.match(/^(\d+)(?:-(\d+))?$/);
  const power = reps.match(/^1[×x](\d+)(?:-(\d+))?\+(\d+)[×x](\d+)(?:-(\d+))?$/i);
  const range = plain || power;
  if (!range) return null;
  const count = number(ex.workingSets ?? ex.sets ?? (power ? 1 + Number(power[3]) : 1));
  const min = Number(range[1]);
  const max = Number(range[2] ?? min);
  if (!Number.isInteger(count) || count < 1 || !min || max < min) return null;
  if (!power) return { count, max };
  const backoff = Number(power[4]);
  if (count !== 1 + Number(power[3]) || count < 2 || !backoff || Number(power[5] ?? backoff) < backoff) return null;
  return { count, max, backoff };
}

// A reserva é um piso: atingir o alvo com mais folga não exige forçar a falha.
function minimumReserve(ex, index, plan) {
  const parts = String(ex.effort || '').split(/[·;]/);
  const part = parts.find(text => {
    if (plan.backoff) return (index ? /back[- ]?off/i : /top\s*set/i).test(text);
    const series = text.match(/S(\d+)(?:\s*[-–—]\s*S?(\d+))?\s*:/i);
    return series && index + 1 >= Number(series[1]) && index + 1 <= Number(series[2] || series[1]);
  }) || (parts.length === 1 ? parts[0] : '');
  const target = part.match(/(\d+)(?:\s*[-–—]\s*\d+)?\s*RIR\b/i);
  if (target) return Number(target[1]);
  if (/^\s*(?:S[^:]+:\s*)?falha\b/i.test(part)) return 0;
  const rpe = index === plan.count - 1 ? ex.lastSetRpe ?? ex.earlySetRpe : ex.earlySetRpe;
  return reserve({ rpe }) ?? 1;
}

function working(sets) {
  return Array.isArray(sets) ? sets.filter(s => s && !s.warmup) : [];
}

function recorded(set, bodyweight) {
  const reps = number(set.reps);
  return set.done === true && Number.isInteger(reps) && reps > 0 && (bodyweight || number(set.kg) > 0);
}

export function suggestProgression(exercise, sets, increment = 2.5, unit = 'kg') {
  const plan = prescription(exercise);
  const rows = working(sets);
  const step = number(increment);
  if (!plan || exercise.bodyweight || rows.length !== plan.count || !(step > 0)) return null;
  const currentKg = number(rows[0].kg);
  const ready = rows.every((set, i) => {
    const backoff = i > 0 && plan.backoff;
    const rir = reserve(set);
    return recorded(set, false) && number(set.reps) >= (backoff || plan.max)
      && (backoff ? number(set.kg) < currentKg : number(set.kg) === currentKg)
      && rir !== null && rir >= minimumReserve(exercise, i, plan);
  });
  if (!ready) return null;
  const suggestedKg = Number((currentKg + step).toFixed(2));
  if (!Number.isFinite(suggestedKg) || suggestedKg <= currentKg) return null;
  const target = plan.backoff ? 'no top set' : 'nas séries válidas';
  const message = `Meta atingida. Tente ${suggestedKg.toLocaleString('pt-BR')} ${unit} ${target} na próxima sessão.`;
  return { message, suggestedKg, currentKg };
}

function summarize(entry, bodyweight) {
  const rows = working(entry.sets);
  const valid = rows.filter(set => recorded(set, bodyweight));
  if (!valid.length) return null;
  const loads = valid.map(set => bodyweight ? 0 : number(set.kg));
  const reserves = valid.map(reserve);
  return {
    date: entry.date,
    loads,
    maxKg: Math.max(...loads),
    totalReps: valid.reduce((sum, set) => sum + number(set.reps), 0),
    meanRir: reserves.includes(null) ? null : reserves.reduce((sum, r) => sum + r, 0) / valid.length,
    complete: valid.length === rows.length
  };
}

/** Recebe o histórico de um movimento em ordem cronológica (collectLogSessions). */
export function analyzeProgression(exercise, sessions, increment = 2.5, unit = 'kg') {
  const recent = [];
  let lastSets;
  for (let i = sessions.length - 1; i >= 0 && recent.length < 3; i--) {
    const summary = summarize(sessions[i], exercise.bodyweight);
    if (!summary) continue;
    if (!recent.length) lastSets = sessions[i].sets;
    recent.unshift(summary);
  }
  const plan = prescription(exercise);
  const [first, middle, last] = recent;
  const comparable = recent.length === 3 && recent.every(row =>
    row.complete && row.loads.length === plan?.count);
  const stagnant = comparable && recent.every(row =>
    row.totalReps === first.totalReps && row.loads.every((kg, i) => kg === first.loads[i]))
    && !(last.meanRir !== null && first.meanRir !== null && last.meanRir > first.meanRir);
  // Duas quedas seguidas, sem compensação por mais peso ou mais reps.
  // Também exigimos esforço alto nas duas sessões recentes para sinalizar fadiga.
  const decline = (a, b) => b.totalReps <= a.totalReps && b.loads.every((kg, i) => kg <= a.loads[i])
    && (b.totalReps < a.totalReps || b.maxKg < a.maxKg);
  const deload = comparable && decline(first, middle) && decline(middle, last)
    && [middle, last].every(row => row.meanRir !== null && row.meanRir <= 1);
  const suggestion = !deload && lastSets ? suggestProgression(exercise, lastSets, increment, unit) : null;
  return { recent, stagnant, deload, suggestion };
}
