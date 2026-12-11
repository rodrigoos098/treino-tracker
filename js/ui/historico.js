import { state, saveLogs, saveSessions } from '../store.js';
import { pageHeader, formatDate, esc, escAttr, openModal, closeModal, todayISO, toast } from '../utils.js';
import { formatDuration } from '../session.js';
import { reconcileLogsAfterSessionRemoval } from '../performed.js';
import { getWorkoutPlan, isDraftUntouched, seedDraftFromLast, getCoreSchedule, dayLabel } from '../plan.js';
import { addDays, monthStart, weekStart, summarizeTraining, isRestSession, sessionTotals } from '../analytics.js';

let selectedMonth = null;
let selectedDay = null;
const monthLabel = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

function weekChecklistHtml({ current, completed, streak }, core) {
  const days = core.map(id => {
    const done = current.days.has(id);
    return `<span class="${done ? 'is-done' : ''}">${done ? '✓ ' : ''}${esc(dayLabel(id))}</span>`;
  }).join('');
  const count = current.sessions.length;
  return `<section class="card an-card an-week">
    <div class="an-title"><h2>Sequência</h2><span>Meta de ${core.length} treinos principais</span></div>
    <p class="an-metric">${streak} <small>${streak === 1 ? 'semana' : 'semanas'} com a meta cumprida</small></p>
    <div class="an-title an-separator"><h2>Semana atual · ${completed}/${core.length}</h2>
      <span>${current.days.has('arms') ? '✓ Arms · opcional' : 'Arms · opcional'}</span></div>
    <div class="an-progress">${days}</div>
    <p class="an-note">${count} ${count === 1 ? 'sessão' : 'sessões'} · ${current.sets} séries · ${number.format(current.volume)} ${esc(state.cfg.unit || 'kg')}</p>
  </section>`;
}

function calendarHtml(sessions, today, frequency) {
  const first = selectedMonth || monthStart(today);
  const end = monthStart(first, 1);
  const counts = new Map();
  for (const s of sessions) counts.set(s.date, (counts.get(s.date) || 0) + 1);
  let days = '';
  for (let date = weekStart(first); date < end; date = addDays(date, 1)) {
    if (date < first) {
      days += '<span></span>';
      continue;
    }
    const count = counts.get(date) || 0;
    const type = frequency.has(date) ? 'training' : count ? 'other' : '';
    const label = `${formatDate(date)} · ${count} ${count === 1 ? 'sessão' : 'sessões'}`;
    days += `<button type="button" data-date="${date}" data-kind="${type}" aria-label="${label}"
      aria-pressed="${date === selectedDay}" ${date === today ? 'aria-current="date"' : ''} ${count ? '' : 'disabled'}>
      ${Number(date.slice(-2))}</button>`;
  }
  return `<section class="card an-card an-calendar" aria-label="Calendário de sessões">
    <div class="an-title">
      <h2 aria-live="polite">${monthLabel.format(new Date(first))}</h2>
      <button type="button" data-month="today">Hoje</button>
      <button type="button" data-month="-1" aria-label="Mês anterior">‹</button>
      <button type="button" data-month="1" aria-label="Próximo mês">›</button>
    </div>
    <div class="an-days">
      ${['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map(day => `<span>${day}</span>`).join('')}
      ${days}
    </div>
    <div class="an-legend"><span>Treino</span><span>Descanso ou nota</span></div>
  </section>`;
}

function setRir(set) {
  if (set.rir != null && set.rir !== '' && Number(set.rir) >= 0) return Number(set.rir);
  const rpe = Number(set.rpe);
  return rpe > 0 && rpe <= 10 ? 10 - rpe : null;
}

function draftEchoesSnapshot(draft, sets) {
  const rows = (draft || []).filter(s => !s.warmup);
  const snap = (sets || []).filter(s => !s.warmup);
  if (!rows.length) return true;
  return rows.every((row, i) => {
    const src = snap[i];
    const repsEmpty = row.reps === '' || row.reps == null;
    const kgEmpty = row.kg === '' || row.kg == null;
    if (!src) return repsEmpty && kgEmpty && !row.done && !row.note && setRir(row) == null;
    const sameKg = String(row.kg ?? '') === String(src.kg ?? '');
    const sameReps = String(row.reps ?? '') === String(src.reps ?? '');
    const sameDone = !!row.done === !!src.done;
    return sameKg && sameReps && sameDone && setRir(row) === setRir(src) && !row.note;
  });
}

