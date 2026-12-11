// Ядро «Тренировки дня»: состояние навыков, стадии, повторение по Лейтнеру, открытие материала,
// генератор плана. Без UI и без обращений к серверу — всё чистые функции (проверяются в engine.test.mjs).
import { SKILLS, SKILL_BY_ID } from './skills.js';

export const CFG = {
  ALPHA: 0.25,            // вес новой попытки в скользящем среднем mastery
  SUCCESS: 0.8,           // результат попытки ≥ 0.8 считается успешным
  PROMOTE_WINDOW: 8,      // окно попыток для повышения стадии
  PROMOTE_RATE: 0.85,     // доля успехов в окне для повышения
  MIN_SESSIONS: 2,        // повышение — только если успех набран минимум в 2 разных сессиях
  DEMOTE_WINDOW: 6,
  DEMOTE_RATE: 0.55,      // меньше этой доли успехов в окне из 6 → стадия вниз
  READY_MASTERY: 0.7,
  LEITNER_DAYS: [0, 1, 3, 7, 14, 30],
  RECENT_MAX: 20,
  FULL_SLOTS: ['warmup', 'main', 'main', 'main', 'weak', 'final'], // ~15 минут
  MIN_SLOTS: ['warmup', 'weak'],                                   // «только минимум» ~5 минут
  EST_MIN: { interval: 2, vocal: 3 },
};

// ---------- даты (строки YYYY-MM-DD) ----------
export function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
export function diffDays(a, b) { // a − b в днях
  const f = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((f(a) - f(b)) / 86400000);
}

// ---------- состояние навыка ----------
export const newState = (id, unlocked = false) => ({
  id, stage: 1, mastery: 0, box: 1, due: null, attempts: 0, recent: [],
  stageSessions: 0, lastSession: null, changed: null, confusions: {}, unlocked,
});

export const toApi = (s) => ({
  id: s.id, st: s.stage, ms: Math.round(s.mastery * 10000) / 10000, bx: s.box, du: s.due, at: s.attempts,
  rc: s.recent, ss: s.stageSessions, ls: s.lastSession, ch: s.changed, cf: s.confusions, un: s.unlocked,
});
export const fromApi = (r) => ({
  id: r.id, stage: r.st, mastery: r.ms, box: r.bx, due: r.du, attempts: r.at, recent: r.rc || [],
  stageSessions: r.ss || 0, lastSession: r.ls || null, changed: r.ch || null, confusions: r.cf || {}, unlocked: !!r.un,
});

export const isReady = (sk, def) => !!sk && sk.unlocked && sk.stage >= def.readyStage && sk.mastery >= CFG.READY_MASTERY;

// Стартовый набор: открыты только «корни» цепочек
export function initialStates() {
  const st = {};
  SKILLS.forEach((d) => { if (!d.requires) st[d.id] = newState(d.id, true); });
  return st;
}

// Открывает навыки, у которых готов предшественник. Возвращает { states, opened: [id…] }.
export function refreshUnlocks(states) {
  const out = { ...states };
  const opened = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (const d of SKILLS) {
      if (!d.requires || (out[d.id] && out[d.id].unlocked)) continue;
      if (isReady(out[d.requires], SKILL_BY_ID[d.requires])) {
        out[d.id] = { ...(out[d.id] || newState(d.id)), unlocked: true };
        opened.push(d.id);
        changed = true;
      }
    }
  }
  return { states: out, opened };
}

// Первичное заполнение из прогресса, который уже накоплен в приложении
export function seedStates(intervalProgress = {}, vocalLevels = {}, today) {
  const st = initialStates();
  for (const [id, p] of Object.entries(intervalProgress || {})) {
    const def = SKILL_BY_ID[`A:interval:${id}:up`];
    if (!def || !p) continue;
    if (p.mastered) st[def.id] = { ...newState(def.id, true), stage: 2, mastery: 0.75, attempts: 10, box: 2, due: today };
    else if (p.bar > 0) st[def.id] = { ...newState(def.id, true), mastery: 0.5, attempts: 3 };
  }
  for (const [lid, p] of Object.entries(vocalLevels || {})) {
    const def = SKILL_BY_ID[`V:level:${lid}`];
    const stars = p && p.best_stars ? p.best_stars : 0;
    if (!def || stars < 1) continue;
    st[def.id] = {
      ...newState(def.id, true), stage: stars >= 2 ? 2 : 1, mastery: [0.6, 0.75, 0.85][Math.min(3, stars) - 1],
      attempts: Math.min(20, p.attempts || 3), box: 2, due: today,
    };
  }
  return refreshUnlocks(st).states;
}

