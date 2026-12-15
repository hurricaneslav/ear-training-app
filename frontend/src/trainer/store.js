// Кэш состояния тренера на время жизни приложения: главный экран (превью плана) и экран тренировки
// читают одни и те же данные, чтобы не ходить на сервер дважды.
import { api } from '../api.js';
import { initialStates, refreshUnlocks, seedStates, fromApi, toApi } from './engine.js';
import { loadRange, saveRange, clampRange } from './range.js';
import { localDay } from '../streak.js';

let cache = null;      // { skillId: state }
let meta = null;       // { voice, sessions, last_control_sessions, control[] }
let inflight = null;

export const peekStates = () => cache;
export const setStates = (states) => { cache = states; };
export const peekMeta = () => meta;

const NOMIC = 'trainer_nomic';
export const getNoMic = () => { try { return localStorage.getItem(NOMIC) === '1'; } catch (e) { return false; } };
export const setNoMic = (v) => { try { localStorage.setItem(NOMIC, v ? '1' : '0'); } catch (e) { /* не страшно */ } };

const MIN_KEY = 'trainer_minutes';
export const getMinutes = () => { try { const v = Number(localStorage.getItem(MIN_KEY)); return [10, 15, 20].includes(v) ? v : 15; } catch (e) { return 15; } };
export const setMinutes = (v) => { try { localStorage.setItem(MIN_KEY, String(v)); } catch (e) { /* не страшно */ } };

// Диапазон голоса: сервер главнее (если там уже есть), иначе локальный/по умолчанию
export const voiceRange = () => (meta && meta.voice ? clampRange(meta.voice) : loadRange());
export const hasVoiceRange = () => !!(meta && meta.voice);
export function updateVoiceRange(r) {
  const v = saveRange(r);
  meta = { ...(meta || {}), voice: v };
  api.setTrainerMeta({ voice_lo: v.lo, voice_hi: v.hi }).catch(() => {});
  return v;
}
export function patchMeta(p) { meta = { ...(meta || {}), ...p }; }

// Загружает состояние; если у пользователя ещё ничего нет — заполняет из накопленного прогресса
// (интервалы и вокальные уровни), чтобы прогресс не терялся.
export function ensureStates(force = false) {
  if (cache && !force) return Promise.resolve(cache);
  if (inflight) return inflight;
  inflight = (async () => {
    const res = await api.getTrainerState();
    meta = res.meta || null;
    if (meta && meta.voice) saveRange(meta.voice);
    const skills = res.skills || [];
    const loaded = Object.fromEntries(skills.map((r) => [r.id, fromApi(r)]));
    let states;
    // Новый каталог навыков (ступени, лады, аккорды, фразы, гармония, моторика) заводим один раз: из накопленного прогресса
    // (интервалы и 18 вокальных уровней). Строки старого каталога (V:level:*) игнорируются, интервальные — сохраняются.
    const migrated = skills.some((r) => /^[BCDEF]:/.test(r.id));
    if (!migrated) {
      const [ip, vp] = await Promise.all([api.getProgress().catch(() => ({})), api.getVocalProgress().catch(() => ({ levels: {} }))]);
      const seeded = seedStates(ip, (vp && vp.levels) || {}, localDay());
      states = refreshUnlocks({ ...seeded, ...loaded }).states;
      await api.seedTrainer(Object.values(seeded).filter((s) => !loaded[s.id]).map(toApi)).catch(() => {});
    } else {
      states = refreshUnlocks({ ...initialStates(), ...loaded }).states;
    }
    cache = states;
    return states;
  })().finally(() => { inflight = null; });
  return inflight;
}
