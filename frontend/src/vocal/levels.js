// Уровни тренажёра интонирования. Мелодии заданы в полутонах от тоники,
// длительности — в долях. Добавить уровень = добавить объект в LEVELS.
const MAJOR = [0, 2, 4, 5, 7, 9, 11, 12];
const MINOR = [0, 2, 3, 5, 7, 8, 10, 12];
const PENT = [0, 2, 4, 7, 9, 12];
const CHROM = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

const upDown = (s) => [...s, ...s.slice(0, -1).reverse()];
const thirds = (s) => {
  const out = [];
  for (let i = 0; i < s.length - 3; i++) out.push(s[i], s[i + 2]);
  return out;
};

// Аккорды по ступеням 7-ступенной гаммы: строим терциями внутри самой гаммы.
// size 3 — трезвучия (C-E-G, D-F-A, E-G-B …), size 4 — септаккорды (C-E-G-B, D-F-A-C …).
const MAJOR7 = MAJOR.slice(0, 7);
const MINOR7 = MINOR.slice(0, 7);
export function chordsByDegree(scale7, size) {
  const ext = [...scale7, ...scale7.map((x) => x + 12), ...scale7.map((x) => x + 24)];
  return scale7.map((_, i) => Array.from({ length: size }, (__, k) => ext[i + 2 * k]));
}
// каждый аккорд поётся по нотам вверх; последняя нота чуть длиннее — между аккордами слышна граница
const arpeggios = (chords) => chords.flatMap((ch) => ch.map((x, i) => (i === ch.length - 1 ? [x, 1.5] : x)));

// id уровней постоянные (по ним хранится прогресс), порядок в списке задаёт LEVEL_ORDER.
// tol — допуск в центах (нота засчитывается «попал»), pass — доля попаданий для прохождения
export const LEVELS = [
  { id: 0, name: 'Разминка', desc: 'Тоника, терция, квинта', tol: 50, bpm: 60, notes: [0, 4, 7, 4, 0] },
  { id: 1, name: 'Пять ступеней', desc: 'Мажор вверх, до квинты', tol: 50, bpm: 66, notes: [0, 2, 4, 5, 7] },
  { id: 2, name: 'Мажорная гамма', desc: 'Вверх и вниз', tol: 45, bpm: 72, notes: upDown(MAJOR) },
  { id: 3, name: 'Арпеджио', desc: 'Мажорное трезвучие', tol: 45, bpm: 72, notes: [0, 4, 7, 12, 7, 4, 0] },
  { id: 4, name: 'Терции по гамме', desc: 'Через ступень', tol: 40, bpm: 76, notes: thirds(MAJOR) },
  { id: 5, name: 'Натуральный минор', desc: 'Вверх и вниз', tol: 40, bpm: 72, notes: upDown(MINOR) },
  { id: 6, name: 'Пентатоника', desc: 'Вверх и вниз', tol: 40, bpm: 80, notes: upDown(PENT) },
  { id: 7, name: 'Скачки', desc: 'Прыжки от тоники', tol: 35, bpm: 80, notes: [0, 5, 0, 7, 0, 9, 0, 12] },
  { id: 8, name: 'Мелодия I', desc: 'Простая мажорная фраза', tol: 35, bpm: 84, notes: [0, 0, 7, 7, 9, 9, [7, 2], 5, 5, 4, 4, 2, 2, [0, 2]] },
  { id: 9, name: 'Минорная мелодия', desc: 'Фраза в миноре', tol: 30, bpm: 84, notes: [0, 3, 5, 7, 8, 7, 5, 3, 2, [0, 2]] },
  { id: 10, name: 'Хроматика вверх', desc: 'Полутон за полутоном', tol: 30, bpm: 72, notes: CHROM.slice(0, 8) },
  { id: 11, name: 'Мелодия II', desc: 'Скачок на октаву и спуск', tol: 28, bpm: 88, notes: [0, 4, 7, 12, 11, 9, 7, 5, 4, 2, [0, 2]] },
  { id: 12, name: 'Хроматика туда-обратно', desc: 'Октава по полутонам', tol: 25, bpm: 88, notes: upDown(CHROM) },
  { id: 13, name: 'Мелодия III', desc: 'Скачки и спуски', tol: 25, bpm: 92, notes: [0, 7, 5, 9, 7, 12, 11, 7, 4, 5, 2, [0, 2]] },

  { id: 14, name: 'Трезвучия мажора', desc: 'По ступеням: C-E-G, D-F-A, E-G-B …', tol: 40, bpm: 84, notes: arpeggios(chordsByDegree(MAJOR7, 3)) },
  { id: 15, name: 'Трезвучия минора', desc: 'Натуральный минор по ступеням', tol: 35, bpm: 84, notes: arpeggios(chordsByDegree(MINOR7, 3)) },
  { id: 16, name: 'Септаккорды мажора', desc: 'По ступеням: Cmaj7, Dm7, Em7, Fmaj7, G7 …', tol: 30, bpm: 84, notes: arpeggios(chordsByDegree(MAJOR7, 4)) },
  { id: 17, name: 'Септаккорды минора', desc: 'Натуральный минор по ступеням', tol: 28, bpm: 84, notes: arpeggios(chordsByDegree(MINOR7, 4)) },
];

