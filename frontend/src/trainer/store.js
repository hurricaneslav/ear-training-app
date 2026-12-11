// Кэш состояния навыков на время жизни приложения: главный экран (превью плана) и экран тренировки
// читают одни и те же данные, чтобы не ходить на сервер дважды.
import { api } from '../api.js';
import { initialStates, refreshUnlocks, seedStates, fromApi, toApi } from './engine.js';
import { localDay } from '../streak.js';

let cache = null;      // { skillId: state }
let inflight = null;

export const peekStates = () => cache;
export const setStates = (states) => { cache = states; };

// Загружает состояние; если у пользователя ещё ничего нет — заполняет из накопленного прогресса
// (интервалы и вокальные уровни), чтобы прогресс не терялся.
export function ensureStates(force = false) {
  if (cache && !force) return Promise.resolve(cache);
  if (inflight) return inflight;
  inflight = (async () => {
    const { skills } = await api.getTrainerState();
    let states;
    if (skills.length === 0) {
      const [ip, vp] = await Promise.all([api.getProgress().catch(() => ({})), api.getVocalProgress().catch(() => ({ levels: {} }))]);
      states = seedStates(ip, (vp && vp.levels) || {}, localDay());
      await api.seedTrainer(Object.values(states).map(toApi)).catch(() => {});
    } else {
      const loaded = Object.fromEntries(skills.map((r) => [r.id, fromApi(r)]));
      states = refreshUnlocks({ ...initialStates(), ...loaded }).states;
    }
    cache = states;
    return states;
  })().finally(() => { inflight = null; });
  return inflight;
}
