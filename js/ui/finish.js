import { state, clearActiveDraft, commitWorkout } from '../store.js';
import { currentPerformed, getDraftKey, nextPosition } from '../plan.js';
import {
  activeSession, buildSessionRecord, detectPRs, endSession, formatDuration
} from '../session.js';
import { openModal, closeModal, esc, formatDate, lightHaptic, toast } from '../utils.js';
import { daySetProgress, orderedExercises } from './workout-view.js';
import { incrementFor } from './progression.js';
import { suggestProgression } from '../progression.js';

const number = value => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 });

function previousComparison(record) {
  const previous = state.sessions.find(s => s.id !== record.id && !s.isRest &&
    (s.dayId || s.workoutId) === record.dayId);
  if (!previous) return '<p class="subtitle">Primeiro registro deste treino.</p>';
  const diff = record.totalVolume - (previous.totalVolume || 0);
  const seconds = record.durationSec - (previous.durationSec ?? (previous.durationMin || 0) * 60);
  return `<p class="subtitle">Em relação a ${formatDate(previous.date)}:
    ${diff > 0 ? '+' : ''}${number(diff)} ${esc(state.cfg.unit)} ·
    ${seconds < 0 ? '−' : '+'}${formatDuration(Math.abs(seconds))} de duração.</p>`;
}

export function snapshotExercise(day, ex) {
  const performed = currentPerformed(ex);
  const sets = state.draftSets[getDraftKey(day.id, ex.id)]
    .filter(s => !s.warmup && (s.done || s.note?.trim()))
    .map(s => ({
      reps: s.done ? Number(s.reps) : 0,
      kg: ex.bodyweight || !s.done ? undefined : Number(s.kg || 0),
      done: !!s.done,
      warmup: false,
      rpe: s.rpe !== '' && s.rpe != null ? Number(s.rpe) : undefined,
      note: s.note?.trim() || undefined
    }));
  return {
    id: ex.id, name: performed.name, performedKey: performed.key,
    substituteIndex: performed.substituteIndex, sets,
    exerciseNote: state.exerciseNotes[ex.id]?.trim() || undefined
  };
}

function buildResult(day) {
  const exercises = [];
  const logs = { ...state.logs };
  const cfg = { ...state.cfg, lastWorkoutId: day.id };
  if (day.id === state.cfg.currentDay) Object.assign(cfg, nextPosition());
  const hits = [];
  const suggestions = [];
  const endedAt = Date.now();
  const record = buildSessionRecord({
    workoutId: day.id, dayId: day.id, week: day.week,
    workoutName: `S${day.week} · ${day.short || day.name}`,
    startedAt: activeSession.startedAt, endedAt,
    exercises: orderedExercises(day).map(ex => {
      const snapshot = snapshotExercise(day, ex);
      const { sets, name, performedKey, substituteIndex, exerciseNote } = snapshot;
      if (!sets.length && !exerciseNote) return null;
      const prs = detectPRs(ex.id, sets, performedKey);
      if (prs.length) hits.push({ name, prs });
      const hint = suggestProgression(ex, sets, incrementFor(ex), cfg.unit);
      if (hint) suggestions.push(`${name}: ${number(hint.suggestedKg)} ${cfg.unit}`);
      exercises.push({ id: ex.id, sets, performedName: name, performedKey, substituteIndex, exerciseNote });
      return snapshot;
    }).filter(Boolean)
  });
  for (const { id, ...entry } of exercises) {
    // Logs retain the latest entry per movement slot/date; sessions keep each snapshot.
    logs[id] = (logs[id] || []).filter(s => s.date !== record.date);
    logs[id].push({ ...entry, date: record.date, loggedAt: endedAt });
  }
  return { record, cfg, logs, hits, suggestions };
}

function resetDraft() {
  clearActiveDraft();
  state.draftSets = {};
  state.exerciseNotes = {};
  state.substituteChoice = {};
  state.selectedWorkout = state.browseDay = state.cfg.currentDay;
  state.browseWeek = state.cfg.currentWeek;
  window.scrollTo(0, 0);
}

async function finish(day, onRenderAll, showRecap) {
  const result = buildResult(day);
  const { record, cfg, logs } = result;
  const sessions = [record, ...state.sessions].slice(0, 200);
  try {
    await commitWorkout(logs, sessions, cfg);
  } catch {
    toast('Falha ao salvar. Seu treino continua aberto.');
    return;
  }
  await endSession();
  Object.assign(state, { logs, cfg, sessions });
  resetDraft();
  onRenderAll();
  if (cfg.vibrate) lightHaptic();
  const summary = `<div class="recap-stats">
    <div><strong>${formatDuration(record.durationSec)}</strong>Duração</div>
    <div><strong>${record.totalSets}</strong>Séries</div>
    <div><strong>${number(record.totalVolume)}</strong>Volume (${esc(cfg.unit)})</div>
    </div>${previousComparison(record)}
    ${result.suggestions.length ? `<div class="progress-hint">Próximas cargas<br>${result.suggestions.map(esc).join('<br>')}</div>` : ''}`;
  showRecap(result.hits, summary);
}

let saving = false;

export function reviewWorkout(day, onRenderAll, showRecap) {
  if (saving || !activeSession.startedAt || day.id !== activeSession.workoutId) return;
  const { done, total } = daySetProgress(day);
  const pending = day.exercises.some(ex => state.draftSets[getDraftKey(day.id, ex.id)]
    .some(s => !s.done && Number(s.reps) > 0));
  openModal(`<h3>Finalizar ${esc(day.short)}?</h3>
    <p class="subtitle">${done} de ${total} séries concluídas. ${pending ? 'Há repetições sem confirmação. ' : ''}Só as séries marcadas com ✓ entram no volume e nos recordes.</p>
    <div class="finish-options">
      ${done ? `<button class="btn btn-primary" id="confirm-save">${done < total ? 'Salvar treino parcial' : 'Salvar treino'}</button>` : ''}
      <button class="btn btn-secondary" id="continue-session">Continuar treinando</button>
      <button class="btn btn-danger" id="discard-session">Descartar treino</button>
    </div>`);
  document.getElementById('continue-session').onclick = closeModal;
  document.getElementById('discard-session').onclick = () => {
    openModal(`<h3>Descartar a sessão?</h3><p class="subtitle">As séries e notas deste treino serão perdidas. O histórico não muda.</p>
      <div class="finish-options"><button class="btn btn-danger" id="confirm-discard">Sim, descartar</button>
      <button class="btn btn-secondary" id="cancel-discard">Cancelar</button></div>`);
    document.getElementById('cancel-discard').onclick = closeModal;
    document.getElementById('confirm-discard').onclick = async () => {
      closeModal();
      await endSession();
      resetDraft();
      onRenderAll();
    };
  };
  const save = document.getElementById('confirm-save');
  if (save) save.onclick = async () => {
    if (saving) return;
    saving = true;
    closeModal();
    try {
      await finish(day, onRenderAll, showRecap);
    } finally {
      saving = false;
    }
  };
}