function refreshDraftsAfterRemoval(removed) {
  const snaps = new Map((removed?.exercises || []).filter(ex => ex?.id).map(ex => [ex.id, ex]));
  Object.keys(state.draftSets || {}).forEach(key => {
    const parts = key.split('::');
    if (parts.length < 3) return;
    const dayId = parts[1];
    const exId = parts.slice(2).join('::');
    const draft = state.draftSets[key];
    const snap = snaps.get(exId);
    const stale = isDraftUntouched(draft) || (snap && draftEchoesSnapshot(draft, snap.sets));
    if (!stale) return;
    const day = getWorkoutPlan(dayId);
    const ex = (day?.exercises || []).find(item => item.id === exId);
    if (ex) seedDraftFromLast(dayId, ex);
  });
}

async function deleteSession(session, onRenderAll) {
  const sessions = state.sessions || [];
  const idx = sessions.findIndex(s => s === session || (session?.id && s.id === session.id));
  if (idx < 0) return;
  const [removed] = sessions.splice(idx, 1);
  if (selectedDay && !sessions.some(s => s.date === selectedDay)) selectedDay = null;
  reconcileLogsAfterSessionRemoval(state.logs, sessions, removed);
  await Promise.all([saveSessions(), saveLogs()]);
  refreshDraftsAfterRemoval(removed);
  closeModal();
  toast('Sessão apagada');
  if (onRenderAll) onRenderAll();
  else renderHistorico();
}

function confirmDeleteSession(session, onRenderAll) {
  const when = session?.date ? formatDate(session.date) : 'esta sessão';
  openModal(
    '<h3>Apagar sessão?</h3>' +
    '<p class="subtitle" style="margin-bottom:12px">A sessão de ' + esc(when) +
    ' sai do histórico. Volume, última carga e recordes passam a usar só o que restou. As outras sessões não mudam.</p>' +
    '<button type="button" class="btn btn-danger btn-block" id="hist-delete-confirm">Apagar sessão</button>' +
    '<button type="button" class="btn btn-secondary btn-block" id="hist-delete-cancel" style="margin-top:8px">Cancelar</button>'
  );
  const cancel = document.getElementById('hist-delete-cancel');
  const confirm = document.getElementById('hist-delete-confirm');
  if (cancel) cancel.onclick = () => showSessionDetail(session, onRenderAll);
  if (confirm) confirm.onclick = () => deleteSession(session, onRenderAll);
}

function showSessionDetail(session, onRenderAll) {
  const sets = (session.exercises || []).map(ex => {
    const lines = (ex.sets || []).map((s, i) => {
      const parts = ['#' + (i + 1)];
      if (s.warmup) parts.push('Aquecimento');
      if (s.kg != null) parts.push(s.kg + (state.cfg.unit || 'kg'));
      parts.push((s.reps || 0) + ' reps');
      const rir = setRir(s);
      if (rir != null) parts.push('RIR ' + number.format(rir));
      if (s.note) parts.push('· ' + s.note);
      return '<div class="exercise-meta">' + esc(parts.join(' ')) + '</div>';
    }).join('');
    const note = ex.exerciseNote
      ? '<div class="prev-note"><div class="prev-note-kicker">Nota do exercício</div><p class="prev-note-text">' + esc(ex.exerciseNote) + '</p></div>'
      : '';
    return '<div class="card" style="margin-bottom:8px"><div class="card-title">' + esc(ex.name) + '</div>' + note + lines + '</div>';
  }).join('');
  openModal('<h3>' + esc(session.workoutName || 'Sessão') + '</h3>' +
    '<p class="subtitle" style="margin-bottom:12px">' + esc(formatDate(session.date)) +
    (session.week ? ' · Semana ' + esc(session.week) : '') +
    (session.dayId ? ' · ' + esc(dayLabel(session.dayId)) : '') +
    ' · ' +
    (Number(session.durationMin) || Math.round((session.durationSec || 0) / 60)) + ' min · ' +
    number.format(sessionTotals(session).volume) + ' ' + esc(state.cfg.unit || 'kg') + '</p>' +
    (sets || '<div class="empty-state">Sem detalhes de exercícios</div>') +
    '<button type="button" class="btn btn-danger btn-block" id="hist-delete" style="margin-top:12px">Apagar sessão</button>' +
    '<button type="button" class="btn btn-secondary btn-block" id="hist-close" style="margin-top:8px">Fechar</button>');
  const closeBtn = document.getElementById('hist-close');
  const deleteBtn = document.getElementById('hist-delete');
  if (closeBtn) closeBtn.onclick = closeModal;
  if (deleteBtn) deleteBtn.onclick = () => confirmDeleteSession(session, onRenderAll);
}

