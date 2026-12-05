import { state, saveCfg } from '../store.js';
import { clearExercisePr } from '../performed.js';
import { closeModal, esc, openModal, toast } from '../utils.js';

export function confirmClearExercisePr(performedKey, name, onDone) {
  if (!performedKey) return;
  openModal(
    '<h3>Apagar recorde?</h3>' +
    '<p class="subtitle" style="margin-bottom:12px">O recorde de <b>' + esc(name || 'este exercício') +
    '</b> volta a zero (melhor carga, e1RM e volume). As sessões, a última carga e os outros exercícios ficam como estão.</p>' +
    '<button type="button" class="btn btn-danger btn-block" id="pr-clear-confirm">Apagar recorde</button>' +
    '<button type="button" class="btn btn-secondary btn-block" id="pr-clear-cancel" style="margin-top:8px">Cancelar</button>'
  );
  const cancel = document.getElementById('pr-clear-cancel');
  const confirm = document.getElementById('pr-clear-confirm');
  if (cancel) cancel.onclick = closeModal;
  if (confirm) {
    confirm.onclick = async () => {
      clearExercisePr(state.cfg, performedKey);
      await saveCfg();
      closeModal();
      toast('Recorde apagado');
      if (onDone) onDone();
    };
  }
}
