// Ядро «Тренировки дня»: состояние навыков, стадии, повторение по Лейтнеру, открытие материала,
// генератор плана. Без UI и без обращений к серверу — всё чистые функции (проверяются в engine.test.mjs).
import { SKILLS, SKILL_BY_ID, publicTitle, hasHear, hasSing, READY_MASTERY, gateOpen } from './skills.js';
import { singFeasible } from './material.js';
import { DEFAULT_RANGE } from './range.js';
import { pickMusic, musicBlock, musicKey } from './music.js';

export const CFG = {
  ALPHA: 0.25,            // вес новой попытки в скользящем среднем mastery
  SUCCESS: 0.8,           // результат попытки ≥ 0.8 считается успешным
  PROMOTE_WINDOW: 8,      // окно попыток для повышения стадии
  PROMOTE_RATE: 0.85,     // доля успехов в окне для повышения
  MIN_SESSIONS: 2,        // повышение — только если успех набран минимум в 2 разных сессиях
  // Со стадии 1 («подпеваешь») переходим на «фразу → повтор» и «по памяти» НЕ быстро: главный режим — подпевание,
  // и пока на нём нет хорошей статистики, остальные режимы должны попадаться по минимуму
  PROMOTE_WINDOW_STAGE1: 20,
  MIN_SESSIONS_STAGE1: 4,
  DEMOTE_WINDOW: 6,
  DEMOTE_RATE: 0.55,      // меньше этой доли успехов в окне из 6 → стадия вниз
  READY_MASTERY,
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
  // Квоты времени по трекам (сумма = 1). Считаются среди ДОСТУПНЫХ треков: пока аккорды или гармония не открыты,
  // их доля делится между остальными пропорционально квотам.
  TRACK_QUOTA: { B: 0.30, D: 0.25, A: 0.20, F: 0.10, C: 0.10, E: 0.05 },
  LEDGER_DECAY: 0.85,      // «память» о потраченном времени: вес прошлых дней падает на 15% в день (≈ окно в неделю)
  CATCHUP_MAX: 5,          // минут: не больше этого «долга» трека учитываем за раз (только что открытый трек не заберёт всё)
  SING_SHARE: 0.8,         // доля блоков, которые идут пением, если навык допускает и слух, и пение
  PLAN_EST: 2.5,           // минут на блок при распределении по трекам (точная оценка блока известна позже)
  MUSIC_EST: 2.5,          // минут на музыкальный блок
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
  stageSessions: 0, lastSession: null, vs: 1, vr: [], vn: 0, vl: null, changed: null, confusions: {}, unlocked,
});

export const toApi = (s) => ({
  id: s.id, st: s.stage, ms: Math.round(s.mastery * 10000) / 10000, bx: s.box, du: s.due, at: s.attempts,
  rc: s.recent, ss: s.stageSessions, ls: s.lastSession, ch: s.changed, cf: s.confusions, un: s.unlocked,
  vo: { vs: s.vs || 1, vr: s.vr || [], vn: s.vn || 0, vl: s.vl || null },
});
export const fromApi = (r) => ({
  id: r.id, stage: r.st, mastery: r.ms, box: r.bx, due: r.du, attempts: r.at, recent: r.rc || [],
  stageSessions: r.ss || 0, lastSession: r.ls || null, changed: r.ch || null, confusions: r.cf || {}, unlocked: !!r.un,
  vs: (r.vo && r.vo.vs) || Math.min(r.st, 2), vr: (r.vo && r.vo.vr) || [], vn: (r.vo && r.vo.vn) || 0, vl: (r.vo && r.vo.vl) || null,
});

