// Луп «как в песне»: барабаны, бас, аккорды, мелодия. Тональность не объявляется.
import { DEG_LABEL } from './theory.js';

export const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10] };
export const MODE_RU = { major: 'мажор', minor: 'минор', dorian: 'дорийский' };
export const ROMAN = {
  major: ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°'],
  minor: ['i', 'ii°', 'III', 'iv', 'v', 'VI', 'VII'],
  dorian: ['i', 'ii', 'III', 'IV', 'v', 'vi°', 'VII'],
};
// ступени аккордов (0 — тоника). Каждая прогрессия заканчивается на тонике, иначе «дом» неоднозначен
const PROGS = {
  major: [['0340', '0530', '0430', '0140'], ['5340', '1400', '3420', '5140', '3040']],
  minor: [['0560', '0340', '0650', '0360'], ['5640', '3620', '5340', '2630']],
  dorian: [['0310'], ['3030', '0630']],
};
export const degLabel = (mode, d) => DEG_LABEL[SCALES[mode][d]];

export function makeLoop(level, rng = Math.random) {
  const pick = (a) => a[Math.floor(rng() * a.length)];
  const mode = pick(level === 3 ? ['major', 'minor', 'dorian'] : ['major', 'minor']);
  const T = 48 + Math.floor(rng() * 12);
  const prog = [...pick(level === 3 ? PROGS[mode].flat() : PROGS[mode][level - 1])].map(Number);
  const sc = SCALES[mode];
  const beat = 60 / (level === 3 ? 96 : 84);
  const bass = [], melody = [], events = [];
  const add = (layer, at, dur, midi) => events.push({ layer, at: at * beat, dur: dur * beat, midi });
  prog.forEach((root, bar) => {
    const t = bar * 4;
    const chord = (level === 3 ? [0, 2, 4, 6] : [0, 2, 4]).map((k) => (root + k) % 7);
    // со 2-го уровня в басу не всегда основной тон
    const low = level > 1 && bar > 0 && bar < 3 && rng() < 0.35 ? chord[1] : root;
    bass.push(low);
    add('bass', t, level === 3 ? 0.7 : 1.8, T - 12 + sc[low]);
    add('bass', t + (level === 3 ? 1.5 : 2), 0.8, T - 12 + sc[chord[2]]);
    if (level === 3) add('bass', t + 3.5, 0.4, T - 12 + sc[(low + 1) % 7]);
    chord.forEach((d) => [1, 3].forEach((b) => add('chords', t + b, 0.8, T - 3 + ((sc[d] + 3) % 12))));
    const top = bar === 3 ? 0 : pick(chord.slice(0, 3));
    melody.push(top);
    add('melody', t, 1.4, T + 12 + sc[top]);
    add('melody', t + 2, 0.9, T + 12 + sc[(top + pick([1, 6])) % 7]);
    for (let b = 0; b < 4; b += 0.5) events.push({ layer: 'drums', at: (t + b) * beat, dur: 0.05, perc: 'hat' });
    [0, 2].forEach((b) => events.push({ layer: 'drums', at: (t + b) * beat, dur: 0.1, perc: 'pulse' }));
    [1, 3].forEach((b) => events.push({ layer: 'drums', at: (t + b) * beat, dur: 0.1, perc: 'hit' }));
  });
  return { T, mode, events, length: 16 * beat, answers: { bass, chords: prog, melody } };
}
