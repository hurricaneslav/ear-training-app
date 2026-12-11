// Генератор попыток для блока распознавания интервалов (трек A). Чистые функции.
// Стадии опоры (v1): 1 — 2 варианта, 2 — 4 варианта, 3 — 6 вариантов (корень фиксирован на блок),
// 4 — 8 вариантов и корень меняется, 5 — как 4, но без повторного прослушивания.
// Ответ пением / вводом без видимых вариантов (стадия 5 из концепции) — следующий этап.
import { INTERVALS, getInterval } from '../audio/intervals.js';
import { A_ORDER, SKILL_BY_ID } from './skills.js';

export const TRIALS_PER_BLOCK = 6;
export const OPTION_COUNT = [2, 4, 6, 8, 8];
export const fixedRootStage = (stage) => stage <= 3;
export const canReplay = (stage) => stage < 5;

const shuffle = (arr, rng) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
const semis = (id) => getInterval(id).semitones;

// Варианты ответа: правильный + интервалы из рабочего набора + ближайшие по размеру из всех
export function buildOptions(correct, pool, stage, rng = Math.random) {
  const count = OPTION_COUNT[Math.max(1, Math.min(5, stage)) - 1];
  const base = shuffle(pool.filter((x) => x !== correct), rng);
  const rest = INTERVALS.map((i) => i.id).filter((x) => x !== correct && !base.includes(x))
    .sort((a, b) => Math.abs(semis(a) - semis(correct)) - Math.abs(semis(b) - semis(correct)));
  return [correct, ...base, ...rest].slice(0, count).sort((a, b) => semis(a) - semis(b));
}

export function makeIntervalTrials({ targetSkillId, states, stage, rng = Math.random, n = TRIALS_PER_BLOCK }) {
  const def = SKILL_BY_ID[targetSkillId];
  const dir = def.dir;
  const skillOf = (iv) => `A:interval:${iv}:${dir}`;
  // рабочий набор: интервалы этого направления, которые уже открыты
  const trialSet = A_ORDER.filter((iv) => iv === def.intervalId || (states[skillOf(iv)] && states[skillOf(iv)].unlocked));
  // чтобы блок не был однообразным, добавляем «контрастные» интервалы (в зачёт они не идут, пока не открыты)
  for (const iv of A_ORDER) { if (trialSet.length >= 3) break; if (!trialSet.includes(iv)) trialSet.push(iv); }

  const root0 = 55 + Math.floor(rng() * 11);
  const others = trialSet.filter((x) => x !== def.intervalId);
  return Array.from({ length: n }, (_, i) => {
    const id = i === 0 || rng() < 0.5 ? def.intervalId : others[Math.floor(rng() * others.length)];
    return {
      intervalId: id, dir,
      rootMidi: fixedRootStage(stage) ? root0 : 52 + Math.floor(rng() * 13),
      options: buildOptions(id, trialSet, stage, rng),
      skillId: skillOf(id),
      recorded: !!(states[skillOf(id)] && states[skillOf(id)].unlocked), // идёт ли попытка в прогресс навыка
    };
  });
}
