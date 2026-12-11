import { state, saveCfg, saveActiveDraft } from '../store.js';
import {
  getWorkoutPlan, getDraftKey, initDraftForDay, workingSetsCount,
  restartCycle, resolveExerciseDisplay, currentPerformed, lastPerformedLabel,
  isDraftUntouched, seedDraftFromLast, getLastWorkingSets, previousExerciseNote
} from '../plan.js';
import {
  activeSession, startSession, getSessionDurationSec, formatDuration,
  startRestTimer, skipRest, syncRestToast, restSecondsForExercise, getActiveSessionSnapshot
} from '../session.js';
import {
  esc, escAttr, ICON_HISTORY, toast, lightHaptic,
  formatDate, openModal, closeModal, calcWarmupRamp, calcPlatesPerSide
} from '../utils.js';
import { setsRepsLabel, showExerciseDetails, substituteOptionLabel } from './exercise-details.js';
import { workingSets } from '../performed.js';
import { getExerciseStats } from '../charts.js';
import { confirmClearExercisePr } from './pr-actions.js';
import { bindRestToastDrag } from './rest-overlay.js';
import { orderedExercises, sessionView, workoutPreview } from './workout-view.js';
import { reviewWorkout } from './finish.js';
import { suggestProgression } from '../progression.js';
import { bindProgression, incrementFor, progressionPanel } from './progression.js';

function unit() { return state.cfg.unit || 'kg'; }

function hapticIfEnabled() {
  if (state.cfg.vibrate) lightHaptic();
}

function persistDraft() {
  saveActiveDraft(getActiveSessionSnapshot());
}

function ensureSessionClock() {
  if (!activeSession.startedAt) {
    clearInterval(window.__sessionClock);
    window.__sessionClock = null;
    return;
  }
  if (window.__sessionClock) return;
  window.__sessionClock = setInterval(() => {
    const clock = document.getElementById('session-clock');
    if (clock && activeSession.startedAt) clock.textContent = formatDuration(getSessionDurationSec());
  }, 1000);
}

function setRowEl(key, setIdx) {
  const sel = '#screen-hoje .set-row-v2[data-key="' + CSS.escape(key) + '"][data-set="' + setIdx + '"]';
  return document.querySelector(sel);
}

