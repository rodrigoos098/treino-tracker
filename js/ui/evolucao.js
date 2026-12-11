import { state } from '../store.js';
import {
  getChartExercises, getMetricsForExercise, getMetricLabels, getExerciseStats,
  getChartData, renderChartSVG
} from '../charts.js';
import { pageHeader, formatDate, esc, escAttr, todayISO } from '../utils.js';
import { getCoreSchedule, dayLabel } from '../plan.js';
import { addDays, analyzeLifts, summarizeTraining } from '../analytics.js';
import { confirmClearExercisePr } from './pr-actions.js';

const PERIODS = [
  { label: '30d', days: 30 },
  { label: '90d', days: 90 },
  { label: 'Tudo', days: null }
];

let overview = true;
const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const signed = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const prLabels = {
  maxKg: 'Carga', e1rm: 'e1RM', volume: 'Volume', maxReps: 'Melhor série', totalReps: 'Total de reps'
};

function weekCard({ current, previous, completed, volumeChange, start }, core, unit) {
  const progress = core.map(id => {
    const done = current.days.has(id);
    return `<span class="${done ? 'is-done' : ''}" aria-label="${escAttr(dayLabel(id))}: ${done ? 'feito' : 'pendente'}">
      ${done ? '✓ ' : ''}${esc(dayLabel(id))}</span>`;
  }).join('');
  const arms = current.days.has('arms');
  const delta = volumeChange == null ? '' :
    `<span class="an-delta ${volumeChange > 0 ? 'an-positive' : ''}">${signed.format(volumeChange)}%</span>`;
  return `<section class="card an-card an-week">
    <div class="an-title"><h2>Consistência semanal</h2>
      <span>${formatDate(start).slice(0, 5)} – ${formatDate(addDays(start, 6)).slice(0, 5)}</span></div>
    <div class="an-title"><div class="an-metric">${completed}<small> / ${core.length}</small></div>
      <span class="an-optional ${arms ? 'an-positive' : ''}">${arms ? '✓ ' : ''}Arms · opcional</span></div>
    <div class="an-progress" aria-label="Treinos principais">${progress}</div>
    <div class="an-title an-separator"><h2>Volume semanal</h2><span>${current.sets} séries</span></div>
    <div class="an-volume"><strong>${number.format(current.volume)} <small>${unit}</small></strong>${delta}</div>
    <p class="an-note">Semana anterior: ${number.format(previous.volume)} ${unit}</p>
  </section>`;
}

function recordCard(records, unit) {
  const items = records.map(pr => {
    const suffix = ['maxReps', 'totalReps'].includes(pr.metric) ? 'reps' : unit;
    return `<button type="button" class="an-row" data-lift="${escAttr(pr.id)}" data-lift-metric="${pr.metric}">
      <span>${esc(pr.name)}<small>${prLabels[pr.metric]} · ${formatDate(pr.date)}</small></span>
      <strong class="an-gold">${number.format(pr.value)} ${suffix}</strong>
    </button>`;
  }).join('');
  return `<section class="card an-card">
    <div class="an-title"><h2>PRs recentes</h2><span>Recordes pessoais</span></div>
    ${items || '<p class="an-note">Seus próximos recordes de carga, força, volume ou repetições aparecerão aqui.</p>'}
  </section>`;
}

function sparkline(values) {
  if (values.length < 2) return '';
  const min = Math.min(...values), range = Math.max(...values) - min;
  const points = values.map((value, index) => {
    const x = 3 + 70 * index / (values.length - 1);
    const y = range ? 27 - 24 * (value - min) / range : 15;
    return `${x},${y}`;
  });
  return `<svg viewBox="0 0 76 30" aria-hidden="true">
    <polyline points="${points.join(' ')}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
    <circle cx="73" cy="${points.at(-1).split(',')[1]}" r="3" fill="currentColor"/>
  </svg>`;
}

function strengthCard(trends, unit) {
  const items = trends.map(({ name, id, series }) => {
    const last = series.at(-1);
    const delta = last - series.at(-2);
    const change = series.length > 1 ? signed.format(delta) + ' ' + unit : '1ª sessão';
    return `<button type="button" class="an-row" data-lift="${escAttr(id)}" data-lift-metric="e1rm">
      <span>${esc(name)}</span>${sparkline(series)}
      <strong>${number.format(last)} ${unit}<small class="${delta > 0 ? 'an-positive' : ''}">${change}</small></strong>
    </button>`;
  }).join('');
  return `<section class="card an-card">
    <div class="an-title"><h2>Força estimada</h2><span>e1RM · Epley</span></div>
    ${items || '<p class="an-note">Registre carga e repetições no Power ou no Stiff para ver a tendência.</p>'}
    ${items ? '<p class="an-note">Até 8 sessões por exercício. Variação em relação à sessão anterior.</p>' : ''}
  </section>`;
}

