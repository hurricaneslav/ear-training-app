// Состояние тренера поверх общего кэша данных (data.js): навыки и мета живут в data.trainer, здесь — перевод
// между серверным видом (короткие ключи) и рабочим видом движка, миграция и настройки на устройстве.
import { api } from '../api.js';
import { getData, loadData, patchData } from '../data.js';
import { initialStates, refreshUnlocks, seedStates, fromApi, toApi, decayLedger, addToLedger, emptyLedger, diffDays } from './engine.js';
import { loadRange, saveRange, clampRange } from './range.js';
import { localDay } from '../streak.js';

const NEW_CATALOG = /^[BCDEF]:/;
let memo = { src: null, states: null };

function build(d) {
  const skills = (d.trainer && d.trainer.skills) || [];
  const loaded = Object.fromEntries(skills.map((r) => [r.id, fromApi(r)]));
  return refreshUnlocks({ ...initialStates(), ...loaded }).states;
}

// Рабочее состояние навыков из кэша (мгновенно, без сети)
export function peekStates() {
  const d = getData();
  if (!d || !d.trainer) return null;
  if (memo.src !== d.trainer) memo = { src: d.trainer, states: build(d) };
  return memo.states;
}
export const peekMeta = () => { const d = getData(); return d && d.trainer ? d.trainer.meta : null; };

export const setStates = (states) => patchData((d) => ({ ...d, trainer: { ...d.trainer, skills: Object.values(states).map(toApi) } }));
export const patchMeta = (p) => patchData((d) => ({ ...d, trainer: { ...d.trainer, meta: { ...(d.trainer.meta || {}), ...p } } }));

const NOMIC = 'trainer_nomic';
export const getNoMic = () => { try { return localStorage.getItem(NOMIC) === '1'; } catch (e) { return false; } };
export const setNoMic = (v) => { try { localStorage.setItem(NOMIC, v ? '1' : '0'); } catch (e) { /* не страшно */ } };

// голосом только мелодии (ступени-мотивы, гаммы, фразы), остальное на слух
export const getMelodyOnly = () => { try { return localStorage.getItem('trainer_melody') === '1'; } catch (e) { return false; } };
export const setMelodyOnly = (v) => { try { localStorage.setItem('trainer_melody', v ? '1' : '0'); } catch (e) { /* не страшно */ } };

const MIN_KEY = 'trainer_minutes';
export const getMinutes = () => { try { const v = Number(localStorage.getItem(MIN_KEY)); return [10, 15, 20].includes(v) ? v : 15; } catch (e) { return 15; } };
export const setMinutes = (v) => { try { localStorage.setItem(MIN_KEY, String(v)); } catch (e) { /* не страшно */ } };

// «Память» о том, сколько минут ушло на каждый трек (для квот плана). Лежит только на устройстве: это не прогресс,
// а скользящая сводка за ~неделю (вес прошлых дней падает на 15% в день). Нет данных — все нули, план идёт строго по квотам.
const LEDGER_KEY = 'trainer_track_ledger';
export function getLedger(day = localDay()) {
  try {
    const raw = JSON.parse(localStorage.getItem(LEDGER_KEY));
    if (raw && raw.day && raw.v) return decayLedger(raw.v, Math.max(0, diffDays(day, raw.day)));
  } catch (e) { /* нет сохранённого */ }
  return emptyLedger();
}
export function addLedger(track, minutes, day = localDay()) {
  const next = addToLedger(getLedger(day), track, minutes);
  try { localStorage.setItem(LEDGER_KEY, JSON.stringify({ day, v: next })); } catch (e) { /* не страшно */ }
  return next;
}

// Недавние мелодии музыкального блока (ключи «level:8», «melody:12»), чтобы мелодии не повторялись подряд
const MUSIC_KEY = 'trainer_music_recent';
export const getMusicRecent = () => { try { const v = JSON.parse(localStorage.getItem(MUSIC_KEY)); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
export function pushMusicRecent(key, keep = 3) {
  const next = [...getMusicRecent().filter((k) => k !== key), key].slice(-keep);
  try { localStorage.setItem(MUSIC_KEY, JSON.stringify(next)); } catch (e) { /* не страшно */ }
  return next;
}

// Диапазон голоса: сервер главнее (если там уже есть), иначе локальный/по умолчанию
export const voiceRange = () => { const m = peekMeta(); return m && m.voice ? clampRange(m.voice) : loadRange(); };
export const hasVoiceRange = () => !!(peekMeta() && peekMeta().voice);
export function updateVoiceRange(r) {
  const v = saveRange(r);
  patchMeta({ voice: v });
  api.setTrainerMeta({ voice_lo: v.lo, voice_hi: v.hi }).catch(() => {});
  return v;
}

// Новый каталог навыков заводим один раз: из накопленного прогресса (интервалы и 18 вокальных уровней).
// Строки старого каталога (V:level:*) игнорируются, интервальные сохраняются.
function migrateIfNeeded(d) {
  const skills = (d.trainer && d.trainer.skills) || [];
  if (skills.some((r) => NEW_CATALOG.test(r.id))) return;
  const loaded = Object.fromEntries(skills.map((r) => [r.id, fromApi(r)]));
  const seeded = seedStates(d.intervals || {}, (d.vocal && d.vocal.levels) || {}, localDay());
  const merged = refreshUnlocks({ ...seeded, ...loaded }).states;
  setStates(merged);
  api.seedTrainer(Object.values(seeded).filter((s) => !loaded[s.id]).map(toApi)).catch(() => {});
}

// opts.maxAgeMs — насколько «старой» может быть копия (по умолчанию 6 часов); opts.force — всегда спросить сервер.
export async function ensureStates(opts = {}) {
  const d = await loadData(opts);
  migrateIfNeeded(d);
  return peekStates();
}
