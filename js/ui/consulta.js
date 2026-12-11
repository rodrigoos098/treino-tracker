import { pageHeader } from '../utils.js';

export function renderConsulta() {
  const el = document.getElementById('screen-consulta');
  if (!el || el.dataset.ready === '1') return;
  el.dataset.ready = '1';
  el.innerHTML = pageHeader('Consulta', 'Caderno completo do plano, no documento original') +
    '<button type="button" class="chip-btn consulta-entry" data-tab="plano">← Programa</button>' +
    '<iframe class="consulta-frame" title="Caderno anual do plano de treino" src="./consulta/plano-treino.html"></iframe>';
}
