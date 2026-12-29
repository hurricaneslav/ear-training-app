// Музыкальная теория для каталога навыков: интервалы, ступени, лады, аккорды. Чистые данные и функции.
export const DEG_LABEL = ['1', '♭2', '2', '♭3', '3', '4', '♯4', '5', '♭6', '6', '♭7', '7'];
const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
export const noteName = (m) => `${NAMES[((Math.round(m) % 12) + 12) % 12]}${Math.floor(Math.round(m) / 12) - 1}`;
export const pcName = (m) => NAMES[((Math.round(m) % 12) + 12) % 12];

// Подпись ступени с учётом контекста: ♭5 вместо ♯4, ♯5 у увеличенного, ♭♭7 у уменьшённого септаккорда
export const degName = (semi, kind) => {
  const s = ((semi % 12) + 12) % 12;
  if (s === 6 && ['blues', 'locrian', 'dim', 'm7b5', 'dim7'].includes(kind)) return '♭5';
  if (s === 8 && kind === 'aug') return '♯5';
  if (s === 9 && kind === 'dim7') return '♭♭7';
  return DEG_LABEL[s];
};

// ---------- интервалы ----------
export const A_ORDER = ['P8', 'P5', 'M3', 'm3', 'P4', 'M2', 'm2', 'M6', 'm6', 'M7', 'm7', 'TT'];
export const IV = {
  m2: { s: 1, name: 'Малая секунда' }, M2: { s: 2, name: 'Большая секунда' }, m3: { s: 3, name: 'Малая терция' },
  M3: { s: 4, name: 'Большая терция' }, P4: { s: 5, name: 'Кварта' }, TT: { s: 6, name: 'Тритон' },
  P5: { s: 7, name: 'Квинта' }, m6: { s: 8, name: 'Малая секста' }, M6: { s: 9, name: 'Большая секста' },
  m7: { s: 10, name: 'Малая септима' }, M7: { s: 11, name: 'Большая септима' }, P8: { s: 12, name: 'Октава' },
};
export const DIRS = ['up', 'down', 'harm'];
export const DIR_NAME = { up: 'вверх', down: 'вниз', harm: 'вместе' };

// ---------- ступени ----------
// ctx: major / minor (натуральный) / chrom (хроматические ступени мажора)
export const DEGREES = {
  major: { 1: 0, 2: 2, 3: 4, 4: 5, 5: 7, 6: 9, 7: 11 },
  minor: { 1: 0, 2: 2, 3: 3, 4: 5, 5: 7, 6: 8, 7: 10 },
  chrom: { b7: 10, b3: 3, b6: 8, s4: 6, b2: 1 },
};
export const DEGREE_ORDER = ['1', '5', '3', '4', '2', '6', '7'];   // «устойчивость → тяготение»
export const CHROM_ORDER = ['b7', 'b3', 'b6', 's4', 'b2'];
export const CTX_NAME = { major: 'мажор', minor: 'минор', chrom: 'хроматическая' };
export const degLabel = (ctx, d) => DEG_LABEL[DEGREES[ctx][d]];

// ---------- лады ----------
// char — характерные ступени (полутоны от тоники), на которых лад «узнаётся»
export const MODES = {
  ionian:      { name: 'Ионийский (мажор)', semis: [0, 2, 4, 5, 7, 9, 11], char: [4, 11] },
  aeolian:     { name: 'Эолийский (минор)', semis: [0, 2, 3, 5, 7, 8, 10], char: [3, 8] },
  mixolydian:  { name: 'Миксолидийский', semis: [0, 2, 4, 5, 7, 9, 10], char: [10] },
  dorian:      { name: 'Дорийский', semis: [0, 2, 3, 5, 7, 9, 10], char: [9] },
  lydian:      { name: 'Лидийский', semis: [0, 2, 4, 6, 7, 9, 11], char: [6] },
  phrygian:    { name: 'Фригийский', semis: [0, 1, 3, 5, 7, 8, 10], char: [1] },
  locrian:     { name: 'Локрийский', semis: [0, 1, 3, 5, 6, 8, 10], char: [6, 1] },
  pent_major:  { name: 'Пентатоника мажорная', semis: [0, 2, 4, 7, 9], char: [9] },
  pent_minor:  { name: 'Пентатоника минорная', semis: [0, 3, 5, 7, 10], char: [10] },
  blues:       { name: 'Блюзовая гамма', semis: [0, 3, 5, 6, 7, 10], char: [6] },
  harm_minor:  { name: 'Гармонический минор', semis: [0, 2, 3, 5, 7, 8, 11], char: [11, 8] },
  mel_minor:   { name: 'Мелодический минор', semis: [0, 2, 3, 5, 7, 9, 11], char: [9, 11] },
};
export const MODE_ORDER = ['ionian', 'aeolian', 'mixolydian', 'dorian', 'lydian', 'phrygian', 'locrian'];
export const EXTRA_SCALES = ['pent_major', 'pent_minor', 'blues', 'harm_minor', 'mel_minor'];

// ---------- аккорды ----------
export const CHORDS = {
  maj: { name: 'Мажорное трезвучие', sym: '', semis: [0, 4, 7] },
  min: { name: 'Минорное трезвучие', sym: 'm', semis: [0, 3, 7] },
  dim: { name: 'Уменьшённое трезвучие', sym: 'dim', semis: [0, 3, 6] },
  aug: { name: 'Увеличенное трезвучие', sym: 'aug', semis: [0, 4, 8] },
  maj7: { name: 'Большой мажорный септаккорд', sym: 'maj7', semis: [0, 4, 7, 11] },
  m7: { name: 'Малый минорный септаккорд', sym: 'm7', semis: [0, 3, 7, 10] },
  dom7: { name: 'Доминантсептаккорд', sym: '7', semis: [0, 4, 7, 10] },
  m7b5: { name: 'Полууменьшённый септаккорд', sym: 'm7♭5', semis: [0, 3, 6, 10] },
  dim7: { name: 'Уменьшённый септаккорд', sym: 'dim7', semis: [0, 3, 6, 9] },
};
export const INV_NAME = ['основной вид', '1-е обращение', '2-е обращение', '3-е обращение'];

// Звуки аккорда по возрастанию с учётом обращения: первый — бас. Полутоны от корня аккорда.
export function chordTones(type, inv = 0) {
  let t = [...CHORDS[type].semis];
  for (let i = 0; i < inv; i++) t = [...t.slice(1), t[0] + 12];
  return t;
}
// Аккорд на ступени гаммы: строим терциями внутри самой гаммы (как в классической теории)
export function chordOnDegree(scale7, degIdx, size) {
  const ext = [...scale7, ...scale7.map((x) => x + 12), ...scale7.map((x) => x + 24)];
  return Array.from({ length: size }, (_, k) => ext[degIdx + 2 * k] - ext[degIdx]); // от корня ступени
}
export const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
