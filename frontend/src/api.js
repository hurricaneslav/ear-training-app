const API_BASE = import.meta.env.VITE_API_BASE || 'https://ear-training-app-production.up.railway.app';

function getUserId() {
  const tg = window.Telegram?.WebApp;
  const id = tg?.initDataUnsafe?.user?.id;
  return id || 0; // 0 = dev/browser fallback
}

// Подпись Telegram (initData): по ней сервер убеждается, что запрос идёт именно от этого пользователя.
// Вне Telegram (обычный браузер) подписи нет — это гостевой профиль с id 0.
async function req(path, options = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const initData = window.Telegram?.WebApp?.initData;
  if (initData) headers['X-Telegram-Init-Data'] = initData;
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  if (!res.ok) throw new Error(`API error ${res.status}: ${await res.text()}`);
  return res.json();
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
