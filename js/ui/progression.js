import { state, saveCfg } from '../store.js';
import { currentPerformed } from '../plan.js';
import { collectLogSessions } from '../performed.js';
import { analyzeProgression } from '../progression.js';
import { escAttr, formatDate } from '../utils.js';

const steps = [0.25, 0.5, 1, 1.25, 2, 2.5, 5, 10];
const expanded = new Set();
const fmt = value => value.toLocaleString('pt-BR', { maximumFractionDigits: 2 });

function incrementForKey(key) {
  const step = Number(state.cfg.increments?.[key]);
  return steps.includes(step) ? step : 2.5;
}

export function incrementFor(ex) {
  return incrementForKey(currentPerformed(ex).key);
}

function comparison(recent, unit, bodyweight) {
  if (recent.length < 2) return '';
  const last = recent.at(-1);
  const prev = recent.at(-2);
  const delta = value => (value > 0 ? '+' : '') + fmt(value);
  const load = bodyweight ? '' : `${delta(last.maxKg - prev.maxKg)} ${unit} na carga máxima · `;
  const reps = delta(last.totalReps - prev.totalReps);
  return `<p>Última vs. anterior: <strong>${load}${reps} reps no total</strong></p>`;
}

function historyTable(recent, unit, bodyweight) {
  if (!recent.length) return '<p>Conclua e salve as séries para comparar até 3 sessões.</p>';
  const rows = recent.map(row => {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(row.date) ? formatDate(row.date) : '—';
    const rir = row.meanRir === null ? '—' : fmt(row.meanRir);
    return `<tr><th scope="row">${date}</th><td>${row.loads.length}</td>
      ${bodyweight ? '' : `<td>${fmt(row.maxKg)}</td>`}
      <td>${row.totalReps}</td><td>${rir}</td></tr>`;
  }).join('');
  return `<table aria-label="Últimas sessões com séries válidas concluídas">
    <thead><tr><th>Data</th><th>Séries</th>${bodyweight ? '' : `<th>${unit} máx.</th>`}
      <th>Reps</th><th>RIR médio</th></tr></thead>
    <tbody>${rows}</tbody></table>${comparison(recent, unit, bodyweight)}`;
}

export function progressionPanel(ex) {
  const { key } = currentPerformed(ex);
  const step = incrementForKey(key);
  const unit = state.cfg.unit || 'kg';
  const sessions = collectLogSessions(state.logs, key);
  const { recent, stagnant, deload, suggestion } = analyzeProgression(ex, sessions, step, unit);
  const status = deload ? 'Possível deload' : stagnant ? 'Estagnação' : suggestion ? 'Meta atingida' : '';
  const hint = status || (ex.bodyweight ? 'Peso corporal' : `Passo: ${fmt(step)} ${unit}`);
  let advice = '';
  if (deload) {
    advice = 'Duas quedas seguidas de carga ou repetições, com RIR médio ≤ 1 nas duas últimas sessões. Avalie a recuperação e considere uma semana mais leve (deload).';
  } else if (stagnant) {
    advice = ex.bodyweight ? 'Mesmo total de repetições em 3 sessões. ' : 'Mesmas cargas e total de repetições em 3 sessões. ';
    if (!suggestion) advice += 'Revise o descanso e priorize a faixa de repetições e o RIR do plano.';
  }
  if (suggestion) advice += `Pela última sessão: ${suggestion.message}`;
  if (!advice && recent.at(-1)?.meanRir === null) advice = 'Registre o RIR em todas as séries para avaliar o esforço.';
  const options = steps.map(value =>
    `<option value="${value}"${value === step ? ' selected' : ''}>${fmt(value)} ${escAttr(unit)}</option>`
  ).join('');
  return `<details class="progression" data-progression="${escAttr(key)}"${expanded.has(key) ? ' open' : ''}>
    <summary>Progressão <span>${escAttr(hint)}</span></summary>
    ${historyTable(recent, escAttr(unit), ex.bodyweight)}
    ${advice ? `<p class="progression-advice">${escAttr(advice)}</p>` : ''}
    ${ex.bodyweight ? '' : `<label>Incremento de carga
      <select data-progress-step="${escAttr(key)}">${options}</select></label>`}
  </details>`;
}

export function bindProgression(root, onChange) {
  if (!root || root.dataset.progressionBound) return;
  root.dataset.progressionBound = '1';
  root.addEventListener('toggle', event => {
    const key = event.target.dataset.progression;
    if (!key) return;
    if (event.target.open) expanded.add(key);
    else expanded.delete(key);
  }, true);
  root.addEventListener('change', async event => {
    const key = event.target.dataset.progressStep;
    const step = Number(event.target.value);
    if (!key || !steps.includes(step)) return;
    state.cfg.increments = { ...state.cfg.increments, [key]: step };
    await saveCfg();
    onChange();
  });
}
