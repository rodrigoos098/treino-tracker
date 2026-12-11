import { state, saveLogs, saveCfg, saveSessions, saveActiveDraft, clearActiveDraft } from '../store.js';
import {
  getRotation, shortWorkoutName, getWorkoutPlan,
  getDraftKey, initDraftForDay, workingSetsCount,
  advanceSchedule, restartCycle, resolveExerciseDisplay, dayLabel, weeksTotal,
  currentPerformed, lastPerformedLabel, isDraftUntouched, seedDraftFromLast,
  getLastWorkingSets, previousExerciseNote
} from '../plan.js';
import {
  activeSession, startSession, endSession, getSessionDurationSec,
  formatDuration, startRestTimer, skipRest, syncRestToast,
  detectPRs, suggestProgression, buildSessionRecord,
  restSecondsForExercise, getActiveSessionSnapshot
} from '../session.js';
import {
  esc, escAttr, pageHeader, ICON_HISTORY, toast, lightHaptic,
  formatDate, todayISO, openModal, closeModal, calcWarmupRamp, calcPlatesPerSide
} from '../utils.js';
import {
  exerciseDetailsButton, planBadgesHtml, setsRepsLabel, showExerciseDetails, substituteOptionLabel
} from './exercise-details.js';
import { workingSets } from '../performed.js';
import { restartCardHtml } from './cycle.js';
import { getExerciseStats } from '../charts.js';
import { confirmClearExercisePr } from './pr-actions.js';
import { bindRestToastDrag } from './rest-overlay.js';

function unit() { return state.cfg.unit || 'kg'; }

function hapticIfEnabled() {
  if (state.cfg.vibrate) lightHaptic();
}

function persistDraft() {
  saveActiveDraft(getActiveSessionSnapshot());
}

function ensureSessionClock() {
  if (!activeSession.startedAt || window.__sessionClock) return;
  window.__sessionClock = setInterval(() => {
    const clock = document.getElementById('session-clock');
    if (clock && activeSession.startedAt) clock.textContent = formatDuration(getSessionDurationSec());
  }, 1000);
}

async function ensureSessionStarted(dayPlan) {
  if (!dayPlan || dayPlan.isRest || activeSession.startedAt) return;
  await startSession(dayPlan.id, { preserveRest: true });
  const bar = document.querySelector('#screen-hoje .session-bar');
  const y = window.scrollY;
  if (bar) bar.outerHTML = sessionBarHtml(dayPlan);
  if (window.scrollY !== y) window.scrollTo(0, y);
  ensureSessionClock();
  persistDraft();
}

function refreshSessionProgress(dayPlan) {
  const bar = document.querySelector('#screen-hoje .session-bar');
  if (!bar || !dayPlan) return;
  const { done, total } = daySetProgress(dayPlan);
  const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const label = bar.querySelector('.session-progress-label');
  const fill = bar.querySelector('.session-progress-fill');
  const progress = bar.querySelector('.session-progress');
  if (label) label.textContent = done + ' / ' + total + ' séries';
  if (fill) fill.style.width = pct + '%';
  if (progress) {
    progress.setAttribute('aria-valuenow', String(done));
    progress.setAttribute('aria-valuemax', String(total));
  }
}

function setRowEl(key, setIdx) {
  const sel = '#screen-hoje .set-row-v2[data-key="' + CSS.escape(key) + '"][data-set="' + setIdx + '"]';
  return document.querySelector(sel);
}

