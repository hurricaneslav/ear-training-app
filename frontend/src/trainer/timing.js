// Длительность ноты в упражнениях пения — параметр СТАДИИ опоры, но не короче 3 секунд на любой стадии:
// короче голос не успевает «найти» ноту, и упражнение превращается в кашу. Меняется только здесь.
export const MIN_NOTE_SEC = 3;
export const NOTE_SEC = [3.5, 3.5, 3.25, 3, 3]; // секунд на одну ноту, стадии 1…5

const clampStage = (stage) => Math.max(1, Math.min(5, Math.round(stage) || 1));
export const noteSec = (stage) => Math.max(MIN_NOTE_SEC, NOTE_SEC[clampStage(stage) - 1]);

// Доля (beat) упражнения в секундах. Во всех упражнениях доля = длина ноты; в ритмических фразах (восьмые, синкопа)
// короткая нота — полдоли (≥ 1.5 с), поэтому rhythm на длительность доли не влияет.
export const beatSec = (stage) => noteSec(stage);
export const bpmFor = (stage) => 60 / beatSec(stage);
