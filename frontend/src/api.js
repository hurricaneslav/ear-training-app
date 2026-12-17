const API_BASE = import.meta.env.VITE_API_BASE || 'https://ear-training-app-production.up.railway.app';

export function getUserId() {
  const tg = window.Telegram?.WebApp;
  const id = tg?.initDataUnsafe?.user?.id;
  return id || 0; // 0 = dev/browser fallback
}

// Подпись Telegram (initData): по ней сервер убеждается, что запрос идёт именно от этого пользователя.
// Вне Telegram (обычный браузер) подписи нет — это гостевой профиль с id 0.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Сервис на Railway засыпает без трафика (это экономит кредиты), а первый запрос будит его несколько секунд:
// платформа в это время может ответить 502/503 или оборвать соединение. Такой запрос до приложения не дошёл,
// поэтому тихо повторяем его (до двух раз). Настоящие ошибки API (4xx и прочие 5xx) не повторяем.
async function req(path, options = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const initData = window.Telegram?.WebApp?.initData;
  if (initData) headers['X-Telegram-Init-Data'] = initData;
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
      if ((res.status === 502 || res.status === 503) && attempt < 2) { await sleep(1500 * (attempt + 1)); continue; }
      if (!res.ok) throw new Error(`API error ${res.status}: ${await res.text()}`);
      return await res.json();
    } catch (e) {
      // fetch отклоняется (TypeError), когда сервис ещё просыпается или ответ платформы пришёл без CORS-заголовков
      if (e instanceof TypeError && attempt < 2) { await sleep(1500 * (attempt + 1)); continue; }
      throw e;
    }
  }
}

// «Разбудить» сервис заранее: когда человек зашёл на экран, где вот-вот понадобится сервер (тренировка, практика),
// отправляем лёгкий запрос, не трогающий базу. Сервис просыпается, пока он читает план. Не чаще раза в 5 минут.
let lastWarm = 0;
export function warmUp() {
  if (Date.now() - lastWarm < 5 * 60 * 1000) return;
  lastWarm = Date.now();
  fetch(`${API_BASE}/`).catch(() => {});
}

export const api = {
  getUserId,
  getSettings: () => req(`/api/${getUserId()}/settings`),
  putSettings: (settings) =>
    req(`/api/${getUserId()}/settings`, {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  getProgress: () => req(`/api/${getUserId()}/progress`),
  postAnswer: (payload) =>
    req(`/api/${getUserId()}/answer`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  postActivity: (day) =>
    req(`/api/${getUserId()}/activity`, { method: 'POST', body: JSON.stringify({ day }) }),
  getActivity: (today) => req(`/api/${getUserId()}/activity?today=${today}`),
  getBootstrap: (today) => req(`/api/${getUserId()}/bootstrap?today=${today}`),
  getTrainerState: () => req(`/api/${getUserId()}/trainer/state`),
  seedTrainer: (skills) => req(`/api/${getUserId()}/trainer/seed`, { method: 'POST', body: JSON.stringify({ skills }) }),
  postBlockResult: (skills) => req(`/api/${getUserId()}/trainer/block-result`, { method: 'POST', body: JSON.stringify({ skills }) }),
  postSessionEnd: (body) => req(`/api/${getUserId()}/trainer/session-end`, { method: 'POST', body: JSON.stringify(body) }),
  resetSkill: (skill_id) => req(`/api/${getUserId()}/trainer/reset-skill`, { method: 'POST', body: JSON.stringify({ skill_id }) }),
  setTrainerMeta: (body) => req(`/api/${getUserId()}/trainer/meta`, { method: 'POST', body: JSON.stringify(body) }),
  postControl: (day, rows) => req(`/api/${getUserId()}/trainer/control`, { method: 'POST', body: JSON.stringify({ day, rows }) }),
  getVocalProgress: () => req(`/api/${getUserId()}/vocal/progress`),
  getVocalStats: (levelId) => req(`/api/${getUserId()}/vocal/stats?level_id=${levelId}`),
  getMelody: (id) => req(`/api/${getUserId()}/vocal/melodies/${id}`),
  getMelodies: () => req(`/api/${getUserId()}/vocal/melodies`),
  createMelody: (m) => req(`/api/${getUserId()}/vocal/melodies`, { method: 'POST', body: JSON.stringify(m) }),
  updateMelody: (id, m) => req(`/api/${getUserId()}/vocal/melodies/${id}`, { method: 'PUT', body: JSON.stringify(m) }),
  deleteMelody: (id) => req(`/api/${getUserId()}/vocal/melodies/${id}`, { method: 'DELETE' }),
  postVocalAttempt: (payload) =>
    req(`/api/${getUserId()}/vocal/attempt`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
