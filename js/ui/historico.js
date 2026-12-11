import { state, saveLogs, saveSessions } from '../store.js';
import { pageHeader, formatDate, esc, escAttr, openModal, closeModal, todayISO, toast } from '../utils.js';
import { formatDuration } from '../session.js';
import { reconcileLogsAfterSessionRemoval } from '../performed.js';
import { getWorkoutPlan, isDraftUntouched, seedDraftFromLast, getSchedule, dayLabel, isOptionalDayId } from '../plan.js';

function localISO(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function trainingSessions() {
  return (state.sessions || []).filter(s => !s.isRest);
}

function weekStartISO() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7)); // Monday
  return localISO(start);
}

function weekSessions() {
  const startISO = weekStartISO();
  return trainingSessions().filter(s => s.date >= startISO);
}

function weekSummary() {
  const sessions = weekSessions();
  const volume = sessions.reduce((acc, s) => acc + (s.totalVolume || 0), 0);
  return { count: sessions.length, volume: Math.round(volume) };
}

function weekChecklistHtml() {
  const sessions = weekSessions();
  const done = new Set();
  sessions.forEach(s => {
    if (s.dayId) done.add(s.dayId);
    if (s.workoutId) done.add(s.workoutId);
  });
  const sets = sessions.reduce((acc, s) => acc + (Number(s.totalSets) || 0), 0);
  const chips = getSchedule().map(id => {
    const hit = done.has(id);
    const cls = hit ? (isOptionalDayId(id) ? ' done-optional' : ' done') : '';
    return '<span class="week-chip' + cls + '">' + esc(dayLabel(id)) + '</span>';
  }).join('');
  return '<div class="card week-check">' +
    '<div class="card-header"><span class="card-title">Semana atual</span></div>' +
    '<div class="week-chips" aria-label="Dias feitos nesta semana">' + chips + '</div>' +
    '<div class="week-check-total">' + sets + ' séries válidas nesta semana</div>' +
    '</div>';
}

function streakDays() {
  const dates = [...new Set(trainingSessions().map(s => s.date))].sort().reverse();
  if (!dates.length) return 0;
  let streak = 0;
  const cursor = new Date();
  cursor.setHours(0, 0, 0, 0);
  if (dates[0] !== todayISO()) {
    cursor.setDate(cursor.getDate() - 1);
  }
  for (const d of dates) {
    const iso = localISO(cursor);
    if (d === iso) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    } else if (d < iso) break;
  }
  return streak;
}

function draftEchoesSnapshot(draft, sets) {
  const rows = (draft || []).filter(s => !s.warmup);
  const snap = (sets || []).filter(s => !s.warmup);
  if (!rows.length) return true;
  return rows.every((row, i) => {
    const src = snap[i];
    const repsEmpty = row.reps === '' || row.reps == null;
    const kgEmpty = row.kg === '' || row.kg == null;
    if (!src) return repsEmpty && kgEmpty && !row.done && !row.note && (row.rpe === '' || row.rpe == null);
    const sameKg = String(row.kg ?? '') === String(src.kg ?? '');
    const sameReps = String(row.reps ?? '') === String(src.reps ?? '');
    const sameDone = !!row.done === !!src.done;
    return sameKg && sameReps && sameDone && !row.note;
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
      if (s.warmup) parts.push('W');
      if (s.kg != null) parts.push(s.kg + (state.cfg.unit || 'kg'));
      parts.push((s.reps || 0) + ' reps');
      if (s.rpe != null) parts.push('RPE ' + s.rpe);
      if (s.note) parts.push('· ' + s.note);
      return '<div class="exercise-meta">' + esc(parts.join(' ')) + '</div>';
    }).join('');
    const note = ex.exerciseNote
      ? '<div class="prev-note"><div class="prev-note-kicker">Nota do exercício</div><p class="prev-note-text">' + esc(ex.exerciseNote) + '</p></div>'
      : '';
    return '<div class="card" style="margin-bottom:8px"><div class="card-title">' + esc(ex.name) + '</div>' + note + lines + '</div>';
  }).join('');
  openModal('<h3>' + esc(session.workoutName || 'Sessão') + '</h3>' +
    '<p class="subtitle" style="margin-bottom:12px">' + formatDate(session.date) +
    (session.week ? ' · Semana ' + session.week : '') +
    (session.dayId ? ' · ' + session.dayId : '') +
    ' · ' +
    (session.durationMin || Math.round((session.durationSec || 0) / 60)) + ' min · ' +
    (session.totalVolume || 0) + ' ' + (state.cfg.unit || 'kg') + '</p>' +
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
  const week = weekSummary();
  const streak = streakDays();

  let list = '';
  if (!sessions.length) {
    list = '<div class="empty-state">Nenhuma sessão salva ainda. Treine na aba Hoje e salve.</div>';
  } else {
    list = '<div class="card" style="padding:0">' + sessions.map(s =>
      '<div class="history-item" data-session="' + escAttr(s.id) + '">' +
        '<div class="history-item-title">' + esc(s.workoutName || 'Treino') +
        (s.isRest ? ' <span class="badge">Rest</span>' : '') +
        '</div>' +
        '<div class="history-item-meta">' + formatDate(s.date) +
        (s.week ? ' · Semana ' + s.week : '') +
        (s.dayId ? ' · ' + s.dayId : '') +
        ' · ' + formatDuration(s.durationSec || (s.durationMin || 0) * 60) + ' · ' +
        (s.totalSets || 0) + ' séries · ' + (s.totalVolume || 0) + ' ' + (state.cfg.unit || 'kg') +
        '</div></div>'
    ).join('') + '</div>';
  }

  el.innerHTML = pageHeader('Histórico', 'Sessões salvas no dispositivo') +
    '<div class="stats-row">' +
      '<div class="stat-box"><div class="stat-value">' + week.count + '</div><div class="stat-label">Sessões (semana)</div></div>' +
      '<div class="stat-box"><div class="stat-value">' + week.volume + '</div><div class="stat-label">Volume (semana)</div></div>' +
      '<div class="stat-box"><div class="stat-value">' + streak + '</div><div class="stat-label">Streak (dias)</div></div>' +
    '</div>' + weekChecklistHtml() + list;
}

export function bindHistoricoEvents(root, { onRenderAll } = {}) {
  root.addEventListener('click', (e) => {
    const item = e.target.closest('[data-session]');
    if (!item) return;
    const session = (state.sessions || []).find(s => s.id === item.dataset.session);
    if (session) showSessionDetail(session, onRenderAll);
  });
}
