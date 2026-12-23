// Длительность ноты в упражнениях пения — параметр СТАДИИ опоры: начинаем с 1.5 с и постепенно укорачиваем.
// Меняется только здесь. (Удержание, крещендо и прочая моторика — не «ноты», у них своя длительность в material.js.)
export const NOTE_SEC = [1.5, 1.3, 1.15, 1.0, 0.85]; // секунд на одну ноту, стадии 1…5

const clampStage = (stage) => Math.max(1, Math.min(5, Math.round(stage) || 1));
export const noteSec = (stage) => NOTE_SEC[clampStage(stage) - 1];

// Доля (beat) упражнения в секундах — равна длине ноты; в ритмических фразах (восьмые, синкопа) короткая нота — полдоли.
export const beatSec = (stage) => noteSec(stage);
export const bpmFor = (stage) => 60 / beatSec(stage);