function muscleCard(muscles) {
  const rows = muscles.map(([label, count]) => `<div class="an-bar">
    <span>${label}</span><span><i style="width:${100 * count / muscles[0][1]}%"></i></span><strong>${count}</strong>
  </div>`).join('');
  return `<section class="card an-card">
    <div class="an-title"><h2>Séries por grupo muscular</h2><span>Esta semana</span></div>
    ${rows || '<p class="an-note">Nenhuma série válida nesta semana.</p>'}
    ${rows ? '<p class="an-note">Cada série conta apenas para o grupo principal. Inclui o treino opcional.</p>' : ''}
  </section>`;
}

function frequencyCard({ start, frequency }, today) {
  const weeks = 16;
  const first = addDays(start, -7 * (weeks - 1));
  let active = 0;
  const cells = Array.from({ length: 7 * weeks }, (_, i) => {
    const date = addDays(first, i);
    if (date > today) return '<i class="an-future"></i>';
    const count = frequency.get(date) || 0;
    if (count) active++;
    const title = `${formatDate(date)} · ${count} ${count === 1 ? 'treino' : 'treinos'}`;
    return `<i title="${title}" data-level="${Math.min(count, 2)}"></i>`;
  }).join('');
  return `<section class="card an-card">
    <div class="an-title"><h2>Frequência</h2><span>Últimas ${weeks} semanas</span></div>
    <div class="an-map" role="img" aria-label="${active} dias de treino desde ${formatDate(first)}">
      <span>Seg</span><span></span><span>Qua</span><span></span><span>Sex</span><span></span><span>Dom</span>${cells}
    </div>
    <div class="an-map-key"><strong>${active} ${active === 1 ? 'dia ativo' : 'dias ativos'}</strong>
      <i data-level="0"></i>0<i data-level="1"></i>1<i data-level="2"></i>2+ treinos
    </div>
  </section>`;
}

export function renderEvolucao() {
  const el = document.getElementById('screen-evolucao');
  const exercises = getChartExercises();
  const header = pageHeader('Evolução') + `<div class="an-tabs" role="group" aria-label="Exibição">
    <button type="button" data-view="overview" aria-pressed="${overview}">Visão geral</button>
    <button type="button" data-view="exercise" aria-pressed="${!overview}">Por exercício</button>
  </div>`;
  if (overview) {
    const today = todayISO();
    const core = getCoreSchedule().filter(id => id !== 'arms');
    const week = summarizeTraining(state.sessions, core, today);
    const { records, trends } = analyzeLifts(state.logs, exercises, state.cfg, today);
    const unit = esc(state.cfg.unit || 'kg');
    el.innerHTML = header + weekCard(week, core, unit) + recordCard(records, unit) +
      strengthCard(trends, unit) + muscleCard(week.muscles) + frequencyCard(week, today);
    return;
  }
  el.innerHTML = header + exerciseHtml(exercises);
}

function exerciseHtml(exercises) {
  if (!exercises.length) return '<div class="empty-state">Nenhum exercício no programa.</div>';
  const hasLogs = exercises.some(ex => (ex.sessionCount || 0) > 0);
  if (!exercises.some(ex => ex.id === state.chartExercise)) {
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
    return '<option value="' + escAttr(ex.id) + '"' + (ex.id === state.chartExercise ? ' selected' : '') + '>' +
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

  return '<div class="form-group"><label for="chart-exercise-select">Exercício</label><select id="chart-exercise-select">' + options + '</select></div>' +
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
    const view = e.target.closest('[data-view], [data-lift]');
    if (view) {
      overview = view.dataset.view === 'overview';
      if (view.dataset.lift) {
        state.chartExercise = view.dataset.lift;
        state.chartMetric = view.dataset.liftMetric;
        state.chartPeriod = null;
      }
      renderEvolucao();
      root.querySelector('[data-view][aria-pressed="true"]').focus({ preventScroll: true });
      if (view.dataset.lift) root.scrollIntoView({ block: 'start' });
      return;
    }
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
