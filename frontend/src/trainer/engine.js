// Ядро «Тренировки дня»: состояние навыков, стадии, повторение по Лейтнеру, открытие материала,
// генератор плана. Без UI и без обращений к серверу — всё чистые функции (проверяются в engine.test.mjs).
import { SKILLS, SKILL_BY_ID, hasHear, hasSing } from './skills.js';
import { singFeasible } from './material.js';
import { DEFAULT_RANGE } from './range.js';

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
  SLOTS_BY_MIN: {
    10: ['warmup', 'main', 'main', 'weak'],
    15: ['warmup', 'main', 'main', 'main', 'weak', 'final'],
    20: ['warmup', 'main', 'main', 'main', 'main', 'weak', 'final'],
  },
  MIN_SLOTS: ['warmup', 'weak'],                                   // «только минимум» ~5 минут
  EST_MIN: { hear: 2, sing: 3 },
  CONFUSION_FOCUS: 3,      // столько раз спутал одно с другим — повод для блока «различай X и Y»
  CONTROL_EVERY: 10,       // раз в N сессий — контрольный срез без подсказок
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
  SKILLS.forEach((d) => { if (!d.requires.length) st[d.id] = newState(d.id, true); });
  return st;
}

// Открывает навыки, у которых готовы ВСЕ предшественники. Возвращает { states, opened: [id…] }.
export function refreshUnlocks(states) {
  const out = { ...states };
  const opened = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (const d of SKILLS) {
      if (!d.requires.length || (out[d.id] && out[d.id].unlocked)) continue;
      if (d.requires.every((r) => isReady(out[r], SKILL_BY_ID[r]))) {
        out[d.id] = { ...(out[d.id] || newState(d.id)), unlocked: true };
        opened.push(d.id);
        changed = true;
      }
    }
  }
  return { states: out, opened };
}

// Какие навыки нового каталога соответствуют старым 18 уровням вокала (по смыслу упражнения)
const LEVEL_TO_SKILLS = {
  0: ['B:degree:1:major', 'B:degree:5:major', 'B:degree:3:major'],
  1: ['B:degree:4:major', 'B:degree:2:major'],
  2: ['B:degree:6:major', 'B:degree:7:major', 'B:mode:ionian'],
  3: ['C:chord:maj:root'],
  5: ['B:mode:aeolian'],
  6: ['B:mode:pent_major', 'B:mode:pent_minor'],
  14: ['C:bydeg:triad:major'],
  15: ['C:bydeg:triad:minor'],
  16: ['C:bydeg:seventh:major'],
  17: ['C:bydeg:seventh:minor'],
};