function paintSetDone(key, setIdx, done) {
  const row = setRowEl(key, setIdx);
  if (!row) return;
  row.classList.toggle('done', done);
  const btn = row.querySelector('[data-action="toggle-done"]');
  if (!btn) return;
  btn.classList.toggle('on', done);
  btn.textContent = done ? '✓' : '';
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

function loggedSetsFromDraft(draft, ex) {
  return (draft || [])
    .filter(s => Number(s.reps) > 0 || String(s.note || '').trim())
    .map(s => ({
      reps: Number(s.reps) || 0,
      kg: ex.bodyweight ? undefined : Number(s.kg || 0),
      done: !!s.done,
      warmup: !!s.warmup,
      rpe: s.rpe !== '' && s.rpe !== undefined ? Number(s.rpe) : undefined,
      note: String(s.note || '').trim() || undefined
    }));
}

function sameLoggedSets(a, b) {
  const norm = (sets) => (sets || [])
    .filter(s => !s.warmup && (Number(s.reps) > 0 || String(s.note || '').trim()))
    .map(s => [Number(s.reps) || 0, Number(s.kg) || 0, s.rpe ?? '', String(s.note || '').trim()].join(':'));
  const left = norm(a);
  const right = norm(b);
  return left.length === right.length && left.every((row, i) => row === right[i]);
}

function isUnchangedToday(dayPlan, date) {
  let comparable = false;
  for (const ex of dayPlan.exercises) {
    const exerciseNote = String(state.exerciseNotes[ex.id] || '').trim();
    const sets = loggedSetsFromDraft(state.draftSets[getDraftKey(dayPlan.id, ex.id)], ex);
    const today = (state.logs[ex.id] || []).find(entry => entry && entry.date === date);
    const todayNote = String(today?.exerciseNote || '').trim();
    const hasDraft = sets.length > 0 || !!exerciseNote;
    const hasToday = !!(today && (todayNote || (today.sets || []).some(s => Number(s.reps) > 0 || String(s.note || '').trim())));
    if (!hasDraft && !hasToday) continue;
    comparable = true;
    if (!today || todayNote !== exerciseNote || !sameLoggedSets(today.sets, sets)) return false;
  }
  return comparable;
}

function nextStepperValue(field, currentRaw, dir, stepVal) {
  if (field === 'rpe') {
    const blank = currentRaw === '' || currentRaw === undefined || currentRaw === null;
    const curNum = blank ? 0 : Number(currentRaw);
    const isEmpty = blank || !curNum;
    if (isEmpty) return dir > 0 ? 7 : '';
    if (dir < 0 && curNum <= 5) return '';
    let next = Math.round((curNum + dir * stepVal) * 100) / 100;
    if (next > 10) return 10;
    if (next < 5) return 5;
    return next;
  }
  const cur = Number(currentRaw) || 0;
  return Math.max(0, Math.round((cur + dir * stepVal) * 100) / 100);
}

let lastStaggerWorkout = null;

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
    if (s.rpe != null && s.rpe !== '') parts.push('RPE ' + s.rpe);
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

function showPrRecap(hits) {
  const total = hits.reduce((n, h) => n + h.prs.length, 0);
  const subtitle = total === 1 ? '1 recorde batido nesta sessão' : total + ' recordes batidos nesta sessão';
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
        '<h3>PRs da sessão</h3>' +
        '<p class="subtitle">' + esc(subtitle) + '</p>' +
      '</div>' +
      cards +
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
  const hint = suggestProgression(ex, draft || []);
  if (!hint) return '';
  return '<div class="progress-hint">' + esc(hint.message) + '</div>';
}

function renderStepper(key, setIdx, field, value, step, bodyweight, placeholder) {
  if (bodyweight && field === 'kg') return '';
  const label = field === 'kg' ? 'Carga (' + unit() + ')' : (field === 'rpe' ? 'RPE' : 'Reps');
  const stepVal = field === 'kg' ? 2.5 : 1;
  const s = step || stepVal;
  return '<div class="field"><label>' + label + '</label><div class="stepper">' +
    '<button type="button" data-step="-1" data-key="' + key + '" data-set="' + setIdx + '" data-field="' + field + '" data-stepval="' + s + '" tabindex="-1">−</button>' +
    '<input type="number" inputmode="decimal" step="' + s + '" min="0" data-key="' + key + '" data-set="' + setIdx + '" data-field="' + field + '" value="' + (value !== '' && value !== undefined ? value : '') + '" placeholder="' + escAttr(placeholder || '0') + '">' +
    '<button type="button" data-step="1" data-key="' + key + '" data-set="' + setIdx + '" data-field="' + field + '" data-stepval="' + s + '" tabindex="-1">+</button>' +
    '</div></div>';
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

function renderSetRow(ex, key, s, i, isLastWorking, prevSet) {
  const done = !!s.done;
  const fieldsClass = ex.bodyweight ? 'set-row-fields bw' : 'set-row-fields';
  const targetRpe = isLastWorking && ex.lastSetRpe ? ex.lastSetRpe : (ex.earlySetRpe || '');
  const prevText = prevSetLabel(ex, prevSet);
  const repsPlaceholder = prevSet && prevSet.reps !== '' && prevSet.reps != null ? String(prevSet.reps) : '0';
  return '<div class="set-row-v2' + (done ? ' done' : '') + (isLastWorking ? ' last-working' : '') + '" data-key="' + key + '" data-set="' + i + '">' +
    '<div class="set-row-top">' +
      '<div class="set-row-id">' +
        '<span class="set-num">' + (i + 1) + (isLastWorking ? ' · última' : '') + '</span>' +
        (prevText ? '<span class="set-prev">' + esc(prevText) + '</span>' : '') +
      '</div>' +
      '<div class="set-actions-row">' +
        (i > 0 ? '<button type="button" class="chip-btn" data-action="copy-prev" data-key="' + key + '" data-set="' + i + '">Copiar ant.</button>' : '') +
        '<button type="button" class="set-check' + (done ? ' on' : '') + '" data-action="toggle-done" data-key="' + key + '" data-set="' + i + '" data-ex="' + escAttr(ex.id) + '" aria-label="Marcar série">' + (done ? '✓' : '') + '</button>' +
      '</div>' +
    '</div>' +
    (targetRpe ? '<div class="set-rpe-target">Alvo RPE ' + esc(String(targetRpe)) + (isLastWorking ? ' (última série)' : '') + '</div>' : '') +
    '<div class="' + fieldsClass + '">' +
      renderStepper(key, i, 'kg', s.kg, 2.5, ex.bodyweight) +
      renderStepper(key, i, 'reps', s.reps, 1, false, repsPlaceholder) +
    '</div>' +
    renderRirPills(key, i, s.rpe) +
    '<div class="field"><label>Nota da série</label><input type="text" data-key="' + key + '" data-set="' + i + '" data-field="note" value="' + escAttr(s.note || '') + '" placeholder="Opcional" maxlength="160"></div>' +
  '</div>';
}

function daySetProgress(dayPlan) {
  let done = 0;
  let total = 0;
  (dayPlan?.exercises || []).forEach(ex => {
    const key = getDraftKey(dayPlan.id, ex.id);
    const rows = (state.draftSets[key] || []).filter(s => !s.warmup);
    total += rows.length || workingSetsCount(ex);
    done += rows.filter(s => s.done).length;
  });
  return { done, total };
}

function sessionProgressHtml(dayPlan) {
  const { done, total } = daySetProgress(dayPlan);
  const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return '<div class="session-progress-label">' + done + ' / ' + total + ' séries</div>' +
    '<div class="session-progress" role="progressbar" aria-valuenow="' + done + '" aria-valuemin="0" aria-valuemax="' + total + '" aria-label="Séries concluídas">' +
    '<div class="session-progress-fill" style="width:' + pct + '%"></div></div>';
}

function sessionBarHtml(dayPlan) {
  const otherDay = activeSession.startedAt && activeSession.workoutId && dayPlan && activeSession.workoutId !== dayPlan.id;
  let main;
  if (otherDay) {
    main = '<div class="session-bar-main">' +
      '<div><div class="session-meta">Sessão em outro dia</div><strong>' + esc(dayLabel(activeSession.workoutId)) + '</strong></div>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-action="resume-session-day">Voltar</button></div>';
  } else if (!activeSession.startedAt) {
    main = '<div class="session-bar-main">' +
      '<div><div class="session-meta">Pronto para treinar</div><strong>' + esc(dayPlan?.short || dayPlan?.name || '') + '</strong></div>' +
      '<button class="btn btn-primary btn-sm" id="start-session">Iniciar</button></div>';
  } else {
    main = '<div class="session-bar-main">' +
      '<div><div class="session-meta">Sessão ativa</div><div class="session-timer" id="session-clock">' + formatDuration(getSessionDurationSec()) + '</div></div>' +
      '<button class="btn btn-secondary btn-sm" id="end-session-only">Encerrar</button></div>';
  }
  return '<div class="session-bar">' + main + sessionProgressHtml(dayPlan) + '</div>';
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

function prescribedMeta(ex) {
  const parts = [];
  parts.push('Aquecimento ' + (ex.warmupSets || '—'));
  parts.push(setsRepsLabel(ex, workingSetsCount(ex)));
  if (ex.rest) parts.push(ex.rest);
  let html = esc(parts.join(' · '));
  if (ex.effort) html += '<br>' + esc(ex.effort);
  return html;
}

function exerciseCard(dayPlan, ex, stagger) {
  const key = getDraftKey(dayPlan.id, ex.id);
  const draft = (state.draftSets[key] || []).filter(s => !s.warmup);
  const display = resolveExerciseDisplay(ex);
  const restSec = restSecondsForExercise(ex);
  const lastWorkingIdx = draft.length ? draft.length - 1 : -1;

  const prevSets = getLastWorkingSets(ex);
  const setsHtml = draft.map((s, i) => renderSetRow(ex, key, s, i, i === lastWorkingIdx, prevSets[i])).join('');

  const detailsBtn = exerciseDetailsButton(ex);
  const en = !display.usingSubstitute && ex.nameEn
    ? '<div class="exercise-en">' + esc(ex.nameEn) + '</div>'
    : '';

  const lastLabel = lastPerformedLabel(ex);
  const choice = state.substituteChoice[ex.id];
  const bookSelected = choice == null || choice === '';
  const markLast = (name) => lastLabel && lastLabel === name ? ' · última vez' : '';
  const subs = (ex.substitutes || []).length
    ? '<div class="form-group sub-picker" style="margin:8px 0 0"><label>Substituição</label>' +
      '<select data-action="pick-sub" data-ex="' + escAttr(ex.id) + '">' +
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

  const notes = ex.notes
    ? '<details class="ex-notes"><summary>Notas do livro</summary><p>' + esc(ex.notes) + '</p></details>'
    : '';

  const hasStats = !!getExerciseStats(currentPerformed(ex).key);
  const bestLine = compareLine(ex);
  const compareHtml = hasStats
    ? '<button type="button" class="last-session has-data" data-action="compare-best" data-ex="' +
      escAttr(ex.id) + '" aria-label="' + escAttr(bestLine + '. Ver melhor e última sessão') + '">' +
      ICON_HISTORY + ' <span>' + bestLine + '</span>' + ICON_CHEVRON + '</button>'
    : '<div class="last-session">' + ICON_HISTORY + ' ' + bestLine + '</div>';

  return '<div class="card' + (stagger ? ' stagger-item' : '') + '" data-exercise="' + escAttr(ex.id) + '">' +
    '<div class="card-header">' +
      '<span class="card-title">' + esc(display.name) +
        (display.usingSubstitute ? ' <span class="sub-tag">sub</span>' : '') +
      '</span>' +
      '<span class="badge accent">' + esc(setsRepsLabel(ex, workingSetsCount(ex))) + '</span>' +
    '</div>' +
    previousNoteHtml(ex) +
    en +
    planBadgesHtml(ex) +
    '<div class="prescribed">' + prescribedMeta(ex) + '</div>' +
    detailsBtn +
    subs +
    notes +
    compareHtml +
    exerciseNoteField(ex) +
    '<div class="sets-grid">' + setsHtml + '</div>' +
    '<div class="set-actions-row" style="margin-top:8px">' +
      '<button type="button" class="chip-btn" data-action="start-rest" data-ex="' + escAttr(ex.id) + '">Descanso ' + restSec + 's</button>' +
      (ex.bodyweight ? '' : '<button type="button" class="chip-btn" data-action="show-ramp" data-ex="' + escAttr(ex.id) + '">Rampa</button>') +
    '</div>' +
    progressionHint(ex, draft) +
  '</div>';
}

export function renderHoje() {
  const el = document.getElementById('screen-hoje');
  const scrollY = window.scrollY;
  const week = state.cfg.currentWeek || 1;
  const dayPlan = getWorkoutPlan(state.selectedWorkout);

  const chips = getRotation().map(id => {
    const isCurrent = id === (state.cfg.currentDay || 'legs');
    const isSelected = id === state.selectedWorkout;
    return '<button class="day-chip' + (isSelected ? ' active' : '') + (isCurrent ? ' current-day' : '') +
      '" data-workout="' + id + '">' + esc(shortWorkoutName(id)) + '</button>';
  }).join('');

  let content = '';
  if (!dayPlan || dayPlan.isRest) {
    content = '<div class="empty-state">Programa não carregado.</div>';
  } else {
    initDraftForDay(dayPlan);
    const doStagger = lastStaggerWorkout !== state.selectedWorkout;
    lastStaggerWorkout = state.selectedWorkout;
    content = sessionBarHtml(dayPlan);
    content += '<div class="exercise-list">' +
      dayPlan.exercises.map(ex => exerciseCard(dayPlan, ex, doStagger)).join('') +
      '</div>';
    content += '<div class="save-wrap"><button class="btn btn-primary btn-block" id="save-session">Salvar sessão</button>' +
      '<div class="saved-indicator" id="saved-indicator">Sessão salva</div></div>';
  }

  const focusLine = dayPlan
    ? (dayPlan.short || dayLabel(dayPlan.id)) + (dayPlan.focus ? ' · ' + dayPlan.focus : '')
    : null;
  const dateStr = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  const headerSub = 'Semana ' + week + '/' + weeksTotal() + (dayPlan?.block ? ' · ' + dayPlan.block : '');

  el.innerHTML = pageHeader('Hoje', headerSub, focusLine) +
    '<p class="subtitle hoje-date">' + esc(dateStr) + '</p>' +
    restartCardHtml() +
    '<div class="day-picker-wrap"><div class="day-picker">' + chips + '</div></div>' +
    (dayPlan && !dayPlan.isRest && dayPlan.note
      ? '<p class="subtitle day-note">' + esc(dayPlan.note) + '</p>'
      : '') +
    content;

  syncRestToast();
  ensureSessionClock();
  if (scrollY > 0) window.scrollTo(0, scrollY);
}

export async function handleStartSession() {
  const dayPlan = getWorkoutPlan(state.selectedWorkout);
  if (!dayPlan || dayPlan.isRest) return;
  await startSession(dayPlan.id, { preserveRest: true });
  hapticIfEnabled();
  toast('Sessão iniciada');
  persistDraft();
  renderHoje();
}

export async function handleSaveSession() {
  const dayPlan = getWorkoutPlan(state.selectedWorkout);
  if (!dayPlan || dayPlan.isRest) return;
  const date = todayISO();
  let saved = 0;
  const prHits = [];
  const progressMessages = [];
  const exerciseSnapshots = [];

  if (activeSession.startedAt && activeSession.workoutId && activeSession.workoutId !== dayPlan.id) {
    toast('Há uma sessão de ' + dayLabel(activeSession.workoutId) + ' em andamento. Volte para esse dia antes de salvar.');
    return;
  }
  if (!activeSession.startedAt && isUnchangedToday(dayPlan, date)) {
    toast('Nada novo para salvar');
    return;
  }

  dayPlan.exercises.forEach(ex => {
    const display = resolveExerciseDisplay(ex);
    const performed = currentPerformed(ex);
    const exerciseNote = String(state.exerciseNotes[ex.id] || '').trim();
    const sets = loggedSetsFromDraft(state.draftSets[getDraftKey(dayPlan.id, ex.id)], ex);
    if (!sets.length && !exerciseNote) return;

    const prs = detectPRs(ex.id, sets, performed.key);
    if (prs.length) prHits.push({ name: performed.name, prs });

    const prog = suggestProgression(ex, sets);
    if (prog) progressMessages.push(display.name.split(' ')[0] + ': ' + prog.suggestedKg + unit());

    if (!state.logs[ex.id]) state.logs[ex.id] = [];
    const idx = state.logs[ex.id].findIndex(s => s.date === date);
    const entry = {
      date,
      sets,
      performedName: performed.name,
      performedKey: performed.key,
      substituteIndex: performed.substituteIndex,
      exerciseNote: exerciseNote || undefined,
      loggedAt: Date.now()
    };
    if (idx >= 0) state.logs[ex.id][idx] = entry;
    else state.logs[ex.id].push(entry);
    exerciseSnapshots.push({
      id: ex.id,
      name: performed.name,
      performedKey: performed.key,
      substituteIndex: performed.substituteIndex,
      exerciseNote: exerciseNote || undefined,
      sets
    });
    delete state.exerciseNotes[ex.id];
    saved++;
  });

  if (saved > 0) {
    if (!activeSession.startedAt) await startSession(dayPlan.id);
    const ended = await endSession();
    const record = buildSessionRecord({
      workoutId: dayPlan.id,
      workoutName: 'S' + (state.cfg.currentWeek || 1) + ' · ' + (dayPlan.short || dayPlan.name),
      startedAt: ended.startedAt,
      endedAt: ended.endedAt,
      exercises: exerciseSnapshots,
      week: state.cfg.currentWeek,
      dayId: dayPlan.id
    });
    state.sessions.unshift(record);
    if (state.sessions.length > 200) state.sessions.length = 200;
    await saveSessions();
    clearActiveDraft();

    // Only advance if saving the scheduled current day
    if (dayPlan.id === state.cfg.currentDay) {
      const next = advanceSchedule();
      if (next.awaitingRestart) toast('Ciclo concluído. Você pode voltar para a semana 1.');
    } else {
      state.cfg.lastWorkoutId = dayPlan.id;
    }
    await saveCfg();
    await saveLogs();
    hapticIfEnabled();
    if (prHits.length && state.cfg.vibrate && navigator.vibrate) {
      try { navigator.vibrate([40, 50, 80]); } catch { /* ignore */ }
    }
  }

  const indicator = document.getElementById('saved-indicator');
  if (indicator) {
    indicator.classList.add('show');
    setTimeout(() => indicator.classList.remove('show'), 2000);
  }

  if (saved > 0) {
    Object.keys(state.draftSets).forEach(k => {
      if (k.includes('::' + dayPlan.id + '::')) delete state.draftSets[k];
    });
  }
  renderHoje();

  if (prHits.length) {
    showPrRecap(prHits);
  } else if (progressMessages.length) {
    toast('Sessão salva · Progressão: ' + progressMessages.join(' · '));
  } else {
    toast(saved ? 'Sessão salva (' + saved + ' exercícios)' : 'Nenhum dado para salvar');
  }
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
    const chip = e.target.closest('.day-chip');
    if (chip) {
      state.selectedWorkout = chip.dataset.workout;
      persistDraft();
      renderHoje();
      return;
    }
    if (e.target.id === 'start-session') { await handleStartSession(); return; }
    if (e.target.id === 'save-session') { await handleSaveSession(); onRenderAll?.(); return; }
    if (e.target.id === 'end-session-only') {
      await endSession();
      clearActiveDraft();
      toast('Sessão encerrada');
      renderHoje();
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
      const next = nextStepperValue(field, row[field], dir, stepVal);
      row[field] = next;
      const input = stepBtn.closest('.stepper')?.querySelector('input');
      if (input) input.value = next === '' ? '' : String(next);
      const dayPlan = getWorkoutPlan(state.selectedWorkout);
      await ensureSessionStarted(dayPlan);
      persistDraft();
      return;
    }

    const actionBtn = e.target.closest('[data-action]');
    if (!actionBtn) return;
    const { action, key, set: setStr, ex: exId } = actionBtn.dataset;
    const setIdx = setStr !== undefined ? parseInt(setStr, 10) : -1;
    const dayPlan = getWorkoutPlan(state.selectedWorkout);
    const ex = exId ? findExInDay(dayPlan, exId) : null;

    if (action === 'resume-session-day' && activeSession.workoutId) {
      state.selectedWorkout = activeSession.workoutId;
      persistDraft();
      renderHoje();
      return;
    }
    if (action === 'show-ramp' && ex && dayPlan) {
      openRampModal(ex, dayPlan);
      return;
    }
    if (action === 'set-rir' && key) {
      await ensureSessionStarted(dayPlan);
      const row = ensureDraftSet(key, setIdx);
      const picked = Number(actionBtn.dataset.rpe);
      const next = Number(row.rpe) === picked ? '' : picked;
      row.rpe = next;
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
      await ensureSessionStarted(dayPlan);
      const row = ensureDraftSet(key, setIdx);
      row.done = !row.done;
      if (row.done) {
        const secs = restSecondsForExercise(ex);
        startRestTimer(secs, () => {
          toast('Descanso finalizado');
          syncRestToast();
        });
      }
      paintSetDone(key, setIdx, row.done);
      refreshSessionProgress(dayPlan);
      refreshProgressionHint(ex, key);
      persistDraft();
      return;
    }
    if (action === 'copy-prev' && key && setIdx > 0) {
      await ensureSessionStarted(dayPlan);
      const prev = state.draftSets[key][setIdx - 1];
      if (!prev) return;
      const row = ensureDraftSet(key, setIdx);
      row.kg = prev.kg;
      row.reps = prev.reps;
      row.rpe = prev.rpe;
      row.note = prev.note;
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

  root.addEventListener('input', async (e) => {
    const inp = e.target;
    if (inp.dataset.action === 'exercise-note' && inp.dataset.ex) {
      state.exerciseNotes[inp.dataset.ex] = inp.value;
      const dayPlan = getWorkoutPlan(state.selectedWorkout);
      await ensureSessionStarted(dayPlan);
      persistDraft();
      return;
    }
    if (!inp.dataset.key) return;
    const row = ensureDraftSet(inp.dataset.key, parseInt(inp.dataset.set, 10));
    row[inp.dataset.field] = inp.value;
    const dayPlan = getWorkoutPlan(state.selectedWorkout);
    await ensureSessionStarted(dayPlan);
    persistDraft();
  });
}
