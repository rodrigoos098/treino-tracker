import { state, loadAll, saveMeta, loadActiveDraft, clearActiveDraft } from './store.js';
import { getWorkoutPlan, getSchedule } from './plan.js';
import { activeSession, restoreActiveSession, armForegroundGestures } from './session.js';
import { closeModal } from './utils.js';
import { renderHoje, bindHojeEvents } from './ui/hoje.js';
import { renderPlano, bindPlanoEvents } from './ui/plano.js';
import { renderEvolucao, bindEvolucaoEvents } from './ui/evolucao.js';
import { renderHistorico, bindHistoricoEvents } from './ui/historico.js';
import { renderConfig, bindConfigEvents } from './ui/config.js';
import { renderConsulta } from './ui/consulta.js';

function renderAll() {
  renderHoje();
  renderPlano();
  renderEvolucao();
  renderHistorico();
  renderConfig();
}

function setActiveTab(tab) {
  state.activeTab = tab;
  document.getElementById('settings').hidden = tab === 'config';
  document.querySelectorAll('#nav button').forEach(b => {
    const selected = b.dataset.tab === (tab === 'consulta' ? 'plano' : tab);
    b.classList.toggle('active', selected);
    if (selected) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  const screen = document.getElementById('screen-' + tab);
  if (screen) screen.classList.add('active');
  if (tab === 'historico') renderHistorico();
  if (tab === 'evolucao') renderEvolucao();
  if (tab === 'config') renderConfig();
  if (tab === 'hoje') renderHoje();
  if (tab === 'plano') renderPlano();
  if (tab === 'consulta') renderConsulta();
  window.scrollTo(0, 0);
}

function bindNav() {
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-tab]');
    if (!btn) return;
    setActiveTab(btn.dataset.tab);
  });
}

function bindModal() {
  document.getElementById('modal-overlay').addEventListener('click', (e) => {
    if (e.target.id === 'modal-overlay') closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });
}

function showUpdateBanner(reg) {
  const banner = document.getElementById('update-banner');
  if (!banner) return;
  banner.classList.add('show');
  const btn = document.getElementById('update-reload');
  if (!btn) return;
  btn.onclick = () => {
    if (reg.waiting) {
      reg.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
    window.location.reload();
  };
}

async function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.register('./sw.js');
    reg.update().catch(() => {});

    if (reg.waiting) showUpdateBanner(reg);

    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          showUpdateBanner(reg);
        }
      });
    });

    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });
  } catch {
    /* ignore */
  }
}

function applyActiveDraft(draft) {
  if (!draft || typeof draft !== 'object') return;
  if (draft.draftSets && typeof draft.draftSets === 'object' && !Array.isArray(draft.draftSets)) {
    const next = {};
    Object.entries(draft.draftSets).forEach(([key, rows]) => {
      if (Array.isArray(rows)) next[key] = rows;
    });
    state.draftSets = next;
  }
  if (draft.substituteChoice && typeof draft.substituteChoice === 'object' && !Array.isArray(draft.substituteChoice)) {
    state.substituteChoice = draft.substituteChoice;
  }
  if (draft.exerciseNotes && typeof draft.exerciseNotes === 'object' && !Array.isArray(draft.exerciseNotes)) {
    const notes = {};
    Object.entries(draft.exerciseNotes).forEach(([id, text]) => {
      if (typeof text === 'string') notes[id] = text;
    });
    state.exerciseNotes = notes;
  }
  if (typeof draft.selectedWorkout === 'string' && getWorkoutPlan(draft.selectedWorkout)) {
    state.selectedWorkout = draft.selectedWorkout;
  }
}

async function init() {
  await loadAll();
  const draft = loadActiveDraft();
  const firstDay = getSchedule()[0] || 'legs';
  state.selectedWorkout = state.cfg.currentDay || firstDay;
  if (!getWorkoutPlan(state.selectedWorkout)) {
    state.selectedWorkout = firstDay;
    state.cfg.currentDay = firstDay;
  }
  const startedAt = draft?.activeSession?.startedAt;
  if (startedAt && state.sessions.some(s => s.startedAt === startedAt)) {
    // A aba pode ter fechado depois do commit, mas antes da limpeza do rascunho.
    clearActiveDraft();
  } else if (draft) {
    applyActiveDraft(draft);
    if (draft.activeSession) await restoreActiveSession(draft.activeSession);
  }
  if (activeSession.startedAt && activeSession.workoutId && getWorkoutPlan(activeSession.workoutId)) {
    state.selectedWorkout = activeSession.workoutId;
  }
  if (state.meta && !state.meta.migratedAt) {
    state.meta.migratedAt = new Date().toISOString();
    await saveMeta();
  }

  const onRenderAll = () => renderAll();

  armForegroundGestures();
  bindNav();
  bindModal();
  bindHojeEvents(document.getElementById('screen-hoje'), { onRenderAll });
  bindPlanoEvents(document.getElementById('screen-plano'), { onRenderAll, setActiveTab });
  bindEvolucaoEvents(document.getElementById('screen-evolucao'), { onRenderAll });
  bindHistoricoEvents(document.getElementById('screen-historico'), { onRenderAll });
  bindConfigEvents(document.getElementById('screen-config'), { onRenderAll });

  setActiveTab(state.activeTab || 'hoje');
  registerSW();
}

init().catch((err) => {
  console.error(err);
  const app = document.getElementById('app');
  if (app) {
    app.innerHTML = '<div class="empty-state" style="padding:40px 20px">Erro ao carregar. Recarregue a página.<br><small>' +
      String(err?.message || err) + '</small></div>';
  }
});