// Порядок в списке — по нарастанию сложности (аккорды вклинены между мелодиями и гаммами)
export const LEVEL_ORDER = [0, 1, 2, 3, 4, 14, 5, 6, 15, 7, 8, 9, 10, 16, 11, 17, 12, 13];
export const ORDERED_LEVELS = LEVEL_ORDER.map((id) => LEVELS.find((l) => l.id === id));
ORDERED_LEVELS.forEach((l, i) => { l.difficulty = i; }); // для очков: чем дальше в списке, тем выше множитель
export const levelNumber = (level) => LEVEL_ORDER.indexOf(level.id) + 1; // 0 — не встроенный уровень
// Заголовок: у встроенных уровней — с номером; у своих мелодий и мелодий библиотеки — просто название
export const levelTitle = (level) => (level.custom || level.library || level.trainer ? level.name : `${levelNumber(level)}. ${level.name}`);

// Ступень относительно тоники: 1, ♭2, 2, ♭3, 3, 4, ♯4, 5, ♭6, 6, ♭7, 7.
// ' — октавой выше (1' = октава), запятая — октавой ниже.
const DEG = ['1', '♭2', '2', '♭3', '3', '4', '♯4', '5', '♭6', '6', '♭7', '7'];
export function degreeLabel(semi) {
  const oct = Math.floor(semi / 12);
  const d = DEG[((semi % 12) + 12) % 12];
  return oct > 0 ? d + "'".repeat(oct) : oct < 0 ? d + ','.repeat(-oct) : d;
}

// Строит ноты уровня: время в секундах от начала мелодии.
// tempo — процент от штатного темпа уровня (100 = как задумано).
// У своих мелодий вместо notes задан events: [{ semi, start, beats }] — с паузами и точными таймингами.
export function buildMelody(level, tonicMidi, tempo = 100) {
  const beat = 60 / (level.bpm * (tempo / 100));
  if (level.events) {
    return level.events.map((e) => ({
      midi: tonicMidi + e.semi, semi: e.semi,
      start: e.start * beat, end: (e.start + e.beats) * beat, dur: e.beats * beat,
    }));
  }
  let t = 0;
  return level.notes.map((n) => {
    const [semi, beats] = Array.isArray(n) ? n : [n, 1];
    const dur = beats * beat;
    const note = { midi: tonicMidi + semi, semi, start: t, end: t + dur, dur };
    t += dur;
    return note;
  });
}

// Участок мелодии (ноты from..to включительно) со сдвигом времени к нулю — для тренировки куска и лупа.
export function sliceMelody(notes, from, to) {
  const part = notes.slice(from, to + 1);
  if (!part.length) return part;
  const t0 = part[0].start;
  return part.map((n) => ({ ...n, start: n.start - t0, end: n.end - t0 }));
}
