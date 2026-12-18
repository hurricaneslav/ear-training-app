// Длительность ноты в упражнениях пения — параметр СТАДИИ опоры (а не жёсткая константа в каждом генераторе).
// Чем выше стадия, тем короче нота: на 1–2 стадиях есть время «найти» звук, к 5-й нота звучит как в музыке.
// Менять темп всех последовательностей (лады, аккорды, фразы, второй голос) нужно только здесь.
export const NOTE_SEC = [1.0, 1.0, 0.8, 0.65, 0.5]; // секунд на одну ноту, стадии 1…5

const clampStage = (stage) => Math.max(1, Math.min(5, Math.round(stage) || 1));
export const noteSec = (stage) => NOTE_SEC[clampStage(stage) - 1];

// Доля (beat) упражнения в секундах. Для ровных нот — ровно noteSec. В ритмических фразах (восьмые, синкопа)
// самая короткая нота — полдоли, поэтому долю не сжимаем короче 0.7 с: иначе восьмая станет короче 0.35 с и
// голос просто не успеет на неё встать.
export const MIN_RHYTHM_BEAT_SEC = 0.7;
export const beatSec = (stage, rhythm = 'quarters') => (
  rhythm === 'quarters' ? noteSec(stage) : Math.max(noteSec(stage), MIN_RHYTHM_BEAT_SEC));
export const bpmFor = (stage, rhythm = 'quarters') => 60 / beatSec(stage, rhythm);
