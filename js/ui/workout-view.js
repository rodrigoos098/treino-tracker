import { state } from '../store.js';
import { activeSession, formatDuration, getSessionDurationSec } from '../session.js';
import {
  getDraftKey, getRotation, resolveExerciseDisplay, shortWorkoutName, weeksTotal, workingSetsCount
} from '../plan.js';
import { esc, escAttr, pageHeader } from '../utils.js';
import { setsRepsLabel } from './exercise-details.js';
import { restartCardHtml } from './cycle.js';

export function orderedExercises(day) {
  const byId = new Map(day.exercises.map(ex => [ex.id, ex]));
  const ordered = [];
  for (const id of activeSession.order) {
    if (byId.has(id)) ordered.push(byId.get(id));
    byId.delete(id);
  }
  return ordered.concat([...byId.values()]);
}

function progress(day, ex) {
  const rows = state.draftSets[getDraftKey(day.id, ex.id)] || [];
  const done = rows.filter(row => row.done && !row.warmup && Number(row.reps) > 0).length;
  const total = workingSetsCount(ex);
  return { done, total, complete: done === total };
}

export function daySetProgress(day) {
  return day.exercises.reduce((sum, ex) => {
    const { done, total } = progress(day, ex);
    return { done: sum.done + done, total: sum.total + total };
  }, { done: 0, total: 0 });
}

function exerciseLabel(day, ex, index) {
  const { done, total, complete } = progress(day, ex);
  return `<span class="order-number">${complete ? '✓' : String(index + 1).padStart(2, '0')}</span>
    <span class="order-name">${esc(resolveExerciseDisplay(ex).name)}
      <small>${esc(setsRepsLabel(ex, total))} · ${esc(ex.rest || 'Descanso padrão')}${done ? ` · ${done}/${total} feitas` : ''}</small>
    </span>`;
}

const barbell = `<svg class="barbell" viewBox="0 0 150 120" fill="none" aria-hidden="true">
  <g transform="rotate(-34 75 60)">
    <path stroke="currentColor" stroke-width="8" d="M0 60h150"/>
    <path stroke="currentColor" stroke-width="15" stroke-linecap="round" d="M24 43v34m102-34v34M44 27v66m62-66v66"/>
    <path stroke="var(--bg)" stroke-width="2" d="M33 43v34m84-34v34"/>
  </g></svg>`;

export function workoutPreview(day) {
  const date = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  const chips = getRotation().map(id => `<button type="button" data-workout="${escAttr(id)}"
    aria-pressed="${day.id === id}" class="day-chip${day.id === id ? ' active' : ''}${id === state.cfg.currentDay ? ' current-day' : ''}">${esc(shortWorkoutName(id))}</button>`).join('');
  const { total } = daySetProgress(day);
  return `${pageHeader('Hoje', date)}${restartCardHtml()}
    <div class="day-picker training-days">${chips}</div>
    <section class="workout-hero">
      ${barbell}
      <div class="workout-kicker">Semana ${state.cfg.currentWeek}/${weeksTotal()} · ${day.optional ? 'Opcional' : 'Powerbuilding'}</div>
      <h2>${esc(day.short)}</h2>
      <p>${day.exercises.length} exercícios · ${total} séries${day.block ? ' · ' + esc(day.block) : ''}</p>
      <button type="button" class="btn btn-primary btn-block" id="start-session">Iniciar treino <span aria-hidden="true">→</span></button>
    </section>
    <div class="preview-title"><h2>Exercícios</h2>
      ${day.note ? '<button class="chip-btn" id="day-note">Sobre o treino</button>' : ''}</div>
    <div class="order-list">${day.exercises.map((ex, i) => `
      <button class="order-line" data-action="ex-details" data-ex="${escAttr(ex.id)}">
        ${exerciseLabel(day, ex, i)}<span aria-hidden="true">›</span>
      </button>`).join('')}</div>`;
}

function listItem(day, ex, i, length) {
  const complete = progress(day, ex).complete;
  const move = (delta, title, icon, disabled) => `<button type="button" class="icon-btn"
    data-move="${delta}" data-index="${i}" aria-label="${title} ${escAttr(ex.name)}" ${disabled ? 'disabled' : ''}>${icon}</button>`;
  return `<div class="order-item${complete ? ' complete' : ''}">
    <button class="order-line" data-focus="${escAttr(ex.id)}">${exerciseLabel(day, ex, i)}</button>
    ${move(-1, 'Subir', '↑', i === 0)}${move(1, 'Descer', '↓', i === length - 1)}
  </div>`;
}

export function sessionView(day, exerciseCard) {
  const exercises = orderedExercises(day);
  const index = Math.max(0, exercises.findIndex(ex => ex.id === activeSession.focus));
  const { done, total } = daySetProgress(day);
  const header = `<header class="live-header">
    <div class="live-title"><h1>${esc(day.short)}</h1><span class="session-timer" id="session-clock">${formatDuration(getSessionDurationSec())}</span></div>
    <div class="session-progress-label">${done} / ${total} séries</div>
    <progress aria-label="Séries concluídas" value="${done}" max="${total}"></progress>
  </header>`;
  const navButton = (i, label) => `<button class="chip-btn" ${exercises[i] ? `data-focus="${escAttr(exercises[i].id)}"` : 'disabled'}>${label}</button>`;
  const body = activeSession.list
    ? `<div class="preview-title"><h2>Treino completo</h2><button class="chip-btn" data-list>Voltar ao foco</button></div>
      <p class="subtitle">Toque para treinar ou use as setas para mudar a ordem só nesta sessão.</p>
      <div class="order-list">${exercises.map((ex, i) => listItem(day, ex, i, exercises.length)).join('')}</div>`
    : `<div class="focus-nav">${navButton(index - 1, '← Anterior')}
        <button class="chip-btn" data-list>Lista · ${index + 1}/${exercises.length}</button>
        ${navButton(index + 1, 'Próximo →')}</div>
      ${exerciseCard(day, exercises[index])}`;
  return `${header}${body}
    <div class="finish-dock"><button type="button" id="save-session" class="btn btn-block ${done === total ? 'btn-primary' : 'btn-secondary'}">Finalizar e salvar</button></div>`;
}