export function renderHistorico() {
  const el = document.getElementById('screen-historico');
  const sessions = state.sessions || [];
  const today = todayISO();
  const core = getCoreSchedule().filter(id => id !== 'arms');
  const week = summarizeTraining(sessions, core, today);
  const filter = selectedDay || selectedMonth?.slice(0, 7);
  const visible = sessions.map((session, index) => ({ session, index }))
    .filter(({ session }) => !filter || session.date?.startsWith(filter))
    .sort((a, b) => b.session.date.localeCompare(a.session.date));
  const list = visible.map(({ session: s, index }) => {
    const totals = sessionTotals(s);
    const duration = formatDuration(s.durationSec || (s.durationMin || 0) * 60);
    return `<button type="button" class="history-item" data-session="${escAttr(s.id)}" data-index="${index}">
      <span class="history-item-title">${esc(s.workoutName || 'Treino')}
        ${isRestSession(s) ? '<span class="badge">Descanso</span>' : ''}</span>
      <span class="history-item-meta">${esc(formatDate(s.date))}${s.week ? ' · Semana ' + esc(s.week) : ''}
        ${s.dayId ? ' · ' + esc(dayLabel(s.dayId)) : ''} · ${duration} · ${totals.sets} séries · ${number.format(totals.volume)} ${esc(state.cfg.unit || 'kg')}</span>
    </button>`;
  }).join('');
  const title = selectedDay ? formatDate(selectedDay) : selectedMonth ? 'Sessões do mês' : 'Todas as sessões';
  const empty = filter ? 'Nenhuma sessão neste período.' : 'Nenhuma sessão salva ainda. Treine na aba Hoje e salve.';

  el.innerHTML = pageHeader('Histórico') + weekChecklistHtml(week, core) +
    calendarHtml(sessions, today, week.frequency) +
    `<div class="an-title an-sessions"><h2 aria-live="polite">${title} · ${visible.length}</h2>
      ${filter ? '<button type="button" data-month="all">Ver todas</button>' : ''}</div>` +
    (list ? `<div class="card an-list">${list}</div>` : `<div class="empty-state">${empty}</div>`);
}

export function bindHistoricoEvents(root, { onRenderAll } = {}) {
  root.addEventListener('click', (e) => {
    const calendar = e.target.closest('[data-month], [data-date]');
    if (calendar) {
      const { month, date } = calendar.dataset;
      if (month) {
        selectedMonth = month === 'all' ? null : monthStart(
          month === 'today' ? todayISO() : selectedMonth || todayISO(), Number(month) || 0
        );
        selectedDay = null;
      } else {
        selectedDay = selectedDay === date ? null : date;
      }
      renderHistorico();
      const selector = month ? `[data-month="${month === 'all' ? 'today' : month}"]` : `[data-date="${date}"]`;
      root.querySelector(selector)?.focus({ preventScroll: true });
      return;
    }
    const item = e.target.closest('[data-session]');
    if (!item) return;
    const session = (state.sessions || [])[Number(item.dataset.index)];
    if (session) showSessionDetail(session, onRenderAll);
  });
}
