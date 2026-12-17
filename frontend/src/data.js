// Единый кэш данных приложения. При открытии — ОДИН запрос (/bootstrap): серия, состояние тренера, прогресс вокала,
// список мелодий. Дальше все экраны читают отсюда мгновенно и без повторных запросов; изменения вносятся локально
// (patchData), а сервер получает только сами изменения. Копия хранится на устройстве, поэтому следующее открытие
// приложения показывает всё сразу, а в базу идёт только когда копия устарела (так база не просыпается зря).
import { api, getUserId } from './api.js';
import { localDay } from './streak.js';

const KEY = 'app_cache_v2';
export const FRESH_MS = 6 * 3600 * 1000;      // копия считается свежей 6 часов (и только в пределах одного дня)
let data = null;                               // { t, uid, day, activity, trainer:{meta,skills}, intervals, vocal, melodies }
let inflight = null;
let loading = false;
let lastError = null;
const subs = new Set();
const emit = () => subs.forEach((f) => f());
export const subscribe = (f) => { subs.add(f); return () => subs.delete(f); };
export const getData = () => data;
export const isLoading = () => loading;
export const getError = () => lastError;

try { // копия с прошлого раза — показываем сразу, до всякого запроса
  const c = JSON.parse(localStorage.getItem(KEY));
  if (c && c.uid === getUserId() && c.trainer && c.vocal) data = c;
} catch (e) { /* нет копии */ }

const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* не страшно */ } };

export const isFresh = (maxAgeMs = FRESH_MS) => !!data && data.uid === getUserId() && data.day === localDay() && Date.now() - data.t <= maxAgeMs;

// Загрузка всего за один заход. Свежая копия — без сети.
export function loadData({ maxAgeMs = FRESH_MS, force = false } = {}) {
  if (!force && isFresh(maxAgeMs)) return Promise.resolve(data);
  if (inflight) return inflight;
  loading = true; lastError = null; emit();
  inflight = api.getBootstrap(localDay())
    .then((res) => {
      data = { ...res, t: Date.now(), uid: getUserId(), day: localDay() };
      persist();
      return data;
    })
    .catch((e) => { lastError = e; throw e; })
    .finally(() => { inflight = null; loading = false; emit(); });
  return inflight;
}

// Локальное изменение кэша (результат раунда, новая мелодия, обновлённая серия…). Время синхронизации с сервером не трогаем.
export function patchData(mutator) {
  if (!data) return;
  data = mutator(data);
  persist();
  emit();
}
