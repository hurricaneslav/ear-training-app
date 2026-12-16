// Серия занятий «N дней подряд». День считается по местному времени устройства.
// Отметка уходит на сервер максимум один раз в сутки с устройства — это один крошечный запрос.
import { api, getUserId } from './api.js';

const KEY = 'activity_last_day';
const pad = (n) => String(n).padStart(2, '0');

export const localDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function markActivity() {
  const today = localDay();
  try { if (localStorage.getItem(KEY) === today) return; } catch (e) { /* localStorage недоступен — просто шлём */ }
  api.postActivity(today)
    .then(() => {
      try { localStorage.setItem(KEY, today); } catch (e) { /* не страшно */ }
      window.dispatchEvent(new Event('activity-changed'));
    })
    .catch(() => {});
}

// 1 день, 2 дня, 5 дней, 21 день, 11 дней…
export function daysWord(n) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return 'дней';
  if (b === 1) return 'день';
  if (b >= 2 && b <= 4) return 'дня';
  return 'дней';
}

// Медали — за самую длинную серию подряд. Раз полученная медаль остаётся, даже если серия прервалась.
export const MEDALS = [
  { days: 7, title: 'Неделя', icon: '🥉' },
  { days: 14, title: 'Две недели', icon: '🥈' },
  { days: 30, title: 'Месяц', icon: '🥇' },
  { days: 180, title: 'Полгода', icon: '🏅' },
  { days: 365, title: 'Год', icon: '🏆' },
];

// Кэш серии на устройстве: открытие приложения не должно каждый раз будить базу (Neon тратит квоту на каждое пробуждение).
// Свежий кэш (того же дня, не старше maxAgeMs) показываем сразу, в сеть идём только когда он устарел
// или когда серия реально изменилась (событие activity-changed).
const SKEY = 'streak_cache_v1';
export function readStreakCache(maxAgeMs = 3 * 3600 * 1000) {
  try {
    const c = JSON.parse(localStorage.getItem(SKEY));
    if (c && c.uid === getUserId() && c.day === localDay() && Date.now() - c.t <= maxAgeMs) return c.data;
  } catch (e) { /* нет кэша */ }
  return null;
}
export function writeStreakCache(data) {
  try { localStorage.setItem(SKEY, JSON.stringify({ uid: getUserId(), day: localDay(), t: Date.now(), data })); } catch (e) { /* не страшно */ }
}