function paintCopiedSet(key, setIdx, rowData) {
  const row = setRowEl(key, setIdx);
  if (!row || !rowData) return;
  row.querySelectorAll('input[data-field]').forEach(input => {
    const field = input.dataset.field;
    if (field !== 'kg' && field !== 'reps' && field !== 'note') return;
    const value = rowData[field];
    input.value = value == null ? '' : String(value);
  });
  const rpe = rowData.rpe === '' || rowData.rpe == null ? null : Number(rowData.rpe);
  row.querySelectorAll('.rir-pill').forEach(btn => {
    const on = rpe != null && !Number.isNaN(rpe) && Number(btn.dataset.rpe) === rpe;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function refreshProgressionHint(ex, key) {
  if (!ex) return;
  const card = document.querySelector('#screen-hoje .card[data-exercise="' + CSS.escape(ex.id) + '"]');
  if (!card) return;
  const draft = (state.draftSets[key] || []).filter(s => !s.warmup);
  const html = progressionHint(ex, draft);
  const existing = card.querySelector('.progress-hint');
  if (!html) {
    if (existing) existing.remove();
    return;
  }
  if (existing) existing.outerHTML = html;
  else card.insertAdjacentHTML('beforeend', html);
}

function ensureDraftSet(key, idx) {
  if (!state.draftSets[key]) state.draftSets[key] = [];
  if (!state.draftSets[key][idx]) {
    state.draftSets[key][idx] = { reps: '', kg: '', done: false, warmup: false, rpe: '', note: '' };
  }
  return state.draftSets[key][idx];
}

const ICON_CHEVRON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><polyline points="9 18 15 12 9 6"/></svg>';

function compareLine(ex) {
  const stats = getExerciseStats(currentPerformed(ex).key);
  if (!stats) return 'Sem histórico';
  if (!stats.hasPr) return stats.prCleared ? 'Sem recorde (apagado)' : 'Sem recorde';
  if (stats.bodyweight) {
    return 'Melhor: ' + stats.bestReps + ' reps';
  }
  const set = stats.bestSet;
  if (set && set.reps) {
    return 'Melhor: ' + set.kg + unit() + ' × ' + set.reps + ' · e1RM ' + Math.round(set.e1rm) + unit();
  }
  return 'Melhor: ' + stats.bestKg + unit() + ' · e1RM ' + Math.round(stats.bestE1RM) + unit();
}

function formatCompareSets(sets, highlightIndex, bodyweight) {
  return workingSets(sets).map((s, i) => {
    const parts = ['#' + (i + 1)];
    if (!bodyweight && s.kg != null && s.kg !== '') parts.push(s.kg + unit());
    parts.push((s.reps || 0) + ' reps');
    if (s.rpe != null && s.rpe !== '') parts.push('RIR ' + (10 - Number(s.rpe)));
    if (s.note) parts.push('· ' + s.note);
    return '<div class="compare-set' + (i === highlightIndex ? ' is-pr' : '') + '">' +
      esc(parts.join(' · ')) +
      (i === highlightIndex ? ' <span class="badge accent">PR</span>' : '') +
      '</div>';
  }).join('');
}

function compareBlock(title, session, highlightIndex, bodyweight) {
  if (!session) return '';
  return '<div class="compare-block">' +
    '<div class="compare-block-kicker">' + esc(title) + '</div>' +
    '<div class="compare-block-date">' + formatDate(session.date) + '</div>' +
    (formatCompareSets(session.sets, highlightIndex, bodyweight) ||
      '<div class="exercise-meta">Sem séries</div>') +
    '</div>';
}

const ICON_TROPHY = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><path d="M8 21h8"/><path d="M12 17v4"/><path d="M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M17 6h2a2 2 0 0 1 0 4h-2"/><path d="M7 6H5a2 2 0 0 0 0 4h2"/></svg>';

function showRecap(hits, summary) {
  const total = hits.reduce((n, h) => n + h.prs.length, 0);
  const subtitle = total === 0 ? 'Sessão registrada no histórico' :
    total === 1 ? '1 recorde batido nesta sessão' : total + ' recordes batidos nesta sessão';
  const cards = hits.map(hit => {
    const rows = hit.prs.map(pr => {
      const prev = pr.previousDisplay
        ? '<span class="pr-recap-prev">' + esc(pr.previousDisplay) + '</span><span class="pr-recap-arrow">→</span>'
        : '';
      return '<div class="pr-recap-row">' +
        '<span class="pr-recap-name">' + esc(pr.name) + '</span>' +
        '<span class="pr-recap-values">' + prev +
          '<span class="pr-recap-new">' + esc(pr.display) + '</span></span></div>';
    }).join('');
    return '<div class="pr-recap-card">' +
      '<div class="pr-recap-ex">' + esc(hit.name) + '</div>' + rows +
      '</div>';
  }).join('');
  openModal(
    '<div class="pr-recap">' +
      '<div class="pr-recap-hero">' +
        '<div class="pr-recap-icon" aria-hidden="true">' + ICON_TROPHY + '</div>' +
        '<h3>Treino salvo</h3>' +
        '<p class="subtitle">' + esc(subtitle) + '</p>' +
      '</div>' +
      summary + cards +
      '<button class="btn btn-primary btn-block" id="pr-recap-close" style="margin-top:8px">Continuar</button>' +
    '</div>'
  );
  const closeBtn = document.getElementById('pr-recap-close');
  if (closeBtn) closeBtn.onclick = closeModal;
}

function showCompareModal(ex, onRenderAll) {
  const performed = currentPerformed(ex);
  const stats = getExerciseStats(performed.key);
  if (!stats) return;
  const same = stats.bestSession?.date && stats.bestSession.date === stats.lastSession?.date;
  const lastTitle = same ? 'Última sessão (também é a melhor)' : 'Última sessão';
  const clearedNote = !stats.hasPr && stats.prCleared
    ? '<p class="subtitle" style="margin-bottom:12px">Recorde apagado. A próxima sessão define um novo. A última carga continua abaixo.</p>'
    : '';
  const clearBtn = stats.hasPr
    ? '<button type="button" class="btn btn-danger btn-block" id="compare-clear-pr" style="margin-top:12px">Apagar recorde</button>'
    : '';
  openModal(
    '<h3>' + esc(performed.name) + '</h3>' +
    '<p class="subtitle" style="margin-bottom:12px">Melhor sessão vs última sessão</p>' +
    clearedNote +
    (stats.hasPr
      ? compareBlock('Melhor sessão', stats.bestSession, stats.bestSet?.index ?? -1, stats.bodyweight)
      : '<div class="compare-block"><div class="compare-block-kicker">Melhor sessão</div><div class="exercise-meta">Sem recorde</div></div>') +
    compareBlock(lastTitle, stats.lastSession, same ? (stats.bestSet?.index ?? -1) : -1, stats.bodyweight) +
    clearBtn +
    '<button type="button" class="btn btn-secondary btn-block" id="compare-close" style="margin-top:8px">Fechar</button>'
  );
  const closeBtn = document.getElementById('compare-close');
  if (closeBtn) closeBtn.onclick = closeModal;
  const clear = document.getElementById('compare-clear-pr');
  if (clear) {
    clear.onclick = () => confirmClearExercisePr(performed.key, performed.name, () => {
      if (onRenderAll) onRenderAll();
    });
  }
}

function progressionHint(ex, draft) {
  const hint = suggestProgression(ex, draft || [], incrementFor(ex), unit());
  if (!hint) return '';
  return '<div class="progress-hint">' + esc(hint.message) + '</div>';
}

function renderStepper(key, setIdx, field, value, step, bodyweight, placeholder) {
  if (bodyweight && field === 'kg') return '';
  const label = field === 'kg' ? 'Carga (' + unit() + ')' : 'Reps';
  const attrs = `data-key="${escAttr(key)}" data-set="${setIdx}" data-field="${field}"`;
  return `<div class="field"><label>${esc(label)}</label><div class="stepper">
    <button type="button" data-step="-1" ${attrs} data-stepval="${step}" aria-label="Diminuir ${escAttr(label)}">−</button>
    <input type="number" aria-label="${escAttr(label)} da série ${setIdx + 1}" inputmode="${field === 'kg' ? 'decimal' : 'numeric'}"
      step="${field === 'kg' ? 'any' : '1'}" min="0" ${attrs} value="${escAttr(value)}" placeholder="${escAttr(placeholder || '0')}">
    <button type="button" data-step="1" ${attrs} data-stepval="${step}" aria-label="Aumentar ${escAttr(label)}">+</button>
  </div></div>`;
}

function prevSetLabel(ex, prev) {
  if (!prev) return '';
  const reps = prev.reps === '' || prev.reps == null ? '' : String(prev.reps);
  if (!reps) return '';
  if (ex.bodyweight || prev.kg === '' || prev.kg == null) return 'Ant.: ' + reps + ' reps';
  return 'Ant.: ' + prev.kg + unit() + ' × ' + reps;
}

const RIR_PILLS = [
  { rpe: 10, label: 'Falha' },
  { rpe: 9, label: '1 RIR' },
  { rpe: 8, label: '2 RIR' },
  { rpe: 7, label: '3 RIR' }
];

function renderRirPills(key, setIdx, rpe) {
  const current = rpe === '' || rpe == null || Number(rpe) === 0 ? null : Number(rpe);
  return '<div class="field rir-field"><label>RIR</label><div class="rir-pills" role="group" aria-label="Repetições em reserva">' +
    RIR_PILLS.map(p =>
      '<button type="button" class="rir-pill' + (current === p.rpe ? ' active' : '') +
      '" data-action="set-rir" data-rpe="' + p.rpe + '" data-key="' + key + '" data-set="' + setIdx +
      '" aria-pressed="' + (current === p.rpe ? 'true' : 'false') + '">' + p.label + '</button>'
    ).join('') +
    '</div></div>';
}

function renderSetRow(ex, key, s, i, isLastWorking, prevSet, expanded) {
  const done = !!s.done;
  const prevText = prevSetLabel(ex, prevSet);
  const current = [ex.bodyweight ? '' : `${s.kg || 0} ${unit()}`, `${s.reps} reps`,
    s.rpe !== '' && s.rpe != null ? `${10 - Number(s.rpe)} RIR` : ''].filter(Boolean).join(' · ');
  const toggle = `<button type="button" class="btn btn-block ${done ? 'btn-secondary' : 'btn-primary'}" data-action="toggle-done"
    data-key="${escAttr(key)}" data-set="${i}" data-ex="${escAttr(ex.id)}">${done ? 'Desmarcar e editar' : '✓ Concluir série'}</button>`;
  return `<details class="set-row-v2${done ? ' done' : ''}" data-key="${escAttr(key)}" data-set="${i}" ${expanded ? 'open' : ''}>
    <summary class="set-row-top">
      <span class="set-num">${done ? '✓ ' : ''}Série ${i + 1}${isLastWorking && !done ? ' · última' : ''}</span>
      <span class="set-prev">${esc(done ? current : prevText)}</span>
    </summary>
    <div class="set-editor">${done ? (s.note ? `<p class="subtitle">${esc(s.note)}</p>` : '') : `
      <div class="set-row-fields${ex.bodyweight ? ' bw' : ''}">
        ${renderStepper(key, i, 'kg', s.kg, incrementFor(ex), ex.bodyweight)}
        ${renderStepper(key, i, 'reps', s.reps, 1, false, prevSet?.reps)}
      </div>
      ${renderRirPills(key, i, s.rpe)}
      <div class="set-tools">
        ${i > 0 ? `<button type="button" class="chip-btn" data-action="copy-prev" data-key="${escAttr(key)}" data-set="${i}">Copiar anterior</button>` : ''}
        <details class="set-note"${s.note ? ' open' : ''}><summary>Nota da série</summary>
          <input type="text" aria-label="Nota da série ${i + 1}" data-key="${escAttr(key)}" data-set="${i}" data-field="note" value="${escAttr(s.note || '')}" placeholder="Opcional" maxlength="160">
        </details>
      </div>
      `}
      ${toggle}
    </div>
  </details>`;
}

function previousNoteHtml(ex) {
  const prev = previousExerciseNote(ex);
  if (!prev) return '';
  const parts = [];
  if (prev.exerciseNote) parts.push('<p class="prev-note-text">' + esc(prev.exerciseNote) + '</p>');
  prev.setNotes.forEach(s => {
    parts.push('<p class="prev-note-set">Série ' + s.n + ': ' + esc(s.note) + '</p>');
  });
  return '<div class="prev-note" role="note">' +
    '<div class="prev-note-kicker">Nota da semana anterior</div>' +
    parts.join('') +
    '</div>';
}

function exerciseNoteField(ex) {
  const value = state.exerciseNotes[ex.id] || '';
  return '<div class="field exercise-note-field">' +
    '<label for="ex-note-' + escAttr(ex.id) + '">Nota do exercício</label>' +
    '<input type="text" id="ex-note-' + escAttr(ex.id) + '" data-action="exercise-note" data-ex="' + escAttr(ex.id) +
    '" value="' + escAttr(value) + '" maxlength="280" placeholder="Opcional — aparece na próxima semana">' +
    '</div>';
}

function formatLoad(n) {
  const v = Math.round(Number(n) * 100) / 100;
  if (!Number.isFinite(v)) return '0';
  const text = Number.isInteger(v) ? String(v) : String(v);
  return text.replace('.', ',');
}

function platesPhrase(kg) {
  if (!(Number(kg) > 20)) return '';
  const plates = calcPlatesPerSide(kg, 20);
  if (!plates.length) return '';
  const groups = [];
  plates.forEach(p => {
    const last = groups[groups.length - 1];
    if (last && last.p === p) last.n += 1;
    else groups.push({ p, n: 1 });
  });
  return groups.map(g => g.n + '×' + formatLoad(g.p)).join(' + ');
}

function openRampModal(ex, dayPlan) {
  const key = getDraftKey(dayPlan.id, ex.id);
  let initial = Number((state.draftSets[key] || [])[0]?.kg) || 0;
  if (!initial) {
    const prev = getLastWorkingSets(ex);
    for (let i = prev.length - 1; i >= 0; i--) {
      if (Number(prev[i].kg) > 0) {
        initial = Number(prev[i].kg);
        break;
      }
    }
  }
  if (!initial) initial = 40;
  let mode = dayPlan.id === 'power' ? 'power' : 'hypertrophy';
  const display = resolveExerciseDisplay(ex);

  openModal(
    '<h3>Rampa · ' + esc(display.name) + '</h3>' +
    '<p class="subtitle" style="margin-bottom:10px">Carga da série válida. Os degraus arredondam para 2,5 ' + esc(unit()) + '.</p>' +
    '<div class="field"><label for="ramp-kg">Carga válida (' + esc(unit()) + ')</label>' +
    '<input type="number" id="ramp-kg" inputmode="decimal" min="0" step="2.5" value="' + initial + '"></div>' +
    '<div class="ramp-modes" role="group" aria-label="Tipo de rampa">' +
      '<button type="button" class="chip-btn' + (mode === 'hypertrophy' ? ' active' : '') + '" data-ramp-mode="hypertrophy">Rampa 8/6/4/2</button>' +
      '<button type="button" class="chip-btn' + (mode === 'short' ? ' active' : '') + '" data-ramp-mode="short">Rampa curta</button>' +
      '<button type="button" class="chip-btn' + (mode === 'power' ? ' active' : '') + '" data-ramp-mode="power">Powerlift (5 degraus)</button>' +
    '</div>' +
    '<div id="ramp-results"></div>' +
    '<button type="button" class="btn btn-secondary btn-block" id="ramp-close" style="margin-top:12px">Fechar</button>'
  );

  const content = document.getElementById('modal-content');
  const paint = () => {
    const input = document.getElementById('ramp-kg');
    const kg = Number(input?.value) || 0;
    const steps = calcWarmupRamp(kg, mode);
    const results = document.getElementById('ramp-results');
    if (!results) return;
    if (!steps.length) {
      results.innerHTML = '<p class="subtitle">Informe a carga válida para ver a rampa.</p>';
      return;
    }
    const targetPlates = platesPhrase(kg);
    const stepsHtml = steps.map(step => {
      const side = platesPhrase(step.kg);
      return '<div class="ramp-step">' +
        '<div class="ramp-step-top"><span>' + esc(step.label) + '</span><span class="ramp-kg">' + formatLoad(step.kg) + ' ' + esc(unit()) + '</span></div>' +
        '<div class="ramp-meta">' + esc(step.reps) + ' · ' + esc(step.rest) + '</div>' +
        (side ? '<div class="ramp-plates">Anilhas por lado: ' + esc(side) + '</div>' : '') +
        '</div>';
    }).join('');
    results.innerHTML = '<div class="ramp-steps">' + stepsHtml + '</div>' +
      (targetPlates
        ? '<div class="ramp-target-plates"><div class="prev-note-kicker">Anilhas por lado (barra 20 kg)</div><p class="prev-note-text">' + esc(targetPlates) + '</p></div>'
        : '');
  };

  if (content) {
    content.oninput = (e) => {
      if (e.target.id === 'ramp-kg') paint();
    };
    content.onclick = (e) => {
      const btn = e.target.closest('[data-ramp-mode]');
      if (!btn) return;
      mode = btn.dataset.rampMode || 'hypertrophy';
      content.querySelectorAll('[data-ramp-mode]').forEach(b => {
        b.classList.toggle('active', b === btn);
      });
      paint();
    };
  }
  const closeBtn = document.getElementById('ramp-close');
  if (closeBtn) closeBtn.onclick = closeModal;
  paint();
}

function exerciseCard(dayPlan, ex) {
  const key = getDraftKey(dayPlan.id, ex.id);
  const draft = (state.draftSets[key] || []).filter(s => !s.warmup);
  const display = resolveExerciseDisplay(ex);
  const restSec = restSecondsForExercise(ex);
  const lastWorkingIdx = draft.length ? draft.length - 1 : -1;

  const prevSets = getLastWorkingSets(ex);
  const current = draft.findIndex(row => !row.done);
  const setsHtml = draft.map((s, i) => renderSetRow(ex, key, s, i, i === lastWorkingIdx, prevSets[i], i === current)).join('');

  const lastLabel = lastPerformedLabel(ex);
  const choice = state.substituteChoice[ex.id];
  const bookSelected = choice == null || choice === '';
  const markLast = (name) => lastLabel && lastLabel === name ? ' · última vez' : '';
  const subs = (ex.substitutes || []).length
    ? '<div class="form-group sub-picker" style="margin:8px 0 0"><label>Substituição</label>' +
      '<select aria-label="Substituição" data-action="pick-sub" data-ex="' + escAttr(ex.id) + '">' +
      '<option value=""' + (bookSelected ? ' selected' : '') + '>' +
        esc(ex.name) + ' (plano)' + markLast(ex.name) + '</option>' +
      ex.substitutes.map((s, i) =>
        '<option value="' + i + '"' + (String(choice) === String(i) ? ' selected' : '') + '>' +
        esc(substituteOptionLabel(s)) + markLast(s.name) + '</option>'
      ).join('') +
      '</select>' +
      (lastLabel ? '<div class="last-variant-hint">Última vez: ' + esc(lastLabel) + '</div>' : '') +
      '</div>'
    : '';

  const hasStats = !!getExerciseStats(currentPerformed(ex).key);
  const bestLine = compareLine(ex);
  const compareHtml = hasStats
    ? '<button type="button" class="last-session has-data" data-action="compare-best" data-ex="' +
      escAttr(ex.id) + '" aria-label="' + escAttr(bestLine + '. Ver melhor e última sessão') + '">' +
      ICON_HISTORY + ' <span>' + bestLine + '</span>' + ICON_CHEVRON + '</button>'
    : '<div class="last-session">' + ICON_HISTORY + ' ' + bestLine + '</div>';

  const id = escAttr(ex.id);
  const complete = draft.every(s => s.done);
  const ordered = orderedExercises(dayPlan);
  const after = ordered.indexOf(ex) + 1;
  const next = [...ordered.slice(after), ...ordered.slice(0, after)].find(item =>
    state.draftSets[getDraftKey(dayPlan.id, item.id)].some(row => !row.done));
  return `<article class="card focus-card" data-exercise="${id}">
    <div class="workout-kicker">${esc(setsRepsLabel(ex, workingSetsCount(ex)))} · ${esc(ex.rest || restSec + 's')}${display.usingSubstitute ? ' · Substituição' : ''}</div>
    <h2>${esc(display.name)}</h2>
    <p class="effort">${esc(ex.effort || '')}</p>
    <div class="quick-actions">
      ${ex.sections?.length ? `<button class="chip-btn" data-action="ex-details" data-ex="${id}">Técnica</button>` : ''}
      ${ex.bodyweight ? '' : `<button class="chip-btn" data-action="show-ramp" data-ex="${id}">Rampa</button>`}
      ${subs ? `<button class="chip-btn" data-panel="swap">Substituir</button>` : ''}
      <button class="chip-btn" data-panel="notes">Notas${state.exerciseNotes[ex.id] ? ' •' : ''}</button>
    </div>
    <div id="swap" hidden>${subs}</div>
    <div id="notes" hidden>${exerciseNoteField(ex)}${ex.notes ? `<p class="subtitle">${esc(ex.notes)}</p>` : ''}</div>
    ${previousNoteHtml(ex)}
    <div class="sets-grid">${setsHtml}</div>
    ${progressionHint(ex, draft)}
    ${complete ? `<div class="exercise-complete">✓ ${next ? 'Exercício concluído' : 'Todas as séries concluídas'}</div>
      ${next ? `<button class="btn btn-primary btn-block" data-focus="${escAttr(next.id)}">${esc(resolveExerciseDisplay(next).name)} →</button>` : ''}` : ''}
    <button class="chip-btn manual-rest" data-action="start-rest" data-ex="${id}">Descanso · ${formatDuration(restSec)}</button>
    ${compareHtml}${progressionPanel(ex)}
  </article>`;
}

export function renderHoje() {
  const el = document.getElementById('screen-hoje');
  const dayPlan = getWorkoutPlan(state.selectedWorkout);
  const active = !!activeSession.startedAt;
  el.classList.toggle('in-session', active);
  if (!dayPlan?.exercises.length) {
    el.innerHTML = '<div class="empty-state">Programa não carregado.</div>';
    return;
  }
  initDraftForDay(dayPlan);
  el.innerHTML = active ? sessionView(dayPlan, exerciseCard) : workoutPreview(dayPlan);
  syncRestToast();
  ensureSessionClock();
}

function changeView(focus, list = false) {
  activeSession.focus = focus;
  activeSession.list = list;
  persistDraft();
  renderHoje();
  window.scrollTo(0, 0);
}

function findExInDay(dayPlan, exId) {
  return (dayPlan?.exercises || []).find(e => e.id === exId) || null;
}

function handleRestToastClick(e) {
  if (e.target.id === 'skip-rest') {
    skipRest();
    syncRestToast();
    return;
  }
  if (e.target.id === 'add-rest-30') {
    if (activeSession.restEndsAt) {
      activeSession.restEndsAt += 30000;
      persistDraft();
      syncRestToast();
    } else {
      startRestTimer((state.cfg.restSeconds || 90) + 30, () => {
        toast('Descanso finalizado');
        syncRestToast();
      });
    }
  }
}

export function bindHojeEvents(root, { onRenderAll }) {
  const restToast = document.getElementById('rest-toast');
  if (restToast && !restToast.dataset.bound) {
    restToast.dataset.bound = '1';
    restToast.addEventListener('click', handleRestToastClick);
    bindRestToastDrag(restToast);
  }

  bindProgression(root, renderHoje);
  root.addEventListener('mousedown', (e) => {
    if (e.target.closest('[data-step]')) e.preventDefault();
  });

  root.addEventListener('click', async (e) => {
    const restartBtn = e.target.closest('[data-action="restart-cycle"]');
    if (restartBtn) {
      restartCycle();
      await saveCfg();
      toast('Semana 1');
      onRenderAll?.();
      return;
    }
    const detailsBtn = e.target.closest('[data-action="ex-details"]');
    if (detailsBtn) {
      const dayPlan = getWorkoutPlan(state.selectedWorkout);
      const ex = (dayPlan?.exercises || []).find((item) => item.id === detailsBtn.dataset.ex);
      showExerciseDetails(ex);
      return;
    }
    const dayPlan = getWorkoutPlan(state.selectedWorkout);
    const chip = e.target.closest('[data-workout]');
    if (chip && !activeSession.startedAt) {
      state.selectedWorkout = chip.dataset.workout;
      renderHoje();
      return;
    }
    if (e.target.id === 'day-note') {
      openModal(`<h3>${esc(dayPlan.short)}</h3><p class="subtitle">${esc(dayPlan.note)}</p>
        <button class="btn btn-block btn-secondary" id="close-note">Fechar</button>`);
      document.getElementById('close-note').onclick = closeModal;
      return;
    }
    if (e.target.closest('#start-session')) {
      await startSession(dayPlan.id, { focus: dayPlan.exercises[0].id });
      hapticIfEnabled();
      changeView(activeSession.focus);
      return;
    }
    if (!activeSession.startedAt) return;
    if (e.target.id === 'save-session') {
      reviewWorkout(dayPlan, onRenderAll, showRecap);
      return;
    }
    const control = e.target.closest('[data-focus], [data-list], [data-move], [data-panel]');
    if (control) {
      const { focus, move, index, panel } = control.dataset;
      if (panel) {
        const el = document.getElementById(panel);
        el.hidden = !el.hidden;
        control.setAttribute('aria-expanded', String(!el.hidden));
        if (!el.hidden) el.querySelector('input,select')?.focus();
      } else if (move) {
        const order = orderedExercises(dayPlan).map(ex => ex.id);
        const to = Number(index) + Number(move);
        if (!order[to]) return;
        [order[index], order[to]] = [order[to], order[index]];
        activeSession.order = order;
        persistDraft();
        renderHoje();
        root.querySelector(`[data-index="${to}"][data-move="${move}"]`)?.focus();
      } else if (focus) changeView(focus);
      else changeView(activeSession.focus, !activeSession.list);
      return;
    }

    const stepBtn = e.target.closest('[data-step]');
    if (stepBtn) {
      const key = stepBtn.dataset.key;
      const setIdx = parseInt(stepBtn.dataset.set, 10);
      const field = stepBtn.dataset.field;
      const dir = Number(stepBtn.dataset.step);
      const stepVal = Number(stepBtn.dataset.stepval) || 1;
      const row = ensureDraftSet(key, setIdx);
      const next = Math.max(0, Math.round(((Number(row[field]) || 0) + dir * stepVal) * 100) / 100);
      row[field] = next;
      const input = stepBtn.closest('.stepper')?.querySelector('input');
      if (input) input.value = next === '' ? '' : String(next);
      refreshProgressionHint(findExInDay(dayPlan, stepBtn.closest('[data-exercise]').dataset.exercise), key);
      persistDraft();
      return;
    }

    const actionBtn = e.target.closest('[data-action]');
    if (!actionBtn) return;
    const { action, key, set: setStr, ex: exId } = actionBtn.dataset;
    const setIdx = setStr !== undefined ? parseInt(setStr, 10) : -1;
    const ex = findExInDay(dayPlan, exId || actionBtn.closest('[data-exercise]')?.dataset.exercise);
    if (action === 'show-ramp' && ex && dayPlan) {
      openRampModal(ex, dayPlan);
      return;
    }
    if (action === 'set-rir' && key) {
      const row = ensureDraftSet(key, setIdx);
      const picked = Number(actionBtn.dataset.rpe);
      const next = Number(row.rpe) === picked ? '' : picked;
      row.rpe = next;
      refreshProgressionHint(ex, key);
      const wrap = actionBtn.closest('.rir-pills');
      if (wrap) {
        wrap.querySelectorAll('.rir-pill').forEach(btn => {
          const on = next !== '' && Number(btn.dataset.rpe) === Number(next);
          btn.classList.toggle('active', on);
          btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
      }
      persistDraft();
      return;
    }
    if (action === 'compare-best' && ex) {
      showCompareModal(ex, onRenderAll);
      return;
    }
    if (action === 'toggle-done' && key) {
      const row = ensureDraftSet(key, setIdx);
      if (!row.done && (!Number.isInteger(Number(row.reps)) || Number(row.reps) < 1 || Number(row.kg) < 0)) {
        toast('Informe as repetições e uma carga válida.');
        setRowEl(key, setIdx)?.querySelector(Number(row.kg) < 0 ? 'input[data-field="kg"]' : 'input[data-field="reps"]')?.focus();
        return;
      }
      row.done = !row.done;
      if (row.done) {
        const secs = restSecondsForExercise(ex);
        startRestTimer(secs, () => {
          toast('Descanso finalizado');
          syncRestToast();
        });
      }
      hapticIfEnabled();
      persistDraft();
      renderHoje();
      const target = root.querySelector('.set-row-v2[open], .exercise-complete + button, .exercise-complete:last-child');
      target?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (action === 'copy-prev' && key && setIdx > 0) {
      const prev = state.draftSets[key][setIdx - 1];
      if (!prev) return;
      const row = ensureDraftSet(key, setIdx);
      row.kg = prev.kg;
      row.reps = prev.reps;
      row.rpe = prev.rpe;
      row.note = prev.note;
      setRowEl(key, setIdx).querySelector('.set-note').open = !!row.note;
      paintCopiedSet(key, setIdx, row);
      refreshProgressionHint(ex, key);
      persistDraft();
      return;
    }
    if (action === 'start-rest') {
      const secs = restSecondsForExercise(ex);
      startRestTimer(secs, () => {
        toast('Descanso finalizado');
        syncRestToast();
      });
      syncRestToast();
      persistDraft();
    }
  });

  root.addEventListener('change', (e) => {
    const sel = e.target.closest('select[data-action="pick-sub"]');
    if (!sel) return;
    const exId = sel.dataset.ex;
    const val = sel.value;
    const key = getDraftKey(state.selectedWorkout, exId);
    if (state.draftSets[key]?.some(row => row.done)) {
      sel.value = state.substituteChoice[exId] ?? '';
      toast('Desmarque as séries antes de trocar de exercício.');
      return;
    }
    if (val === '') state.substituteChoice[exId] = null;
    else state.substituteChoice[exId] = Number(val);
    const dayPlan = getWorkoutPlan(state.selectedWorkout);
    const ex = findExInDay(dayPlan, exId);
    if (ex && dayPlan) {
      const draftKey = getDraftKey(dayPlan.id, ex.id);
      if (isDraftUntouched(state.draftSets[draftKey])) {
        seedDraftFromLast(dayPlan.id, ex);
      }
    }
    persistDraft();
    renderHoje();
  });

  root.addEventListener('input', (e) => {
    const inp = e.target;
    if (inp.dataset.action === 'exercise-note' && inp.dataset.ex) {
      state.exerciseNotes[inp.dataset.ex] = inp.value;
      persistDraft();
      return;
    }
    if (!inp.dataset.key) return;
    const row = ensureDraftSet(inp.dataset.key, parseInt(inp.dataset.set, 10));
    row[inp.dataset.field] = inp.value;
    const dayPlan = getWorkoutPlan(state.selectedWorkout);
    const ex = findExInDay(dayPlan, inp.closest('[data-exercise]')?.dataset.exercise);
    refreshProgressionHint(ex, inp.dataset.key);
    persistDraft();
  });
}