// ---------- результат блока ----------
// results — число от 0 до 1 на попытку (для интервалов 0/1, для пения — доля попаданий в раунде)
export function applyResults(sk, def, results, { sessionId, today }) {
  const s = { ...sk, recent: [...sk.recent], confusions: { ...sk.confusions } };
  const events = [];
  if (!results.length) return { state: s, events };

  for (const r of results) {
    s.mastery = s.attempts === 0 ? r : (1 - CFG.ALPHA) * s.mastery + CFG.ALPHA * r;
    s.attempts += 1;
    s.recent.push(Math.round(r * 100) / 100);
  }
  if (s.recent.length > CFG.RECENT_MAX) s.recent = s.recent.slice(-CFG.RECENT_MAX);

  if (sessionId && s.lastSession !== sessionId) { s.stageSessions += 1; s.lastSession = sessionId; }

  // Лейтнер: верный блок — следующий «ящик», неверный — на два ящика назад и завтра
  const mean = results.reduce((a, b) => a + b, 0) / results.length;
  if (mean >= CFG.SUCCESS) {
    s.box = Math.min(6, s.box + 1);
    s.due = addDays(today, CFG.LEITNER_DAYS[s.box - 1]);
  } else {
    s.box = Math.max(1, s.box - 2);
    s.due = addDays(today, 1);
  }

  const ok = (r) => r >= CFG.SUCCESS;
  const win = (n) => s.recent.slice(-n);
  const rate = (arr) => arr.filter(ok).length / arr.length;

  if (s.stage < def.maxStage && s.recent.length >= CFG.PROMOTE_WINDOW
      && rate(win(CFG.PROMOTE_WINDOW)) >= CFG.PROMOTE_RATE && s.stageSessions >= CFG.MIN_SESSIONS) {
    events.push({ type: 'promoted', id: s.id, from: s.stage, to: s.stage + 1 });
    s.stage += 1; s.recent = []; s.stageSessions = 0; s.changed = today; s.due = addDays(today, 1);
  } else if (s.stage > 1 && s.recent.length >= CFG.DEMOTE_WINDOW && rate(win(CFG.DEMOTE_WINDOW)) < CFG.DEMOTE_RATE) {
    events.push({ type: 'demoted', id: s.id, from: s.stage, to: s.stage - 1 });
    s.stage -= 1; s.recent = []; s.stageSessions = 0; s.changed = today; s.due = addDays(today, 1);
  }
  return { state: s, events };
}

// Применяет результат целого блока: items = [{ skillId, results, confusions? }]. Возвращает новые состояния + что изменилось.
export function applyBlock(states, items, ctx) {
  let cur = { ...states };
  const touched = new Set();
  const events = [];
  for (const it of items) {
    const def = SKILL_BY_ID[it.skillId];
    const sk = cur[it.skillId];
    if (!def || !sk || !it.results.length) continue;
    const { state, events: ev } = applyResults(sk, def, it.results, ctx);
    if (it.confusions) {
      Object.entries(it.confusions).forEach(([k, n]) => { state.confusions[k] = (state.confusions[k] || 0) + n; });
    }
    cur[it.skillId] = state;
    touched.add(it.skillId);
    events.push(...ev);
  }
  const { states: after, opened } = refreshUnlocks(cur);
  opened.forEach((id) => { touched.add(id); events.push({ type: 'unlocked', id }); });
  return { states: after, touched: [...touched], events };
}

