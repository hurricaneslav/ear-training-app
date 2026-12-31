// Луп «как в песне»: барабаны, бас, аккорды, мелодия. Тональность не объявляется.
import { DEG_LABEL } from './theory.js';

export const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10], mixolydian: [0, 2, 4, 5, 7, 9, 10] };
export const MODE_RU = { major: 'мажор', minor: 'минор', dorian: 'дорийский', mixolydian: 'миксолидийский' };
export const ROMAN = {
  major: ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°'],
  minor: ['i', 'ii°', 'III', 'iv', 'v', 'VI', 'VII'],
  dorian: ['i', 'ii', 'III', 'IV', 'v', 'vi°', 'VII'],
  mixolydian: ['I', 'ii', 'iii°', 'IV', 'v', 'vi', 'VII'],
};
// ступени аккордов (0 — тоника). Конец всегда на тонике, и в каждом ладу есть аккорд с его характерной ступенью
const PROGS = {
  major: [['0340', '0540', '0430', '0140', '0240', '0230'], ['5340', '1400', '3420', '5140', '3040', '1340', '2530', '4530']],
  minor: [['0560', '0340', '0650', '0360', '0520', '0630'], ['5640', '3620', '5340', '2630', '3060', '6520']],
  dorian: [['0310', '0360'], ['3030', '0630', '1310']],
  mixolydian: [['0630', '0430'], ['6300', '3060', '4630']],
};
export const degLabel = (mode, d) => DEG_LABEL[SCALES[mode][d]];

// рисунки: чем выше уровень, тем больше из них в игре
const GROOVES = [
  { kick: [0, 2], snare: [1, 3], hat: 0.5 }, { kick: [0, 2.5], snare: [1, 3], hat: 1 },
  { kick: [0, 0.75, 2.5], snare: [1, 3], hat: 0.5 }, { kick: [0, 1.75, 2.25], snare: [1, 3], hat: 0.25 }, { kick: [0, 1.5], snare: [2], hat: 0.5 },
];
// бас: l — нижний тон такта, o — он же октавой выше, t/f — терция и квинта аккорда, p — проходящая
const BASS = [
  [[0, 1.8, 'l'], [2, 0.8, 'f']], [[0, 1.4, 'l'], [1.5, 0.4, 'l'], [2.5, 1, 'o']],
  [[0, 0.9, 'l'], [1, 0.9, 't'], [2, 0.9, 'f'], [3, 0.9, 'p']], [[0, 0.6, 'l'], [0.75, 0.2, 'o'], [2, 0.6, 'f'], [3.5, 0.4, 'p']],
  [[0, 0.3, 'l'], [1.5, 0.3, 'o'], [1.75, 0.3, 'l'], [2.5, 0.5, 'f'], [3.25, 0.3, 'p']],
];
const COMP = [
  [[1, 0.8], [3, 0.8]], [[0, 3.6]], [[0.5, 0.3], [1.5, 0.3], [2.5, 0.3], [3.5, 0.3]], [[0, 0.7], [1.5, 0.4], [2.75, 0.9]], [[0.75, 0.3], [1.5, 1.2], [3.25, 0.3]],
];
const MELO = [
  [[0, 1.4], [2, 0.9]], [[0, 0.9], [1.5, 0.4], [2, 0.4], [2.5, 1.2]],
  [[0, 0.4], [0.5, 0.4], [1, 1.4], [3, 0.8]], [[0, 2.6], [3, 0.4], [3.5, 0.4]], [[0, 0.7], [0.75, 0.7], [2.25, 0.4], [3, 0.4], [3.5, 0.4]],
];

export function makeLoop(level, rng = Math.random, prev = null) {
  const pick = (a) => a[Math.floor(rng() * a.length)];
  const some = (a) => pick(a.slice(0, level === 1 ? 2 : level === 2 ? 3 : a.length));
  const mode = pick(level >= 3 ? ['major', 'minor', 'dorian', 'mixolydian'] : ['major', 'minor']);
  let T;
  do { T = 48 + Math.floor(rng() * 12); } while (prev && T === prev.T); // не та же тональность подряд
  const pool = level >= 3 ? PROGS[mode].flat() : PROGS[mode][level - 1];
  const first = pick(pool);
  const prog = [...first, ...(level === 4 ? pick(pool.filter((p) => p !== first)) : '')].map(Number);
  const sc = SCALES[mode];
  const [lo, hi] = [[76, 88], [80, 100], [84, 112], [84, 112]][level - 1];
  const beat = 60 / (lo + Math.floor(rng() * (hi - lo + 1)));
  const swing = level >= 3 && rng() < 0.4 ? 0.14 : 0;
  const groove = some(GROOVES), bassLine = some(BASS), comp = some(COMP), melo = some(MELO);
  const lead = level === 1 ? 'piano' : pick(['piano', 'guitar']);
  const bass = [], melody = [], events = [];
  const time = (b) => (b + (b % 1 === 0.5 ? swing : 0)) * beat;
  const add = (layer, at, dur, midi, inst) => events.push({ layer, inst, at: time(at), dur: dur * beat, midi });
  prog.forEach((root, bar) => {
    const t = bar * 4;
    const chord = (level >= 3 ? [0, 2, 4, 6] : [0, 2, 4]).map((k) => (root + k) % 7);
    const low = level > 1 && bar > 0 && bar < prog.length - 1 && rng() < 0.35 ? chord[1] : root; // обращения
    bass.push(low);
    const tone = { l: sc[low], o: sc[low] + 12, t: sc[chord[1]], f: sc[chord[2]], p: sc[(low + 1) % 7] };
    bassLine.forEach(([b, d, k]) => add('bass', t + b, d, T - 12 + tone[k], 'bass'));
    comp.forEach(([b, d]) => chord.forEach((c) => add('chords', t + b, d, T - 3 + ((sc[c] + 3) % 12), 'piano')));
    const last = bar === prog.length - 1;
    const top = last ? 0 : pick(chord.slice(0, 3));
    melody.push(top);
    let step = top;
    (last ? [[0, 3]] : melo).forEach(([b, d], i) => {
      if (i) step = (step + pick([1, 6, 1, 6, 2, 5])) % 7;
      add('melody', t + b, d, T + 12 + sc[step], lead);
    });
    const drum = (b, perc) => events.push({ layer: 'drums', at: time(t + b), dur: 0.1, perc });
    for (let b = 0; b < 4; b += groove.hat) drum(b, 'hat');
    groove.kick.forEach((b) => drum(b, 'pulse'));
    groove.snare.forEach((b) => drum(b, 'hit'));
  });
  return { T, mode, events, bars: prog.length, length: prog.length * 4 * beat, answers: { bass, chords: prog, melody } };
}
