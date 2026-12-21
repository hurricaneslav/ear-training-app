// «Музыкальный блок» — короткая мелодия в конце каждой полной тренировки (2–3 минуты).
// Зачем: тренер состоит из упражнений на отдельные навыки; этот блок возвращает ощущение музыки —
// ты поёшь настоящую фразу, а не очередную последовательность нот. Прогресс навыков он НЕ меняет:
// это награда и проверка «как оно звучит целиком», а не ещё одна строка в статистике.
//
// Откуда берётся мелодия: из твоих мелодий (раздел «Вокал» → «Свои мелодии») или из четырёх мелодических
// уровней старого вокального раздела («Мелодия I–III», «Минорная мелодия»). Тональность подбирается так,
// чтобы ВСЕ ноты лежали в комфортном диапазоне голоса (range.js); в одной тональности — все попытки блока.
import { LEVELS } from '../vocal/levels.js';
import { melodyToLevel } from '../vocal/melody.js';
import { LIBRARY } from '../vocal/library.js';
import { mkEx, spanOf, tonicFor } from './material.js';
import { fitTonics } from './range.js';
import { noteName, DEG_LABEL } from './theory.js';
import { modeForStage } from './session.js';

export const MUSIC_LEVEL_IDS = [8, 9, 11, 13];   // «Мелодия I», «Минорная мелодия», «Мелодия II», «Мелодия III»
export const MUSIC_FALLBACK_IDS = [0, 3];        // если ни одна мелодия не влезает в узкий диапазон: «Разминка», «Арпеджио»
export const MUSIC_MIN_NOTES = 3;
export const MUSIC_MAX_SEC = 20;                 // своя мелодия длиннее — берём её начало
export const MUSIC_LIB_MAX_SEC = 24;             // из библиотеки — только мелодии, которые целиком короче (иначе блок оборвался бы посреди песни)
export const MUSIC_TARGET_SEC = 150;             // цель по времени блока: ~2.5 минуты
export const MUSIC_MIN_ATTEMPTS = 3;
export const MUSIC_MAX_ATTEMPTS = 5;
export const MUSIC_OVERHEAD_SEC = 8;             // тап «Тест», чтение результата, «Следующая попытка»
export const MUSIC_LEAD_SEC = 2.4;               // как в VocalSession: сначала звучит тоника (MEL0)
// Опора по номеру попытки: сначала подпеваешь (три попытки), «фраза → повтор» и «по памяти» — по одной в конце
export const MUSIC_STAGES = [1, 1, 1, 2, 3];
export const MUSIC_BPM = { min: 50, max: 96 };

const keyOf = (d) => (d.kind === 'level' ? `level:${d.levelId}` : d.kind === 'library' ? `lib:${d.libId}` : `melody:${d.melodyId}`);
export const musicKey = keyOf;

// ---------- мелодия → единый вид { key, name, bpm, tol, events } ----------
const clampBpm = (b) => Math.max(MUSIC_BPM.min, Math.min(MUSIC_BPM.max, b || 72));

export function levelItem(level) {
  let t = 0;
  const events = level.notes.map((n) => {
    const [semi, beats] = Array.isArray(n) ? n : [n, 1];
    const e = { semi, start: t, beats, scored: true };
    t += beats;
    return e;
  });
  return { key: `level:${level.id}`, name: level.name, bpm: clampBpm(level.bpm), tol: level.tol, events, trimmed: false };
}

// Мелодия из библиотеки (vocal/library.js) — уже в событиях {semi,start,beats}
export function libraryItem(entry) {
  return {
    key: `lib:${entry.id}`, name: entry.name, bpm: clampBpm(entry.bpm), tol: entry.tol,
    events: entry.events.map((e) => ({ ...e, scored: true })), trimmed: false,
  };
}
const libSeconds = (e) => (e.totalBeats - e.leadBeats) * (60 / clampBpm(e.bpm));

// Оставляет начало мелодии не длиннее maxSec (по границе ноты)
export function trimEvents(events, bpm, maxSec = MUSIC_MAX_SEC) {
  const beat = 60 / bpm;
  const out = events.filter((e) => (e.start + e.beats) * beat <= maxSec + 1e-9);
  return { events: out, trimmed: out.length < events.length };
}

// melody — ответ GET /vocal/melodies/{id}: { id, name, bpm, tol, notes: [{ midi, start, dur }] } (доли)
export function melodyItem(melody) {
  const lvl = melodyToLevel(melody);
  const bpm = clampBpm(lvl.bpm);
  const { events, trimmed } = trimEvents(lvl.events.map((e) => ({ ...e, scored: true })), bpm);
  return { key: `melody:${melody.id}`, name: melody.name, bpm, tol: lvl.tol, events, trimmed };
}

export const itemFits = (item, range) => item.events.length >= MUSIC_MIN_NOTES && fitTonics(spanOf(item.events), range).length > 0;

