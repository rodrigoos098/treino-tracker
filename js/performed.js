import { epley1RM } from './utils.js';

function dayIdsOf(plan) {
  if (Array.isArray(plan?.schedule) && plan.schedule.length) return plan.schedule;
  const weeks = plan?.weeks || {};
  const firstKey = Object.keys(weeks)[0];
  return firstKey ? Object.keys(weeks[firstKey] || {}) : [];
}

function workingSets(sets) {
  return (sets || []).filter(s => !s.warmup);
}

export function normExerciseName(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function slugExerciseName(name) {
  return normExerciseName(name).replace(/\s+/g, '-');
}

/**
 * Map display name → canonical id (prefer a program main id when the
 * same movement appears as a substitute in another week).
 */
export function buildNameCatalog(plan) {
  const byName = new Map();
  const weeks = plan?.weeks || {};
  Object.keys(weeks).forEach(wk => {
    const week = weeks[wk];
    dayIdsOf(plan).forEach(dayId => {
      (week?.[dayId]?.exercises || []).forEach(ex => {
        const n = normExerciseName(ex.name);
        if (n && !byName.has(n)) byName.set(n, ex.id);
      });
    });
  });
  Object.keys(weeks).forEach(wk => {
    const week = weeks[wk];
    dayIdsOf(plan).forEach(dayId => {
      (week?.[dayId]?.exercises || []).forEach(ex => {
        (ex.substitutes || []).forEach(sub => {
          const n = normExerciseName(sub.name);
          if (n && !byName.has(n)) byName.set(n, slugExerciseName(sub.name));
        });
      });
    });
  });
  return byName;
}

export function performedKeyFromName(plan, name, fallbackSlotId) {
  if (!name && fallbackSlotId) return fallbackSlotId;
  const catalog = buildNameCatalog(plan);
  const mapped = catalog.get(normExerciseName(name));
  if (mapped) return mapped;
  const slug = slugExerciseName(name);
  return slug || fallbackSlotId || '';
}

export function performedFromChoice(plan, ex, choice) {
  let name = ex?.name || '';
  let substituteIndex = null;
  if (choice != null && choice !== '' && Number(choice) >= 0) {
    const sub = (ex?.substitutes || [])[Number(choice)];
    if (sub) {
      name = sub.name;
      substituteIndex = Number(choice);
    }
  }
  return {
    name,
    key: performedKeyFromName(plan, name, ex?.id),
    substituteIndex
  };
}

function findSlotInPlan(plan, slotId) {
  const weeks = plan?.weeks || {};
  for (const wk of Object.keys(weeks)) {
    for (const dayId of dayIdsOf(plan)) {
      const found = (weeks[wk][dayId]?.exercises || []).find(e => e.id === slotId);
      if (found) return found;
    }
  }
  for (const day of (plan?.days || [])) {
    const found = (day.exercises || []).find(e => e.id === slotId);
    if (found) return found;
  }
  return null;
}

function inferSubstituteIndex(slotEx, performedName, performedKey) {
  if (!slotEx) return null;
  if (!performedName && !performedKey) return null;
  if (performedName && performedName === slotEx.name) return null;
  if (performedKey && performedKey === slotEx.id && (!performedName || performedName === slotEx.name)) {
    return null;
  }
  if (performedName) {
    const byName = (slotEx.substitutes || []).findIndex(s => s.name === performedName);
    if (byName >= 0) return byName;
  }
  if (performedKey) {
    const byKey = (slotEx.substitutes || []).findIndex(s => slugExerciseName(s.name) === performedKey);
    if (byKey >= 0) return byKey;
  }
  return null;
}

/**
 * Stamp performedName / performedKey / substituteIndex on log entries.
 * Uses session snapshots (which already store the display name) when present.
 * @returns {boolean} whether any entry changed
 */
export function backfillPerformedMeta(logs, sessions, plan) {
  if (!logs || typeof logs !== 'object') return false;
  const fromSessions = new Map();
  (sessions || []).forEach(sess => {
    (sess.exercises || []).forEach(ex => {
      if (!ex?.id || !ex?.name || !sess?.date) return;
      fromSessions.set(sess.date + '|' + ex.id, ex.name);
    });
  });

  let changed = false;
  Object.keys(logs).forEach(slotId => {
    const entries = logs[slotId];
    if (!Array.isArray(entries)) return;
    const slotEx = findSlotInPlan(plan, slotId);
    const slotName = slotEx?.name || slotId;
    entries.forEach(entry => {
      if (!entry || typeof entry !== 'object') return;
      const sessionName = fromSessions.get(entry.date + '|' + slotId);
      const name = entry.performedName || sessionName || slotName;
      const key = performedKeyFromName(plan, name, slotId);
      const subIdx = entry.substituteIndex !== undefined
        ? entry.substituteIndex
        : inferSubstituteIndex(slotEx, name, key);

      if (entry.performedName !== name) {
        entry.performedName = name;
        changed = true;
      }
      if (entry.performedKey !== key) {
        entry.performedKey = key;
        changed = true;
      }
      if (entry.substituteIndex !== subIdx) {
        entry.substituteIndex = subIdx;
        changed = true;
      }
    });
  });
  return changed;
}

export function collectLogSessions(logs, performedKey) {
  if (!performedKey || !logs) return [];
  const out = [];
  Object.keys(logs).forEach(slotId => {
    const entries = logs[slotId];
    if (!Array.isArray(entries)) return;
    entries.forEach(entry => {
      const key = entry?.performedKey || slotId;
      if (key === performedKey) out.push({ ...entry, slotId });
    });
  });
  out.sort((a, b) => {
    const d = String(a.date || '').localeCompare(String(b.date || ''));
    if (d !== 0) return d;
    return 0;
  });
  return out;
}

export function lastSlotLog(logs, slotId) {
  const entries = logs?.[slotId];
  if (!entries || !entries.length) return null;
  return entries[entries.length - 1];
}

export function substituteIndexFromLog(ex, log) {
  if (!ex || !log) return null;
  if (log.substituteIndex != null && log.substituteIndex !== '') {
    const idx = Number(log.substituteIndex);
    if (idx >= 0 && (ex.substitutes || [])[idx]) return idx;
  }
  if (log.performedName) {
    if (log.performedName === ex.name) return null;
    const idx = (ex.substitutes || []).findIndex(s => s.name === log.performedName);
    if (idx >= 0) return idx;
  }
  if (log.performedKey && log.performedKey !== ex.id) {
    const idx = (ex.substitutes || []).findIndex(s => slugExerciseName(s.name) === log.performedKey);
    if (idx >= 0) return idx;
  }
  return null;
}

export function bestSetInSets(sets, bodyweight) {
  let best = null;
  let bestScore = -Infinity;
  workingSets(sets).forEach((set, i) => {
    const kg = Number(set.kg) || 0;
    const reps = Number(set.reps) || 0;
    const e1 = bodyweight ? reps : epley1RM(kg, reps);
    const score = bodyweight ? reps : e1;
    if (score > bestScore || (score === bestScore && kg > (best?.kg || 0))) {
      bestScore = score;
      best = { kg, reps, e1rm: e1, index: i };
    }
  });
  return best;
}

export function analyzePerformedSessions(sessions, bodyweight) {
  if (!sessions?.length) return null;
  const last = sessions[sessions.length - 1];
  let bestSession = last;
  let bestSet = bestSetInSets(last.sets, bodyweight);
  let bestScore = bestSet ? (bodyweight ? bestSet.reps : bestSet.e1rm) : -Infinity;

  let bestKg = 0, bestE1RM = 0, bestVol = 0, bestReps = 0, bestTotalReps = 0;
  sessions.forEach(s => {
    const setBest = bestSetInSets(s.sets, bodyweight);
    let maxKg = 0, vol = 0, maxE1 = 0, maxReps = 0, totalReps = 0;
    workingSets(s.sets).forEach(set => {
      const reps = Number(set.reps) || 0;
      const kg = Number(set.kg) || 0;
      maxReps = Math.max(maxReps, reps);
      totalReps += reps;
      if (!bodyweight) {
        maxKg = Math.max(maxKg, kg);
        vol += kg * reps;
        maxE1 = Math.max(maxE1, epley1RM(kg, reps));
      }
    });
    bestReps = Math.max(bestReps, maxReps);
    bestTotalReps = Math.max(bestTotalReps, totalReps);
    bestKg = Math.max(bestKg, maxKg);
    bestE1RM = Math.max(bestE1RM, maxE1);
    bestVol = Math.max(bestVol, vol);

    const score = setBest ? (bodyweight ? setBest.reps : setBest.e1rm) : -Infinity;
    if (score > bestScore) {
      bestScore = score;
      bestSession = s;
      bestSet = setBest;
    }
  });

  return {
    bodyweight: !!bodyweight,
    bestKg,
    bestE1RM,
    bestVol,
    bestReps,
    bestTotalReps,
    lastDate: last.date,
    sessionCount: sessions.length,
    bestSet,
    bestSession,
    lastSession: last
  };
}

export function setsSignature(sets) {
  return JSON.stringify((sets || []).map(s => ({
    k: s.kg == null || s.kg === '' ? null : Number(s.kg),
    r: Number(s.reps) || 0,
    w: !!s.warmup,
    e: s.rpe == null || s.rpe === '' ? null : Number(s.rpe),
    n: s.note || ''
  })));
}

export function prResetAt(cfg, performedKey) {
  const map = cfg?.prResets;
  if (!performedKey || !map || typeof map !== 'object' || Array.isArray(map)) return 0;
  const n = Number(map[performedKey]);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Legacy rows have no loggedAt, so a reset ignores them. Rows saved after the reset count. */
export function entryCountsForPr(entry, cfg) {
  const key = entry?.performedKey || entry?.slotId;
  if (!key) return true;
  const resetAt = prResetAt(cfg, key);
  if (!resetAt) return true;
  return Number(entry?.loggedAt) > resetAt;
}

export function clearExercisePr(cfg, performedKey, at = Date.now()) {
  if (!cfg || !performedKey) return false;
  if (!cfg.prResets || typeof cfg.prResets !== 'object' || Array.isArray(cfg.prResets)) {
    cfg.prResets = {};
  }
  cfg.prResets[performedKey] = at;
  return true;
}

function restoredLogEntry(date, snap, loggedAt) {
  return {
    date,
    sets: snap.sets || [],
    performedName: snap.name,
    performedKey: snap.performedKey,
    substituteIndex: snap.substituteIndex ?? null,
    exerciseNote: snap.exerciseNote || undefined,
    loggedAt: Number(loggedAt) || Date.now()
  };
}

/**
 * Drop log rows that belong to a removed session and restore the previous
 * same-day snapshot when another session still owns that exercise.
 * Other exercises and unrelated days stay put.
 */
export function reconcileLogsAfterSessionRemoval(logs, remainingSessions, removed) {
  if (!logs || !removed) return false;
  let changed = false;
  const date = removed.date;
  for (const snap of removed.exercises || []) {
    const slotId = snap?.id;
    if (!slotId) continue;
    const others = (remainingSessions || []).filter(s =>
      s && s.date === date && (s.exercises || []).some(e => e && e.id === slotId)
    );
    const hadArray = Array.isArray(logs[slotId]);
    if (!hadArray && !others.length) continue;
    if (!hadArray) logs[slotId] = [];
    const entries = logs[slotId];
    const idx = entries.findIndex(e => e && e.date === date);
    const log = idx >= 0 ? entries[idx] : null;
    const removedSig = setsSignature(snap.sets);
    const logMatchesRemoved = !!(log && setsSignature(log.sets) === removedSig);
    const owner = log && others.find(s => {
      const other = (s.exercises || []).find(e => e && e.id === slotId);
      return other && setsSignature(other.sets) === setsSignature(log.sets);
    });
    if (owner) continue;

    if (!others.length) {
      if (log && logMatchesRemoved) {
        entries.splice(idx, 1);
        if (!entries.length) delete logs[slotId];
        changed = true;
      }
      continue;
    }

    if (log && !logMatchesRemoved) continue;

    const latest = others.slice().sort((a, b) => (Number(b.endedAt) || 0) - (Number(a.endedAt) || 0))[0];
    const other = (latest.exercises || []).find(e => e && e.id === slotId);
    if (!other) continue;
    const restored = restoredLogEntry(date, other, latest.endedAt || latest.startedAt);
    if (idx >= 0) entries[idx] = restored;
    else entries.push(restored);
    changed = true;
  }
  return changed;
}

export { workingSets };
