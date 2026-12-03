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
];

// Строит ноты уровня: время в секундах от начала мелодии.
// tempo — процент от штатного темпа уровня (100 = как задумано).
export function buildMelody(level, tonicMidi, tempo = 100) {
  const beat = 60 / (level.bpm * (tempo / 100));
  let t = 0;
  return level.notes.map((n) => {
    const [semi, beats] = Array.isArray(n) ? n : [n, 1];
    const dur = beats * beat;
    const note = { midi: tonicMidi + semi, semi, start: t, end: t + dur, dur };
    t += dur;
    return note;
  });
}