// ---------- план ----------
function rngFromSeed(seed) { // детерминированный генератор: план на день одинаков в превью и в сессии
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  return () => { h += 0x6D2B79F5; let t = Math.imul(h ^ (h >>> 15), 1 | h); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export { rngFromSeed };

const overdue = (sk, today) => {
  if (sk.attempts === 0 || !sk.due) return 0.5;
  return sk.due <= today ? Math.min(1, 0.3 + diffDays(today, sk.due) / 7) : 0;
};
const confusionHit = (sk) => (Object.values(sk.confusions || {}).reduce((a, b) => a + b, 0) >= 3 ? 1 : 0);

export function priorityOf(sk, def, today) {
  const frontier = !isReady(sk, def) ? 1 : 0;
  return 0.40 * (1 - sk.mastery) + 0.30 * overdue(sk, today) + 0.15 * frontier + 0.15 * confusionHit(sk);
}

export function buildPlan({ states, today, mode = 'full', seed = today }) {
  const rng = rngFromSeed(`${seed}|${today}`);
  const baseSlots = mode === 'minimum' ? CFG.MIN_SLOTS : CFG.FULL_SLOTS;

  let cands = SKILLS.filter((d) => states[d.id] && states[d.id].unlocked).map((def) => {
    const sk = states[def.id];
    const ready = isReady(sk, def);
    const fresh = sk.attempts === 0;
    const due = fresh || !sk.due || sk.due <= today;
    return { def, sk, ready, fresh, due, priority: priorityOf(sk, def, today) + rng() * 1e-4 };
  });
  // повторяем освоенное только когда пора; навык, у которого сегодня сменилась стадия, сегодня не повторяем
  const eligible = cands.filter((c) => (!c.ready || c.due) && c.sk.changed !== today);
  if (eligible.length) cands = eligible;

  const byPrio = [...cands].sort((a, b) => b.priority - a.priority);

  // Навыков мало (новичок) — не растягиваем план повторами: каждый навык максимум дважды за сессию.
  // Сначала убираем лишние основные блоки; разминка, слабое место и финал остаются.
  const slots = [...baseSlots];
  const maxBlocks = Math.max(2, byPrio.length * 2);
  while (slots.length > maxBlocks && slots.lastIndexOf('main') > -1) slots.splice(slots.lastIndexOf('main'), 1);
  const used = new Set();
  const take = (list) => {
    const c = list.find((x) => !used.has(x.def.id));
    if (c) used.add(c.def.id);
    return c || null;
  };
  const frontier = byPrio.filter((c) => !c.ready);
  const started = frontier.filter((c) => !c.fresh); // «на границе» и уже начатые: им — первые слоты, новому — отдельный
  const review = byPrio.filter((c) => c.ready && c.due).sort((a, b) => overdue(b.sk, today) - overdue(a.sk, today));
  const fresh = byPrio.filter((c) => c.fresh);
  const attempted = cands.filter((c) => c.sk.attempts > 0);
  const weakList = [...attempted].sort((a, b) => a.sk.mastery - b.sk.mastery);
  const highList = [...attempted].sort((a, b) => b.sk.mastery - a.sk.mastery);

  const picks = {}; // роль → выбранные навыки по порядку
  const add = (role, c) => { if (c) (picks[role] = picks[role] || []).push(c); return c; };
  const wantMain = slots.filter((s) => s === 'main').length;
  if (wantMain >= 1) add('main', take(started) || take(frontier) || take(byPrio));
  if (wantMain >= 2) add('main', take(review) || take(started) || take(frontier) || take(byPrio));
  if (wantMain >= 3) add('main', take(fresh) || take(started) || take(frontier) || take(byPrio));
  add('weak', take(weakList.filter((c) => c.sk.attempts >= 3)) || take(weakList) || take(byPrio));
  // разминка и финал — освоенное; если освоенного пока нет — самые лёгкие (низкая стадия) из оставшихся
  const easy = [...byPrio].sort((a, b) => a.sk.stage - b.sk.stage || b.sk.mastery - a.sk.mastery);
  add('warmup', take(highList) || take(easy));
  if (slots.includes('final')) add('final', take(highList) || take(easy));

  // сборка в порядке слотов; если навыков меньше, чем слотов, добираем повторами лучших по приоритету
  const idx = {};
  let blocks = slots.map((role) => {
    const list = picks[role] || [];
    const i = idx[role] = (idx[role] || 0);
    idx[role] += 1;
    const c = list[i] || byPrio[(i + slots.indexOf(role)) % Math.max(1, byPrio.length)];
    return c ? { c, role } : null;
  }).filter(Boolean);

  // не больше одного блока подряд из одного трека (по возможности); разминку и финал с места не двигаем
  const movable = (r) => r === 'main' || r === 'weak';
  for (let i = 1; i < blocks.length; i++) {
    if (!movable(blocks[i].role) || blocks[i].c.def.track !== blocks[i - 1].c.def.track) continue;
    const j = blocks.findIndex((b, k) => k > i && movable(b.role) && b.c.def.track !== blocks[i - 1].c.def.track);
    if (j > -1) [blocks[i].c, blocks[j].c] = [blocks[j].c, blocks[i].c]; // меняем навыки, роли остаются на своих местах
  }

  const out = blocks.map(({ c, role }) => ({
    skillId: c.def.id, kind: c.def.kind, track: c.def.track, stage: c.sk.stage, role,
    title: c.def.title, est: CFG.EST_MIN[c.def.kind],
  }));
  const firstMain = out.find((b) => b.role === 'main') || out[0];
  return {
    mode, blocks: out, minutes: out.reduce((a, b) => a + b.est, 0),
    goal: firstMain ? (firstMain.kind === 'vocal' ? `пение — ${firstMain.title}` : firstMain.title) : '',
  };
}

// Замена блока кнопкой «другое»: берёт следующий по приоритету навык, которого ещё нет в плане
export function replaceBlock({ states, today, plan, index }) {
  const taken = new Set(plan.blocks.map((b) => b.skillId));
  const cands = SKILLS.filter((d) => states[d.id] && states[d.id].unlocked && !taken.has(d.id))
    .map((def) => ({ def, sk: states[def.id], p: priorityOf(states[def.id], def, today) }))
    .sort((a, b) => b.p - a.p);
  const prev = plan.blocks[index - 1], next = plan.blocks[index + 1];
  const pick = cands.find((c) => c.def.track !== (prev && prev.track) && c.def.track !== (next && next.track)) || cands[0];
  if (!pick) return plan;
  const blocks = plan.blocks.map((b, i) => (i === index ? {
    ...b, skillId: pick.def.id, kind: pick.def.kind, track: pick.def.track, stage: pick.sk.stage,
    title: pick.def.title, est: CFG.EST_MIN[pick.def.kind],
  } : b));
  return { ...plan, blocks, minutes: blocks.reduce((a, b) => a + b.est, 0) };
}