// Первичное заполнение из прогресса, который уже накоплен в приложении
export function seedStates(intervalProgress = {}, vocalLevels = {}, today) {
  const st = initialStates();
  const put = (id, o) => { if (SKILL_BY_ID[id]) st[id] = { ...newState(id, true), ...o }; };
  for (const [id, p] of Object.entries(intervalProgress || {})) {
    if (!p) continue;
    if (p.mastered) put(`A:interval:${id}:up`, { stage: 2, mastery: 0.75, attempts: 10, box: 2, due: today });
    else if (p.bar > 0) put(`A:interval:${id}:up`, { mastery: 0.5, attempts: 3 });
  }
  for (const [lid, p] of Object.entries(vocalLevels || {})) {
    const stars = p && p.best_stars ? p.best_stars : 0;
    if (stars < 1) continue;
    (LEVEL_TO_SKILLS[lid] || []).forEach((id) => {
      if (st[id] && st[id].attempts > 0) return;
      put(id, { stage: stars >= 2 ? 2 : 1, mastery: [0.6, 0.75, 0.85][Math.min(3, stars) - 1], attempts: Math.min(20, p.attempts || 3), box: 2, due: today });
    });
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
const topConfusion = (sk) => {
  const e = Object.entries(sk.confusions || {}).sort((a, b) => b[1] - a[1])[0];
  return e && e[1] >= CFG.CONFUSION_FOCUS ? { id: e[0], n: e[1] } : null;
};
const confusionHit = (sk) => (Object.values(sk.confusions || {}).reduce((a, b) => a + b, 0) >= CFG.CONFUSION_FOCUS ? 1 : 0);

export function priorityOf(sk, def, today) {
  const frontier = !isReady(sk, def) ? 1 : 0;
  return 0.40 * (1 - sk.mastery) + 0.30 * overdue(sk, today) + 0.15 * frontier + 0.15 * confusionHit(sk);
}

// Какими способами можно отвечать по навыку сейчас: слух всегда, пение — если есть микрофон, стадия достаточна
// и в диапазоне голоса есть подходящая тональность.
export function modalitiesFor(def, sk, opts) {
  const out = [];
  if (hasHear(def)) out.push('hear');
  if (hasSing(def) && opts.mic && sk.stage >= def.singFrom && singFeasible(def, opts.range)) out.push('sing');
  return out;
}

const blockOf = (c, role, modality, extra = {}) => ({
  skillId: c.def.id, track: c.def.track, family: c.def.family, modality, stage: c.sk.stage, role, title: c.def.title,
  est: modality === 'hear' ? CFG.EST_MIN.hear : c.def.family === 'motor' ? 2 : CFG.EST_MIN.sing, ...extra,
});

function candidatesOf(states, today, opts, { relaxDue = false } = {}) {
  let cands = SKILLS.filter((d) => states[d.id] && states[d.id].unlocked).map((def) => {
    const sk = states[def.id];
    const mods = modalitiesFor(def, sk, opts);
    const ready = isReady(sk, def);
    const fresh = sk.attempts === 0;
    const due = fresh || !sk.due || sk.due <= today;
    return { def, sk, mods, ready, fresh, due, priority: priorityOf(sk, def, today) };
  }).filter((c) => c.mods.length);
  const eligible = cands.filter((c) => (relaxDue || !c.ready || c.due) && c.sk.changed !== today);
  return eligible.length ? eligible : cands;
}

// Способ ответа: чередуем слух и пение, чтобы блоки подряд были разными
function chooseModality(c, prevModality, rng) {
  if (c.mods.length === 1) return c.mods[0];
  const other = c.mods.find((m) => m !== prevModality);
  return rng() < 0.75 ? other : c.mods[0];
}

export function buildPlan({ states, today, mode = 'full', length = 15, seed = today, range = DEFAULT_RANGE, mic = true }) {
  const rng = rngFromSeed(`${seed}|${today}`);
  const opts = { range, mic };
  const baseSlots = mode === 'minimum' ? CFG.MIN_SLOTS : (CFG.SLOTS_BY_MIN[length] || CFG.FULL_SLOTS);
  const cands = candidatesOf(states, today, opts).map((c) => ({ ...c, priority: c.priority + rng() * 1e-4 }));
  const byPrio = [...cands].sort((a, b) => b.priority - a.priority);
  if (!byPrio.length) return { mode, blocks: [], minutes: 0, goal: '' };

  // Навыков мало (новичок) — не растягиваем план повторами: каждый навык максимум дважды за сессию
  const slots = [...baseSlots];
  const maxBlocks = Math.max(2, byPrio.length * 2);
  while (slots.length > maxBlocks && slots.lastIndexOf('main') > -1) slots.splice(slots.lastIndexOf('main'), 1);

  const used = new Set();
  const take = (list) => { const c = list.find((x) => !used.has(x.def.id)); if (c) used.add(c.def.id); return c || null; };
  const frontier = byPrio.filter((c) => !c.ready);
  const started = frontier.filter((c) => !c.fresh);
  const review = byPrio.filter((c) => c.ready && c.due).sort((a, b) => overdue(b.sk, today) - overdue(a.sk, today));
  const fresh = byPrio.filter((c) => c.fresh);
  const attempted = cands.filter((c) => c.sk.attempts > 0);
  const weakList = [...attempted].sort((a, b) => a.sk.mastery - b.sk.mastery);
  const highList = [...attempted].sort((a, b) => b.sk.mastery - a.sk.mastery);
  const easy = [...byPrio].sort((a, b) => a.sk.stage - b.sk.stage || b.sk.mastery - a.sk.mastery);
  const motor = byPrio.filter((c) => c.def.track === 'F');

  const picks = {};
  const add = (role, c) => { if (c) (picks[role] = picks[role] || []).push(c); return c; };
  const wantMain = slots.filter((s) => s === 'main').length;
  const confused = weakList.filter((c) => c.mods.includes('hear') && c.def.family === 'interval' && topConfusion(c.sk));
  const conf = take(confused); // частая путаница — место слабого блока «различай X и Y», резервируем заранее
  const warm = take(motor); // разминка — по возможности моторика (трек F): берём её первой, чтобы основные блоки её не заняли
  // основные блоки: 1-й — начатый навык «на границе», 2-й — повторение по сроку, 3-й — новый материал, дальше — снова граница
  for (let k = 0; k < wantMain; k++) {
    const pickK = k === 1 ? take(review) || take(started) : k === 2 ? take(fresh) || take(started) : take(started);
    add('main', pickK || take(frontier) || take(byPrio));
  }
  // слабое место: сначала навык с частой путаницей (блок «различай X и Y»), потом самый низкий mastery
  add('weak', conf || take(weakList.filter((c) => c.sk.attempts >= 3)) || take(weakList) || take(byPrio));
  // разминка — по возможности моторика (трек F), иначе лёгкое освоенное; финал — освоенное
  add('warmup', warm || take(highList) || take(easy));
  if (slots.includes('final')) add('final', take(highList) || take(easy));

  const idx = {};
  let chosen = slots.map((role) => {
    const list = picks[role] || [];
    const i = idx[role] = (idx[role] || 0);
    idx[role] += 1;
    const c = list[i] || byPrio[(i + slots.indexOf(role)) % byPrio.length];
    return c ? { c, role } : null;
  }).filter(Boolean);

  // не больше одного блока подряд из одного трека (по возможности); разминку и финал с места не двигаем
  const movable = (b) => (b.role === 'main' || b.role === 'weak') && b.c !== conf; // блок «различай X и Y» остаётся на своём месте
  for (let i = 1; i < chosen.length; i++) {
    if (!movable(chosen[i]) || chosen[i].c.def.track !== chosen[i - 1].c.def.track) continue;
    const j = chosen.findIndex((b, k) => k > i && movable(b) && b.c.def.track !== chosen[i - 1].c.def.track);
    if (j > -1) [chosen[i].c, chosen[j].c] = [chosen[j].c, chosen[i].c];
  }

  let prev = null;
  const blocks = chosen.map(({ c, role }) => {
    const modality = chooseModality(c, prev, rng);
    prev = modality;
    const extra = {};
    if (role === 'weak' && modality === 'hear' && c.def.family === 'interval') {
      const tc = topConfusion(c.sk);
      if (tc) extra.focus = { a: c.def.params.iv, b: tc.id };
    }
    return blockOf(c, role, modality, extra);
  });
  const firstMain = blocks.find((b) => b.role === 'main') || blocks[0];
  return {
    mode, blocks, minutes: blocks.reduce((a, b) => a + b.est, 0),
    goal: firstMain ? `${firstMain.modality === 'sing' ? 'пение — ' : ''}${firstMain.title}` : '',
  };
}

// Продолжение тренировки («ещё 5 минут» и бесконечный режим): следующие блоки по той же прогрессии.
// Берём то, что на границе и ещё не освоено, затем новое и просроченное; не повторяем навыки последних блоков.
export function nextBlocks({ states, today, count = 2, recent = [], prevModality = null, seed = '', range = DEFAULT_RANGE, mic = true }) {
  const rng = rngFromSeed(`${seed}|${today}|${recent.length}`);
  const cands = candidatesOf(states, today, { range, mic }, { relaxDue: true })
    .map((c) => ({ ...c, priority: c.priority + rng() * 1e-3 }));
  const recentSet = new Set(recent.slice(-6));
  const pool = cands.filter((c) => !recentSet.has(c.def.id));
  const frontier = pool.filter((c) => !c.ready).sort((a, b) => b.priority - a.priority);
  const rest = pool.filter((c) => c.ready).sort((a, b) => b.priority - a.priority);
  // если свежих навыков меньше, чем нужно блоков, добираем из недавних — по приоритету
  // самый давний — первым, чтобы один и тот же навык не шёл два блока подряд
  const again = cands.filter((c) => recentSet.has(c.def.id))
    .sort((a, b) => recent.lastIndexOf(a.def.id) - recent.lastIndexOf(b.def.id) || b.priority - a.priority);
  const order = [...frontier, ...rest, ...again];
  const out = [];
  const lastTrack = () => (out.length ? out[out.length - 1].track : null);
  let pm = prevModality;
  const taken = new Set();
  for (let i = 0; i < count && order.length; i++) {
    const c = order.find((x) => !taken.has(x.def.id) && x.def.track !== lastTrack()) || order.find((x) => !taken.has(x.def.id)) || order[0];
    taken.add(c.def.id);
    const modality = chooseModality(c, pm, rng);
    pm = modality;
    out.push(blockOf(c, 'extra', modality));
  }
  return out;
}

// Контрольный срез: освоенные навыки без подсказок (стадия не ниже 4); результаты не меняют состояние навыков
export function buildControlPlan({ states, today, range = DEFAULT_RANGE, mic = true, count = 4, seed = today }) {
  const rng = rngFromSeed(`${seed}|control|${today}`);
  const cands = candidatesOf(states, today, { range, mic }, { relaxDue: true })
    .filter((c) => c.ready || c.sk.stage >= 3)
    .map((c) => ({ ...c, priority: rng() }))
    .sort((a, b) => b.priority - a.priority);
  const blocks = [];
  let pm = null;
  const seenTrack = new Set();
  for (const c of cands) {
    if (blocks.length >= count) break;
    if (seenTrack.has(c.def.track) && cands.some((x) => !seenTrack.has(x.def.track) && !blocks.find((b) => b.skillId === x.def.id))) continue;
    const modality = chooseModality(c, pm, rng);
    pm = modality;
    seenTrack.add(c.def.track);
    blocks.push({ ...blockOf(c, 'control', modality), stage: Math.max(4, c.sk.stage), control: true });
  }
  return { mode: 'control', blocks, minutes: blocks.reduce((a, b) => a + b.est, 0), goal: 'контрольный срез без подсказок' };
}

// Замена блока кнопкой «другое»: берёт следующий по приоритету навык, которого ещё нет в плане
export function replaceBlock({ states, today, plan, index, range = DEFAULT_RANGE, mic = true }) {
  const taken = new Set(plan.blocks.map((b) => b.skillId));
  const cands = candidatesOf(states, today, { range, mic }, { relaxDue: true }).filter((c) => !taken.has(c.def.id))
    .sort((a, b) => b.priority - a.priority);
  const prev = plan.blocks[index - 1], next = plan.blocks[index + 1];
  const pick = cands.find((c) => c.def.track !== (prev && prev.track) && c.def.track !== (next && next.track)) || cands[0];
  if (!pick) return plan;
  const rng = rngFromSeed(`${today}|${index}|${taken.size}`);
  const modality = chooseModality(pick, prev && prev.modality, rng);
  const blocks = plan.blocks.map((b, i) => (i === index ? blockOf(pick, b.role, modality) : b));
  return { ...plan, blocks, minutes: blocks.reduce((a, b) => a + b.est, 0) };
}