// ---------- выбор мелодии на сегодня ----------
// melodies — список из /bootstrap (без нот): [{ id, name, note_count, ... }]; recent — ключи недавних мелодий;
// avoid — дескриптор, который не предлагать («Другое»). Источники: свои мелодии, библиотека (vocal/library.js, короткие), 4 старых мелодических уровня.
// Подходит ли своя мелодия под диапазон, видно только после загрузки нот — это проверяет MusicRunner (и берёт запасной уровень).
export function pickMusic({ range, rng = Math.random, melodies = [], recent = [], avoid = null }) {
  const levelDesc = (ids) => ids.map((id) => LEVELS.find((l) => l.id === id)).filter(Boolean)
    .filter((l) => itemFits(levelItem(l), range)).map((l) => ({ kind: 'level', levelId: l.id, name: l.name }));
  const own = melodies.filter((m) => (m.note_count || 0) >= MUSIC_MIN_NOTES)
    .map((m) => ({ kind: 'melody', melodyId: m.id, name: m.name }));
  const lib = LIBRARY.filter((e) => libSeconds(e) <= MUSIC_LIB_MAX_SEC && itemFits(libraryItem(e), range))
    .map((e) => ({ kind: 'library', libId: e.id, name: e.name }));
  const lv = levelDesc(MUSIC_LEVEL_IDS);
  const notAvoided = (list) => (avoid ? list.filter((d) => keyOf(d) !== keyOf(avoid)) : list);
  const fresh = (list) => notAvoided(list).filter((d) => !recent.includes(keyOf(d)));
  // Сначала выбираем «откуда»: свои мелодии — если они есть, библиотека — основной источник, старые уровни — реже всех
  const pools = [
    { list: own, w: 0.40 }, { list: lib, w: own.length ? 0.40 : 0.65 }, { list: lv, w: own.length ? 0.20 : 0.35 },
  ].filter((p) => p.list.length);
  if (!pools.length) { // ничего не помещается: запасные уровни, а если и они не лезут — блока нет
    const fb = notAvoided(levelDesc(MUSIC_FALLBACK_IDS));
    return fb.length ? fb[Math.min(fb.length - 1, Math.floor(rng() * fb.length))] : null;
  }
  let r = rng() * pools.reduce((a, p) => a + p.w, 0), first = pools[pools.length - 1];
  for (const p of pools) { r -= p.w; if (r <= 0) { first = p; break; } }
  const ordered = [first, ...pools.filter((p) => p !== first).sort((a, b) => b.w - a.w)].map((p) => p.list);
  const tiers = [...ordered.map(fresh), ...ordered.map(notAvoided)];
  for (const t of tiers) if (t.length) return t[Math.min(t.length - 1, Math.floor(rng() * t.length))];
  const fb = notAvoided(levelDesc(MUSIC_FALLBACK_IDS));
  return fb.length ? fb[Math.min(fb.length - 1, Math.floor(rng() * fb.length))] : null;
}

// Блок плана (то, что лежит в plan.blocks): не знает нот своей мелодии — их подгружает MusicRunner
export function musicBlock(desc, est) {
  return {
    skillId: 'M:music', track: 'M', family: 'music', kind: 'music', modality: 'sing', stage: 2, role: 'music',
    title: `Мелодия «${desc.name}»`, est, music: desc,
  };
}

// ---------- упражнение ----------
// ctx: { range, rng, fixedTonic, avoid }. Все попытки блока — в одной тональности (fixedTonic).
export function musicExercise(item, stage, ctx = {}) {
  const c = { rng: Math.random, range: { lo: 43, hi: 64 }, ...ctx };
  const events = item.events.map((e) => ({ ...e, scored: true }));
  const span = spanOf(events);
  const tonic = tonicFor(span, c);
  if (tonic == null) return null;
  const labels = events.length <= 16 ? events.map((e) => DEG_LABEL[((e.semi % 12) + 12) % 12]).join(' ') : '';
  return mkEx(null, {
    tonic, events, bpm: item.bpm, span, cueBeats: 2, drone: 0, preview: stage >= 3,
    prompt: `«${item.name}», тоника ${noteName(tonic)}`, sub: labels,
  });
}

// Сколько попыток уложить в ~2.5 минуты: считаем по ритму экрана пения (тоника 2.4 с + мелодия + 0.6 с; у «фраза → повтор»
// мелодия звучит ещё раз + пауза 2 с) и по времени на нажатия
export function musicAttempts(item, range) {
  let total = 0, n = 0;
  for (let i = 0; i < MUSIC_MAX_ATTEMPTS; i++) {
    const st = MUSIC_STAGES[i];
    const ex = musicExercise(item, st, { range, rng: () => 0.5 });
    if (!ex) break;
    const dur = Math.max(...ex.events.map((e) => e.start + e.beats)) * (60 / ex.bpm);
    const sec = MUSIC_LEAD_SEC + dur + 0.6 + (modeForStage(st) === 'listenFirst' ? dur + 2 : 0) + MUSIC_OVERHEAD_SEC;
    if (n >= MUSIC_MIN_ATTEMPTS && total + sec > MUSIC_TARGET_SEC + 20) break;
    total += sec; n += 1;
    if (n >= MUSIC_MIN_ATTEMPTS && total >= MUSIC_TARGET_SEC - 25) break;
  }
  return { attempts: Math.max(1, n), seconds: Math.round(total) };
}
