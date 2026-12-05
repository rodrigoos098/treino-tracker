import { state } from '../store.js';
import {
  getChartExercises, getMetricsForExercise, getMetricLabels, getExerciseStats,
  getChartData, renderChartSVG
} from '../charts.js';
import { pageHeader, formatDate, esc } from '../utils.js';
import { confirmClearExercisePr } from './pr-actions.js';

const PERIODS = [
  { label: '30d', days: 30 },
  { label: '90d', days: 90 },
  { label: 'Tudo', days: null }
];

export function renderEvolucao() {
  const el = document.getElementById('screen-evolucao');
  const exercises = getChartExercises();
  const hasLogs = exercises.some(ex => (ex.sessionCount || 0) > 0);

  if (!exercises.length) {
    el.innerHTML = pageHeader('Evolução') + '<div class="empty-state">Nenhum exercício no programa.</div>';
    return;
  }

  if (!state.chartExercise) {
    const firstWithData = exercises.find(ex => (ex.sessionCount || 0) > 0);
    state.chartExercise = firstWithData?.id || exercises[0].id;
  }

  const availableMetrics = getMetricsForExercise(state.chartExercise);
  if (!availableMetrics.includes(state.chartMetric)) {
    state.chartMetric = availableMetrics[0];
  }

  const period = state.chartPeriod === null || state.chartPeriod === undefined
    ? null
    : Number(state.chartPeriod);

  const stats = getExerciseStats(state.chartExercise);
  const data = getChartData(state.chartExercise, state.chartMetric, period);
  const metricLabels = getMetricLabels(state.chartExercise);

  const options = exercises.map(ex => {
    const count = ex.sessionCount || 0;
    return '<option value="' + ex.id + '"' + (ex.id === state.chartExercise ? ' selected' : '') + '>' +
      esc(ex.name) + (count ? ' (' + count + ')' : '') + '</option>';
  }).join('');

  let statsHtml = '';
  if (stats) {
    const dash = '—';
    if (stats.bodyweight) {
      statsHtml = '<div class="stats-row">' +
        '<div class="stat-box"><div class="stat-value">' + (stats.hasPr ? stats.bestReps : dash) + '</div><div class="stat-label">Melhor reps (série)</div></div>' +
        '<div class="stat-box"><div class="stat-value">' + (stats.hasPr ? stats.bestTotalReps : dash) + '</div><div class="stat-label">Melhor total</div></div>' +
        '<div class="stat-box"><div class="stat-value">' + stats.sessionCount + '</div><div class="stat-label">Sessões</div></div>' +
        '<div class="stat-box"><div class="stat-value">' + formatDate(stats.lastDate) + '</div><div class="stat-label">Último treino</div></div></div>';
    } else {
      statsHtml = '<div class="stats-row">' +
        '<div class="stat-box"><div class="stat-value">' + (stats.hasPr ? stats.bestKg + state.cfg.unit : dash) + '</div><div class="stat-label">Melhor carga</div></div>' +
        '<div class="stat-box"><div class="stat-value">' + (stats.hasPr ? Math.round(stats.bestE1RM) + state.cfg.unit : dash) + '</div><div class="stat-label">Melhor e1RM</div></div>' +
        '<div class="stat-box"><div class="stat-value">' + stats.sessionCount + '</div><div class="stat-label">Sessões</div></div>' +
        '<div class="stat-box"><div class="stat-value">' + formatDate(stats.lastDate) + '</div><div class="stat-label">Último treino</div></div></div>';
    }
    if (stats.hasPr) {
      statsHtml += '<button type="button" class="btn btn-danger btn-block" id="clear-pr" style="margin-top:12px">Apagar recorde deste exercício</button>';
    } else if (stats.prCleared) {
      statsHtml += '<p class="subtitle">Recorde apagado. A próxima sessão define um novo. O histórico e a última carga continuam.</p>';
    }
  }

  const periodTabs = PERIODS.map(p => {
    const active = (p.days === null && period === null) || p.days === period;
    return '<button class="chart-tab' + (active ? ' active' : '') + '" data-period="' +
      (p.days === null ? 'all' : p.days) + '">' + p.label + '</button>';
  }).join('');

  const tabs = availableMetrics.map(m =>
    '<button class="chart-tab' + (state.chartMetric === m ? ' active' : '') + '" data-metric="' + m + '">' +
    metricLabels[m] + '</button>'
  ).join('');

  el.innerHTML = pageHeader('Evolução', 'Acompanhe seu progresso ao longo do tempo') +
    '<div class="form-group"><label>Exercício</label><select id="chart-exercise-select">' + options + '</select></div>' +
    statsHtml +
    '<div class="period-tabs">' + periodTabs + '</div>' +
    '<div class="chart-container"><div class="chart-tabs">' + tabs + '</div>' +
    renderChartSVG(data, state.cfg.unit) +
    '<p class="subtitle" style="margin-top:8px">' +
    (stats?.prCleared
      ? 'Pontos dourados = recorde depois de apagar. A linha mantém o histórico.'
      : 'Pontos dourados = PR no período') +
    '</p></div>' +
    (!hasLogs ? '<div class="empty-state">Registre seu primeiro treino na aba Hoje para ver os gráficos.</div>' : '');
}

export function bindEvolucaoEvents(root, { onRenderAll } = {}) {
  root.addEventListener('change', (e) => {
    if (e.target.id === 'chart-exercise-select') {
      state.chartExercise = e.target.value;
      const metrics = getMetricsForExercise(state.chartExercise);
      if (!metrics.includes(state.chartMetric)) state.chartMetric = metrics[0];
      renderEvolucao();
    }
  });

  root.addEventListener('click', (e) => {
    if (e.target.id === 'clear-pr') {
      const key = state.chartExercise;
      const found = getChartExercises().find(ex => ex.id === key);
      confirmClearExercisePr(key, found?.name || 'este exercício', () => onRenderAll?.());
      return;
    }
    const periodBtn = e.target.closest('[data-period]');
    if (periodBtn) {
      const raw = periodBtn.dataset.period;
      state.chartPeriod = raw === 'all' ? null : Number(raw);
      renderEvolucao();
      return;
    }
    const chartTab = e.target.closest('[data-metric]');
    if (chartTab) {
      state.chartMetric = chartTab.dataset.metric;
      renderEvolucao();
    }
  });
}
