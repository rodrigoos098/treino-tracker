import { toast } from './utils.js';

const TAG = 'treino-rest';
let stepSec = 1;
let lastBucket = null;
let lastBody = '';
let trackInForeground = true;
let toldLimitation = false;
let limitation = '';
let inFlight = false;
let pending = null;
let regCached = null;
let pageNote = null;
let staleStreak = 0;
let failStreak = 0;

export function restNotifyStepSec() {
  return stepSec;
}

export function describeRestNotifyLimit() {
  if (stepSec > 1) {
    return limitation || 'O navegador não atualizou o texto da notificação a cada segundo. O tempo restante é reescrito a cada 5 segundos.';
  }
  return 'A notificação reescreve o tempo restante a cada segundo.';
}

export function notifyBucket(remainingSec, step = stepSec) {
  const size = step > 1 ? step : 1;
  return Math.floor(Math.max(0, remainingSec) / size);
}

function formatClock(totalSec) {
  const s = Math.max(0, Math.floor(Number(totalSec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
}

function noteBackoff() {
  if (stepSec > 1) return;
  stepSec = 5;
  lastBucket = null;
  limitation = 'O navegador não atualizou o texto da notificação a cada segundo. O tempo restante é reescrito a cada 5 segundos.';
  if (!toldLimitation) {
    toldLimitation = true;
    toast('Notificação de descanso atualiza a cada 5 segundos neste navegador.');
  }
}

function iconUrl() {
  try {
    return new URL('icons/icon-192.png', document.baseURI).href;
  } catch {
    return undefined;
  }
}

async function registration() {
  if (regCached) return regCached;
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise(resolve => setTimeout(() => resolve(null), 1200))
    ]);
    if (reg) regCached = reg;
    return reg || null;
  } catch {
    return null;
  }
}

async function readBody() {
  const reg = await registration();
  if (!reg?.getNotifications) return null;
  try {
    const list = await reg.getNotifications({ tag: TAG });
    return list[0]?.body || null;
  } catch {
    return null;
  }
}

async function verifyBody(snapshot) {
  if (stepSec > 1) return;
  if (snapshot !== lastBody) return;
  const got = await readBody();
  if (snapshot !== lastBody) return;
  if (!got) return;
  if (got !== snapshot) {
    staleStreak += 1;
    if (staleStreak >= 3) noteBackoff();
  } else {
    staleStreak = 0;
  }
}

function showPageNotification(title, body, silent) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
  try {
    if (pageNote) {
      pageNote.close();
      pageNote = null;
    }
    pageNote = new Notification(title, {
      body,
      tag: TAG,
      silent: !!silent,
      lang: 'pt-BR',
      icon: iconUrl()
    });
    return true;
  } catch {
    return false;
  }
}

async function deliver(title, body, silent) {
  const reg = await registration();
  if (reg?.showNotification) {
    try {
      await reg.showNotification(title, {
        body,
        tag: TAG,
        renotify: false,
        silent: !!silent,
        lang: 'pt-BR',
        icon: iconUrl()
      });
      failStreak = 0;
      verifyBody(body);
      return;
    } catch {
      failStreak += 1;
      if (failStreak >= 2) noteBackoff();
    }
  }
  if (!showPageNotification(title, body, silent)) {
    failStreak += 1;
    if (failStreak >= 2) noteBackoff();
  } else {
    failStreak = 0;
  }
}

function flush(title, body, silent) {
  if (inFlight) {
    pending = { title, body, silent };
    return;
  }
  inFlight = true;
  deliver(title, body, silent).finally(() => {
    inFlight = false;
    if (pending) {
      const next = pending;
      pending = null;
      flush(next.title, next.body, next.silent);
    }
  });
}

function canUpdateNow() {
  if (typeof document === 'undefined') return true;
  if (document.visibilityState === 'hidden') return true;
  return trackInForeground;
}

export function beginRestNotification() {
  trackInForeground = true;
  lastBucket = null;
}

export function askRestNotificationPermission(onGranted) {
  if (typeof Notification === 'undefined') return;
  if (Notification.permission === 'granted') {
    if (onGranted) onGranted();
    return;
  }
  if (Notification.permission !== 'default') return;
  let pendingPermission;
  try {
    pendingPermission = Notification.requestPermission();
  } catch {
    return;
  }
  Promise.resolve(pendingPermission).then((result) => {
    if (result === 'granted' && onGranted) onGranted();
  }).catch(() => {});
}

export function syncRestNotification(remainingSec, opts = {}) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const remaining = Math.max(0, Math.ceil(Number(remainingSec) || 0));
  if (remaining <= 0) return;
  if (!opts.force && !canUpdateNow()) return;
  const bucket = notifyBucket(remaining);
  if (!opts.force && bucket === lastBucket) return;
  lastBucket = bucket;
  const body = 'Faltam ' + formatClock(remaining);
  lastBody = body;
  flush('Descanso', body, true);
}

export function finishRestNotification() {
  lastBucket = null;
  const visible = typeof document !== 'undefined' && document.visibilityState === 'visible';
  if (visible && !trackInForeground) {
    dismissRestNotification();
    return;
  }
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const body = 'Hora da próxima série';
  lastBody = body;
  flush('Descanso finalizado', body, false);
}

export function noteRestForegrounded() {
  trackInForeground = false;
  dismissRestNotification();
}

export function noteRestBackgrounded() {
  trackInForeground = true;
}

export function dismissRestNotification() {
  lastBucket = null;
  if (pageNote) {
    try { pageNote.close(); } catch { /* ignore */ }
    pageNote = null;
  }
  Promise.resolve(registration()).then(reg => {
    if (!reg?.getNotifications) return;
    reg.getNotifications({ tag: TAG }).then(list => {
      list.forEach(note => {
        try { note.close(); } catch { /* ignore */ }
      });
    }).catch(() => {});
  });
}
