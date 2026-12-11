// Каталог навыков «Тренировки дня». Навык = единица прогресса (не номер уровня).
// id вида  трек:материал:вариант, например  A:interval:M6:down  или  V:level:9.
//
// v1: трек A — распознавание интервалов (вверх / вниз / вместе), трек B — пение гамм и мелодий,
// трек C — пение аккордов (последние два трека пока строятся на существующих уровнях вокала).
import { getInterval } from '../audio/intervals.js';
import { ORDERED_LEVELS } from '../vocal/levels.js';

// порядок открытия интервалов: от «устойчивых» к «трудным» (см. концепцию, раздел 6)
export const A_ORDER = ['P8', 'P5', 'M3', 'm3', 'P4', 'M2', 'm2', 'M6', 'm6', 'M7', 'm7', 'TT'];
export const DIRS = ['up', 'down', 'harm'];
export const DIR_NAME = { up: 'вверх', down: 'вниз', harm: 'вместе' };
export const TRACK_NAME = { A: 'Интервалы', B: 'Пение: гаммы и мелодии', C: 'Пение: аккорды' };
const CHORD_LEVELS = [14, 15, 16, 17];

export const SKILLS = [];

// Трек A. Открытие: вверх — по цепочке интервалов, вниз — после «вверх» того же интервала, вместе — после «вниз».
A_ORDER.forEach((iv, i) => {
  DIRS.forEach((dir) => {
    const prev = dir === 'up' ? (i > 0 ? `A:interval:${A_ORDER[i - 1]}:up` : null)
      : dir === 'down' ? `A:interval:${iv}:up` : `A:interval:${iv}:down`;
    const info = getInterval(iv);
    SKILLS.push({
      id: `A:interval:${iv}:${dir}`, kind: 'interval', track: 'A', intervalId: iv, dir,
      title: `${info.name} · ${DIR_NAME[dir]}`, short: info.short,
      requires: prev, maxStage: 5, readyStage: 3,
    });
  });
});

// Треки B/C: 18 существующих уровней вокала как навыки (по цепочке в порядке сложности).
// Стадии пения в v1: 1 — подпеваю, 2 — фраза → повтор, 3 — по памяти. Выше пока нельзя (maxStage 3),
// поэтому «освоен» для открытия следующего уровня = стадия 2 и mastery ≥ 0.7.
ORDERED_LEVELS.forEach((lv, i) => {
  SKILLS.push({
    id: `V:level:${lv.id}`, kind: 'vocal', track: CHORD_LEVELS.includes(lv.id) ? 'C' : 'B', levelId: lv.id,
    title: lv.name, short: lv.name,
    requires: i > 0 ? `V:level:${ORDERED_LEVELS[i - 1].id}` : null, maxStage: 3, readyStage: 2,
  });
});

export const SKILL_BY_ID = Object.fromEntries(SKILLS.map((s) => [s.id, s]));