export const isReady = (sk, def) => !!sk && sk.unlocked && Math.max(sk.stage, sk.vs || 0) >= def.readyStage && sk.mastery >= CFG.READY_MASTERY;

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
export function applyResults(sk, def, results, ctx) {
  // голосовой результат навыка, который есть и на слух, двигает только стадию голоса
  if (!(ctx.voice && hasHear(def) && hasSing(def))) return applyStage(sk, def, results, ctx);
  const view = { ...sk, stage: sk.vs || 1, recent: sk.vr || [], stageSessions: sk.vn || 0, lastSession: sk.vl || null };
  const { state, events } = applyStage(view, def, results, ctx);
  const { stage, recent, stageSessions, lastSession } = sk;
  return { state: { ...state, stage, recent, stageSessions, lastSession, vs: state.stage, vr: state.recent, vn: state.stageSessions, vl: state.lastSession }, events };
}
function applyStage(sk, def, results, { sessionId, today, fast = false }) {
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

  const slow = s.stage === 1 && !fast; // fast — слух без микрофона: правило «подпеваешь» к нему не относится
  const pw = slow ? CFG.PROMOTE_WINDOW_STAGE1 : CFG.PROMOTE_WINDOW;
  const ms = slow ? CFG.MIN_SESSIONS_STAGE1 : CFG.MIN_SESSIONS;
  if (s.stage < def.maxStage && s.recent.length >= pw
      && rate(win(pw)) >= CFG.PROMOTE_RATE && s.stageSessions >= ms) {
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
    const { state, events: ev } = applyResults(sk, def, it.results, { ...ctx, fast: !!it.fast, voice: !!it.voice });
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

// ---------- «память» затраченного времени по трекам (для квот) ----------
export const TRACKS = ['A', 'B', 'C', 'D', 'E', 'F'];
export const emptyLedger = () => Object.fromEntries(TRACKS.map((t) => [t, 0]));
// minutes по трекам; со временем забывается: за каждый прошедший день вес падает в LEDGER_DECAY раз
export const decayLedger = (ledger, days) => {
  const k = Math.pow(CFG.LEDGER_DECAY, Math.max(0, days));
  return Object.fromEntries(TRACKS.map((t) => [t, ((ledger && ledger[t]) || 0) * k]));
};
export const addToLedger = (ledger, track, minutes) => {
  const l = { ...emptyLedger(), ...(ledger || {}) };
  if (TRACKS.includes(track)) l[track] += minutes;
  return l;
};
// Сколько минут плана/сессии приходится на каждый трек (музыкальный блок — отдельной строкой M)
export function minutesByTrack(blocks) {
  const out = { ...emptyLedger(), M: 0 };
  blocks.forEach((b) => { out[b.track] = (out[b.track] || 0) + b.est; });
  return out;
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
  if (hasSing(def) && opts.mic && (opts.mic !== 'melody' || ['degree', 'mode', 'echo'].includes(def.family)) && sk.stage >= def.singFrom && singFeasible(def, opts.range)) out.push('sing');
  return out;
}

const blockOf = (c, role, modality, extra = {}) => ({
  skillId: c.def.id, track: c.def.track, family: c.def.family, modality, stage: modality === 'sing' && hasHear(c.def) ? c.sk.vs || 1 : c.sk.stage, role, title: c.def.title,
  est: modality === 'hear' ? CFG.EST_MIN.hear : c.def.family === 'motor' ? 2 : CFG.EST_MIN.sing, ...extra,
}); 

function candidatesOf(states, today, opts, { relaxDue = false } = {}) {
  const gate = gateOpen(states); // септаккорды и всё, что от них зависит, — только после освоения ступеней и фраз
  let cands = SKILLS.filter((d) => states[d.id] && states[d.id].unlocked && (!d.gated || gate)).map((def) => {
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

// Способ ответа: где можно петь — в основном поём (акцент тренировки на пении в общем интерфейсе), слух — реже
function chooseModality(c, prevModality, rng) {
  if (c.mods.length === 1) return c.mods[0];
  return rng() < CFG.SING_SHARE ? 'sing' : 'hear';
}

// ---------- квоты по трекам ----------
// Выбор трека для следующего блока: тот, у кого самый большой «долг» перед своей квотой.
// avail — сколько блоков ещё можно взять по каждому треку; base — минуты, уже потраченные (память + текущий план);
// exclude — трек, который не брать (предыдущий блок), если есть из чего выбирать.
// Квота считается среди ДОСТУПНЫХ треков (avail > 0): долг = квота_доля × всего_минут − минут_трека.
export function pickTrack(avail, base, rng, exclude = null) {
  let ts = Object.keys(avail).filter((t) => avail[t] > 0 && CFG.TRACK_QUOTA[t] != null);
  if (exclude && ts.some((t) => t !== exclude)) ts = ts.filter((t) => t !== exclude);
  if (!ts.length) return null;
  const wsum = ts.reduce((a, t) => a + CFG.TRACK_QUOTA[t], 0);
  const total = ts.reduce((a, t) => a + (base[t] || 0), 0);
  let best = null, bv = -Infinity;
  for (const t of ts) {
    const w = CFG.TRACK_QUOTA[t] / wsum;
    const deficit = Math.min(CFG.CATCHUP_MAX, w * total - (base[t] || 0));
    const v = deficit + CFG.TRACK_QUOTA[t] * 1e-2 + rng() * 1e-4; // при равном долге — трек с большей квотой
    if (v > bv) { bv = v; best = t; }
  }
  return best;
}

// Музыкальный блок: мелодия на сегодня (дескриптор; ноты своей мелодии подгружает MusicRunner)
export function buildMusicBlock({ range, rng, music }) {
  const m = music || {};
  const desc = pickMusic({ range, rng, melodies: m.melodies || [], recent: m.recent || [], avoid: m.avoid || null });
  return desc ? musicBlock(desc, CFG.MUSIC_EST) : null;
}

// music: false — без музыкального блока; { melodies, recent } — откуда брать мелодию.
// Музыкальный блок есть в полных тренировках с микрофоном; в «минимуме» (≈5 минут) его нет — это «аварийный» режим.
export function buildPlan({ states, today, mode = 'full', length = 15, seed = today, range = DEFAULT_RANGE, mic = true, ledger = null, music = {} }) {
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
  const N = slots.length;

  const usage = {};
  const use = (c) => { usage[c.def.id] = (usage[c.def.id] || 0) + 1; return c; };
  const isUsed = (c) => (usage[c.def.id] || 0) > 0;
  const frontier = byPrio.filter((c) => !c.ready);
  const started = frontier.filter((c) => !c.fresh);
  const review = byPrio.filter((c) => c.ready && c.due).sort((a, b) => overdue(b.sk, today) - overdue(a.sk, today));
  const fresh = byPrio.filter((c) => c.fresh);
  const attempted = cands.filter((c) => c.sk.attempts > 0);
  const weakList = [...attempted].sort((a, b) => a.sk.mastery - b.sk.mastery);
  const highList = [...attempted].sort((a, b) => b.sk.mastery - a.sk.mastery);
  const easy = [...byPrio].sort((a, b) => a.sk.stage - b.sk.stage || b.sk.mastery - a.sk.mastery);
  const motor = byPrio.filter((c) => c.def.track === 'F');

  // Взять навык ИЗ ЗАДАННОГО ТРЕКА: первый неиспользованный из списков по порядку; иначе любой неиспользованный
  // трека по приоритету; иначе повтор (не больше двух раз за план). null — в треке ничего не осталось.
  const takeIn = (t, ...lists) => {
    for (const l of lists) { const c = l.find((x) => x.def.track === t && !isUsed(x)); if (c) return use(c); }
    let c = byPrio.find((x) => x.def.track === t && !isUsed(x));
    if (c) return use(c);
    c = byPrio.find((x) => x.def.track === t && (usage[x.def.id] || 0) < 2);
    return c ? use(c) : null;
  };
  const takeAny = () => {
    const c = byPrio.find((x) => !isUsed(x)) || byPrio.find((x) => (usage[x.def.id] || 0) < 2) || byPrio[0];
    return use(c);
  };

  // --- 1. частая путаница: слабое место превращается в блок «различай X и Y» (резервируем заранее, он идёт от трека A)
  const weakIdx = slots.indexOf('weak');
  const conf = weakIdx > -1 ? weakList.find((c) => c.mods.includes('hear') && c.def.family === 'interval' && topConfusion(c.sk)) || null : null;

  // --- 2. распределение слотов по трекам: каждый раз — трек с наибольшим долгом перед квотой
  // ёмкость трека: по одному блоку на навык; если навыков в плане меньше, чем слотов (новичок), — по два
  const perSkill = byPrio.length >= N ? 1 : 2;
  const avail = {};
  byPrio.forEach((c) => { avail[c.def.track] = (avail[c.def.track] || 0) + perSkill; });
  const base = { ...emptyLedger(), ...(ledger || {}) };
  const roleTrack = new Array(N).fill(null);
  let toAllocate = N;
  if (conf) { roleTrack[weakIdx] = conf.def.track; avail[conf.def.track] -= 1; base[conf.def.track] += CFG.PLAN_EST; toAllocate -= 1; }
  const pool = [];
  for (let k = 0; k < toAllocate; k++) {
    const t = pickTrack(avail, base, rng) || Object.keys(avail)[0];
    pool.push(t); avail[t] -= 1; base[t] += CFG.PLAN_EST;
  }

  // --- 3. роли → треки. Разминка — моторика (если трек F выпал); остальные позиции раскладываем так, чтобы соседние
  //        блоки были из разных треков (где это возможно), а затем меняем местами, чтобы слабое место досталось треку
  //        с самым слабым навыком, а финал — треку с самым освоенным.
  const trackWeak = (t) => Math.min(Infinity, ...attempted.filter((c) => c.def.track === t).map((c) => c.sk.mastery));
  const trackStrong = (t) => Math.max(-1, ...attempted.filter((c) => c.def.track === t).map((c) => c.sk.mastery));
  const pull = (t) => { const i = pool.indexOf(t); if (i > -1) pool.splice(i, 1); return t; };
  const warmIdx = slots.indexOf('warmup'), finalIdx = slots.indexOf('final');
  const fixed = new Set();
  if (conf) fixed.add(weakIdx);
  if (warmIdx > -1) {
    const w = pool.includes('F') ? 'F' : pool.reduce((a, b) => (trackStrong(b) > trackStrong(a) ? b : a));
    roleTrack[warmIdx] = pull(w); fixed.add(warmIdx);
  }
  for (let p = 0; p < N; p++) { // жадно слева направо: трек, которого осталось больше всего и который не равен соседям
    if (roleTrack[p] != null) continue;
    const nbr = [roleTrack[p - 1], fixed.has(p + 1) ? roleTrack[p + 1] : null].filter(Boolean);
    const count = (t) => pool.filter((x) => x === t).length;
    const uniq = [...new Set(pool)].sort((a, b) => count(b) - count(a) || CFG.TRACK_QUOTA[b] - CFG.TRACK_QUOTA[a]);
    const options = uniq.filter((t) => !nbr.includes(t));
    roleTrack[p] = pull(options.length ? options[0] : uniq[0]);
  }
  const clashes = (arr) => arr.reduce((n, t, i) => n + (i && t === arr[i - 1] ? 1 : 0), 0);
  const swapIf = (a, b) => { // поменять треки местами, если соседей-одинаковых от этого не станет больше
    if (a === b || a < 0 || b < 0 || fixed.has(a) || fixed.has(b) || roleTrack[a] === roleTrack[b]) return;
    const x = [...roleTrack]; [x[a], x[b]] = [x[b], x[a]];
    if (clashes(x) <= clashes(roleTrack)) { roleTrack[a] = x[a]; roleTrack[b] = x[b]; }
  };
  const movable = slots.map((r, p) => p).filter((p) => !fixed.has(p));
  const tracksHere = (ps) => [...new Set(ps.map((p) => roleTrack[p]))];
  if (weakIdx > -1 && !conf) {
    const t = tracksHere(movable).reduce((a, b) => (trackWeak(b) < trackWeak(a) ? b : a));
    swapIf(weakIdx, movable.find((p) => roleTrack[p] === t && p !== weakIdx));
  }
  if (finalIdx > -1) {
    const t = tracksHere(movable.filter((p) => p !== weakIdx)).reduce((a, b) => (trackStrong(b) > trackStrong(a) ? b : a));
    swapIf(finalIdx, movable.find((p) => roleTrack[p] === t && p !== finalIdx && p !== weakIdx));
  }

  // --- 4. навык внутри трека — по роли. Порядок выбора: путаница → разминка → слабое место → основные → финал
  const chosen = new Array(N).fill(null);
  if (conf) chosen[weakIdx] = use(conf);
  if (warmIdx > -1) { const t = roleTrack[warmIdx]; chosen[warmIdx] = (t === 'F' ? takeIn(t, motor) : takeIn(t, highList, easy)) || takeAny(); }
  if (weakIdx > -1 && !conf) chosen[weakIdx] = takeIn(roleTrack[weakIdx], weakList.filter((c) => c.sk.attempts >= 3), weakList) || takeAny();
  let mainK = 0;
  slots.forEach((role, p) => {
    if (role !== 'main') return;
    const t = roleTrack[p], k = mainK++;
    // 1-й основной — начатый навык «на границе», 2-й — повторение по сроку, 3-й — новый материал, дальше — снова граница
    const c = k === 1 ? takeIn(t, review, started) : k === 2 ? takeIn(t, fresh, started) : takeIn(t, started);
    chosen[p] = c || takeIn(t, frontier) || takeAny();
  });
  if (finalIdx > -1) chosen[finalIdx] = takeIn(roleTrack[finalIdx], highList, easy) || takeAny();

  let prev = null;
  const blocks = chosen.map((c, p) => {
    const role = slots[p];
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
  const goal = firstMain ? `${firstMain.modality === 'sing' ? 'пение — ' : ''}${firstMain.modality === 'sing' ? firstMain.title : publicTitle(SKILL_BY_ID[firstMain.skillId])}` : '';

  // --- 5. музыкальный блок — в конце полной тренировки (нужен микрофон; в «минимуме» его нет)
  if (mode === 'full' && mic && music !== false) {
    const mb = buildMusicBlock({ range, rng, music });
    if (mb) blocks.push(mb);
    // в 20-минутной тренировке — две мелодии (акцент на пении музыки), вторая не повторяет первую
    if (mb && length >= 20) {
      const m = music || {};
      const mb2 = buildMusicBlock({ range, rng, music: { ...m, avoid: mb.music, recent: [...(m.recent || []), musicKey(mb.music)] } });
      if (mb2 && musicKey(mb2.music) !== musicKey(mb.music)) blocks.push(mb2);
    }
  }
  return { mode, blocks, minutes: Math.round(blocks.reduce((a, b) => a + b.est, 0) * 10) / 10, goal };
}

// Продолжение тренировки («ещё 5 минут» и бесконечный режим): следующие блоки по той же прогрессии и по тем же квотам.
// ledger — уже с учётом блоков этой сессии. Берём то, что на границе и ещё не освоено, затем новое и просроченное;
// не повторяем навыки последних блоков и не берём подряд два блока из одного трека.
export function nextBlocks({ states, today, count = 2, recent = [], prevModality = null, seed = '', range = DEFAULT_RANGE, mic = true, ledger = null }) {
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
  const base = { ...emptyLedger(), ...(ledger || {}) };
  const out = [];
  const taken = new Set();
  let lastSkill = recent.length ? recent[recent.length - 1] : null;
  let lastTrack = lastSkill && SKILL_BY_ID[lastSkill] ? SKILL_BY_ID[lastSkill].track : null;
  let pm = prevModality;
  for (let i = 0; i < count && order.length; i++) {
    let free = order.filter((x) => !taken.has(x.def.id) && x.def.id !== lastSkill);
    if (!free.length) free = order.filter((x) => x.def.id !== lastSkill);
    if (!free.length) free = order;
    const avail = {};
    free.forEach((x) => { avail[x.def.track] = (avail[x.def.track] || 0) + 1; });
    const t = pickTrack(avail, base, rng, lastTrack);
    const c = free.find((x) => x.def.track === t) || free[0];
    taken.add(c.def.id);
    const modality = chooseModality(c, pm, rng);
    pm = modality;
    const b = blockOf(c, 'extra', modality);
    base[b.track] += b.est;
    out.push(b);
    lastSkill = c.def.id; lastTrack = b.track;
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
    blocks.push({ ...blockOf(c, 'control', modality), stage: Math.max(4, blockOf(c, 'control', modality).stage), control: true });
  }
  return { mode: 'control', blocks, minutes: blocks.reduce((a, b) => a + b.est, 0), goal: 'контрольный срез без подсказок' };
}

// Замена блока кнопкой «другое»: берёт следующий по приоритету навык ИЗ ТОГО ЖЕ ТРЕКА (квота плана сохраняется),
// которого ещё нет в плане; если в треке больше ничего нет — из другого трека. Музыкальный блок меняется на другую мелодию.
export function replaceBlock({ states, today, plan, index, range = DEFAULT_RANGE, mic = true, music = {} }) {
  const cur = plan.blocks[index];
  if (cur && cur.role === 'music') {
    const rng = rngFromSeed(`${today}|music|${index}|${cur.music ? cur.music.name : ''}`);
    const mb = buildMusicBlock({ range, rng, music: { ...music, avoid: cur.music } });
    if (!mb || musicKey(mb.music) === musicKey(cur.music)) return plan;
    return { ...plan, blocks: plan.blocks.map((b, i) => (i === index ? mb : b)) };
  }
  const taken = new Set(plan.blocks.map((b) => b.skillId));
  const cands = candidatesOf(states, today, { range, mic }, { relaxDue: true }).filter((c) => !taken.has(c.def.id))
    .sort((a, b) => b.priority - a.priority);
  const prev = plan.blocks[index - 1], next = plan.blocks[index + 1];
  const pick = cands.find((c) => cur && c.def.track === cur.track)
    || cands.find((c) => c.def.track !== (prev && prev.track) && c.def.track !== (next && next.track)) || cands[0];
  if (!pick) return plan;
  const rng = rngFromSeed(`${today}|${index}|${taken.size}`);
  const modality = chooseModality(pick, prev && prev.modality, rng);
  const blocks = plan.blocks.map((b, i) => (i === index ? blockOf(pick, b.role, modality) : b));
  return { ...plan, blocks, minutes: Math.round(blocks.reduce((a, b) => a + b.est, 0) * 10) / 10 };
}
