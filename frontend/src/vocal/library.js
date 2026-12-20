// Библиотека мелодий: готовые народные и классические мелодии для интонирования.
// Хранится статически на фронтенде: ни одного запроса к серверу. Прогресс (звёзды, рекорды, статистика по нотам)
// пишется через те же vocal_attempts, что у остальных упражнений, под своим level_id.
//
// ИДЕНТИФИКАТОРЫ. level_id библиотеки = LIB_ID_BASE + номер (2 000 001 …). Не 2000+, как планировалось сначала:
// у своих мелодий level_id = 1000 + id мелодии, а id в таблице vocal_melodies — BIGSERIAL, общий на всех
// пользователей. Как только счётчик перевалит за 1000, свои мелодии получили бы level_id ≥ 2000 и столкнулись
// бы с библиотекой (а удаление такой мелодии стёрло бы статистику библиотечной). Бэкенд принимает level_id
// до 100 000 000, колонки INTEGER — 2 000 000+ проходит без изменений бэкенда.
//
// ЗАПИСЬ МЕЛОДИЙ. Ступени от тоники: 1…7 (мажорный лад), b/# — альтерация, ' — октавой выше, , — октавой ниже,
// r — пауза. Через двоеточие — длительность в ЧЕТВЕРТЯХ (1 по умолчанию; .5 — восьмая; 1.5 — четверть с точкой).
// Тоника — не обязательно первая нота (Happy Birthday начинается с квинты ниже тоники). Знак | — только для
// читаемости. Мелодия транспонируется под диапазон голоса (libraryTonic).
//
// ПРОВЕРКА. verified: 'sources' — сверено с найденной в сети нотной записью (ABC/LilyPond) — см. sources;
// 'memory' — общеизвестная мелодия, записана по памяти; сверена тестами только внутри себя (диапазон, метр,
// последовательность нот буквами) и ждёт сверки с нотами на слух. Пока мелодия не прошла сверку, она лежит в PENDING
// и в приложении не показывается.
import { fitTonics } from '../trainer/range.js';

export const LIB_ID_BASE = 2_000_000;
export const isLibraryId = (id) => Number.isInteger(id) && id >= LIB_ID_BASE;

const DEG = { 1: 0, 2: 2, 3: 4, 4: 5, 5: 7, 6: 9, 7: 11 };
const TOKEN = /^(r|([b#]?)([1-7])(['`,]*))(?::(\d*\.?\d+))?$/;

// 'pitch:beats' … → [{ semi|null, beats }]; бросает на любой опечатке, чтобы она не прошла молча
export function parseTune(src) {
  return src.replace(/\|/g, ' ').trim().split(/\s+/).map((tok) => {
    const m = TOKEN.exec(tok);
    if (!m) throw new Error(`Не разобрал «${tok}»`);
    const beats = m[5] != null ? Number(m[5]) : 1;
    if (!(beats > 0)) throw new Error(`Нулевая длительность в «${tok}»`);
    if (tok[0] === 'r') return { semi: null, beats };
    let semi = DEG[Number(m[3])] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
    for (const ch of m[4]) semi += ch === ',' ? -12 : 12;
    return { semi, beats };
  });
}

// Токены → события { semi, start, beats }; паузы сдвигают время, ведущая пауза срезается (мелодия начинается с ноты)
export function compileEvents(tokens) {
  let t = 0;
  const events = [];
  for (const k of tokens) {
    if (k.semi != null) events.push({ semi: k.semi, start: t, beats: k.beats });
    t += k.beats;
  }
  const lead = events.length ? events[0].start : 0;
  return { events: events.map((e) => ({ ...e, start: e.start - lead })), total: t, lead };
}

// difficulty 1–5 — «ощущение» от мелодии (ширина, скачки, ритм), а не число нот
const SRC = [
  {
    slug: 'hot-cross-buns', name: 'Hot Cross Buns', origin: 'английская народная', meter: [4, 4], bpm: 96, difficulty: 1,
    mode: 'major', tags: ['ступени', 'повтор ноты'], learn: 'три ступени, шаги вниз и повтор одной ноты',
    verified: 'memory',
    tune: '3 2 1:2 | 3 2 1:2 | 1:.5 1:.5 1:.5 1:.5 2:.5 2:.5 2:.5 2:.5 | 3 2 1:2',
  },
  {
    slug: 'mary-had-a-little-lamb', name: 'Mary Had a Little Lamb', origin: 'американская детская, 1830-е', meter: [4, 4], bpm: 104, difficulty: 1,
    mode: 'major', tags: ['ступени', 'терция'], learn: 'шаги и терция вверх, ровный ритм',
    verified: 'memory',
    tune: '3 2 1 2 | 3 3 3:2 | 2 2 2:2 | 3 5 5:2 | 3 2 1 2 | 3 3 3 3 | 2 2 3 2 | 1:4',
  },
  {
    slug: 'au-clair-de-la-lune', name: 'Au clair de la lune', origin: 'французская народная', meter: [4, 4], bpm: 92, difficulty: 1,
    mode: 'major', tags: ['ступени', 'терция', 'ровный ритм'], learn: 'шаги и терция, ровный ритм; две первые фразы (середина песни не записана)',
    verified: 'memory', partial: true,
    tune: '1 1 1 2 | 3:2 2:2 | 1 3 2 2 | 1:4 | 1 1 1 2 | 3:2 2:2 | 1 3 2 2 | 1:4',
  },
  {
    slug: 'frere-jacques', name: 'Frère Jacques', origin: 'французская народная', meter: [4, 4], bpm: 100, difficulty: 2,
    mode: 'major', tags: ['ступени', 'скачок вниз', 'восьмые'], learn: 'шаги вверх, восьмые, скачок вниз на кварту в конце (одноголосно, без канона)',
    verified: 'memory',
    tune: '1 2 3 1 | 1 2 3 1 | 3 4 5:2 | 3 4 5:2 | 5:.5 6:.5 5:.5 4:.5 3 1 | 5:.5 6:.5 5:.5 4:.5 3 1 | 1 5, 1:2 | 1 5, 1:2',
  },
  {
    slug: 'twinkle-twinkle', name: 'Twinkle, Twinkle, Little Star', origin: 'французская народная («Ah! vous dirai-je, maman»)', meter: [4, 4], bpm: 100, difficulty: 2,
    mode: 'major', tags: ['квинта вверх', 'спуск по ступеням'], learn: 'квинта вверх, потом спуск по ступеням',
    verified: 'memory',
    tune: '1 1 5 5 | 6 6 5:2 | 4 4 3 3 | 2 2 1:2 | 5 5 4 4 | 3 3 2:2 | 5 5 4 4 | 3 3 2:2 | 1 1 5 5 | 6 6 5:2 | 4 4 3 3 | 2 2 1:2',
  },
  {
    slug: 'jingle-bells', name: 'Jingle Bells (припев)', origin: 'Дж. Пьерпонт, 1857', meter: [4, 4], bpm: 112, difficulty: 2,
    mode: 'major', tags: ['повтор ноты', 'скачки', 'ритмический рывок'], learn: 'повторы нот, скачок на терцию вверх и вниз на кварту, ритм с точками',
    verified: 'sources', sources: ['ABC-запись припева (pages.cpsc.ucalgary.ca): совпала нота в ноту и по ритму'],
    tune: '3 3 3:2 | 3 3 3:2 | 3 5 1:1.5 2:.5 | 3:4 | 4 4 4:1.5 4:.5 | 4 3 3 3:.5 3:.5 | 3 2 2 3 | 2:2 5:2 | 3 3 3:2 | 3 3 3:2 | 3 5 1:1.5 2:.5 | 3:4 | 4 4 4:1.5 4:.5 | 4 3 3 3:.5 3:.5 | 5 5 4 2 | 1:4',
  },
  {
    slug: 'ode-to-joy', name: 'Ode to Joy', origin: 'Л. ван Бетховен, 9-я симфония, 1824', meter: [4, 4], bpm: 100, difficulty: 2,
    mode: 'major', tags: ['ступени', 'ритм с точками'], learn: 'ступенное движение, ритм с точками, возвращение к тонике',
    verified: 'memory',
    tune: '3 3 4 5 | 5 4 3 2 | 1 1 2 3 | 3:1.5 2:.5 2:2 | 3 3 4 5 | 5 4 3 2 | 1 1 2 3 | 2:1.5 1:.5 1:2 | 2 2 3 1 | 2 3:.5 4:.5 3 1 | 2 3:.5 4:.5 3 2 | 1 2 5,:2 | 3 3 4 5 | 5 4 3 2 | 1 1 2 3 | 2:1.5 1:.5 1:2',
  },
  {
    slug: 'when-the-saints', name: 'When the Saints Go Marching In', origin: 'американский спиричуэл', meter: [4, 4], bpm: 112, difficulty: 2,
    mode: 'major', tags: ['ступени', 'протяжка', 'вдох-паузы'], learn: 'ступени вверх, протяжка на длинной ноте, паузы для вдоха',
    verified: 'sources', sources: ['LilyPond-запись мелодии (de.wikibooks.org, «Oh When The Saints durch alle Tonarten»): ноты и ритм совпали'],
    tune: 'r:.5 1:.5 3:.5 4:.5 | 5:2 r:.5 1:.5 3:.5 4:.5 | 5:2 r:.5 1:.5 3:.5 4:.5 | 5 3 1 3 | 2:2 r 3:.5 2:.5 | 1:1.5 1:.5 3 5:.5 5:.5 | 5:.5 4:1.5 r 3:.5 4:.5 | 5 3 1 2 | 1:2',
  },
  {
    slug: 'row-row-row-your-boat', name: 'Row, Row, Row Your Boat', origin: 'американская, 1850-е', meter: [6, 8], bpm: 90, difficulty: 3,
    mode: 'major', tags: ['арпеджио тоники', '6/8', 'скачок на октаву'], learn: 'размер 6/8, арпеджио тоники вниз с октавы',
    verified: 'memory',
    tune: '1:1.5 1:1.5 | 1 2:.5 3:1.5 | 3 2:.5 3 4:.5 | 5:3 | 1\':.5 1\':.5 1\':.5 5:.5 5:.5 5:.5 | 3:.5 3:.5 3:.5 1:.5 1:.5 1:.5 | 5 4:.5 3 2:.5 | 1:3',
  },
  {
    slug: 'happy-birthday', name: 'Happy Birthday to You', origin: 'М. и П. Хилл, 1893', meter: [3, 4], bpm: 96, difficulty: 3,
    mode: 'major', tags: ['затакт', 'скачок на октаву', 'квинта и кварта'], learn: 'затакт, старт с квинты ниже тоники, кварта вверх, скачок на октаву вверх',
    verified: 'sources', sources: ['ABC-запись (kareiku.github.io, ключ G, переведена в C): все ноты и ритм совпали, включая «dear X» — две четверти'],
    tune: '5,:.75 5,:.25 | 6, 5, 1 | 7,:2 5,:.75 5,:.25 | 6, 5, 2 | 1:2 5,:.75 5,:.25 | 5 3 1 | 7, 6, 4:.75 4:.25 | 3 1 2 | 1:2',
  },
  {
    slug: 'joy-to-the-world', name: 'Joy to the World', origin: '«Antioch», Л. Мейсон, 1839 (по мотивам Генделя)', meter: [2, 4], bpm: 88, difficulty: 3,
    mode: 'major', tags: ['гамма вниз', 'ритм с точками', 'протяжка'], learn: 'мажорная гамма вниз на октаву с первой же ноты, ритм с точками, длинная нота',
    verified: 'sources', sources: ['ABC-запись Дж. Чамберса (trillian.mit.edu/~jc/music/abc/xmas, ключ D): все 20 тактов переведены, высоты и ритм совпали'],
    tune: '1\':1 7:.75 6:.25 | 5:1.5 4:.5 | 3 2 | 1:1.5 5:.5 | 6:1.5 6:.5 | 7:1.5 7:.5 | 1\':3.5 1\':.5 | 1\':.5 7:.5 6:.5 5:.5 | 5:.75 4:.25 3:.5 1\':.5 | 1\':.5 7:.5 6:.5 5:.5 | 5:.75 4:.25 3:.5 3:.5 | 3:.5 3:.5 3:.5 3:.25 4:.25 | 5:1.5 4:.25 3:.25 | 2:.5 2:.5 2:.5 2:.25 3:.25 | 4:1.5 3:.25 2:.25 | 1:.5 1\':1 6:.5 | 5:.75 4:.25 3:.5 4:.5 | 3 2 | 1:2',
  },
  {
    slug: 'silent-night', name: 'Silent Night', origin: 'Ф. Грубер, 1818', meter: [6, 8], bpm: 54, difficulty: 4,
    mode: 'major', tags: ['легато', '6/8', 'широкий диапазон', 'скачки'], learn: 'легато в 6/8, плавные скачки, широкий диапазон (17 полутонов), долгие ноты',
    verified: 'sources', sources: ['буквенная запись (talk.maemo.org) + ChoralWiki/CPDL: высоты совпали; ритм «Sleep in heavenly» взят по буквенной записи (CPDL даёт украшенный вариант)'],
    tune: '5:.75 6:.25 5:.5 | 3:1.5 | 5:.75 6:.25 5:.5 | 3:1.5 | 2\':1 2\':.5 | 7:1.5 | 1\':1 1\':.5 | 5:1.5 | 6:1 6:.5 | 1\':.75 7:.25 6:.5 | 5:.75 6:.25 5:.5 | 3:1.5 | 6:1 6:.5 | 1\':.75 7:.25 6:.5 | 5:.75 6:.25 5:.5 | 3:1.5 | 2\':1 2\':.5 | 4\':.75 2\':.25 7:.5 | 1\':1.5 | 3\':1.5 | 1\':.5 5:.5 3:.5 | 5:.75 4:.25 2:.5 | 1:3',
  },
];

// Не прошли сверку — в приложении не показываются (см. README/саммари: что осталось проверить)
export const PENDING = [
  {
    slug: 'amazing-grace', name: 'Amazing Grace',
    reason: 'Источники расходятся: три найденные ABC-записи по-разному ставят 7–9 такты второй фразы (D\'3 тянется 3+1 доли с паузой в одном, D\'2 B в другом) и третью фразу. Нужна сверка с нотами по сборнику или на слух.',
    variants: {
      musicaviva: "M:3/4 L:1/4 K:G D|G2B/G/|B2A|G2E|D2D|G2B/G/|B2A|d3-|d z B|d>B d/B/|G2D|E>G G/E/|D2D|…",
      wikiversity: 'partial 4 d, | g2 b8 g | b2 a4 | g2 e4 | d2 d4 | g2 b8 g | b2 a4 | d2 b4 | d4. b8 d b | g2 d4 | e4. g8 g e | d2 d4 | g2 b8 g | b2 a4 | g2 r4 g2. | g2.',
    },
  },
  {
    slug: 'dona-nobis-pacem', name: 'Dona nobis pacem',
    reason: 'Найден только инципит по ступеням (hymnary: 15325 43211 76543, F-dur) — без октав и ритма. Записать наугад нельзя.',
  },
];

// ---- сборка записей ----
const DIFF_NAME = ['', 'очень лёгкая', 'лёгкая', 'средняя', 'сложная', 'очень сложная'];
export const meterText = (m) => `${m[0]}/${m[1]}`;

function build(def, n) {
  const { events, total, lead } = compileEvents(parseTune(def.tune));
  const semis = events.map((e) => e.semi);
  const min = Math.min(...semis), max = Math.max(...semis);
  const barBeats = def.meter[0] * (4 / def.meter[1]);
  return {
    ...def,
    id: LIB_ID_BASE + n + 1,
    events, totalBeats: total, leadBeats: lead, barBeats,
    span: { min, max }, range: max - min,
    first: semis[0], last: semis[semis.length - 1],
    tol: def.difficulty <= 2 ? 45 : 40,
  };
}
export const LIBRARY = SRC.map(build);
export const LIBRARY_BY_ID = Object.fromEntries(LIBRARY.map((e) => [e.id, e]));
export const libraryEntryById = (id) => LIBRARY_BY_ID[id] || null;

// Запись → «уровень» для вокального тренажёра (так же, как melodyToLevel у своих мелодий).
// Не custom: тоника — настоящая тоника лада (первая нота у Happy Birthday — квинта ниже неё).
export function libraryLevel(entry) {
  return {
    id: entry.id, library: true, group: 'library', slug: entry.slug,
    name: entry.name,
    desc: `${entry.origin} · ${meterText(entry.meter)} · ${entry.learn}`,
    tol: entry.tol,
    difficulty: entry.difficulty * 3, // множитель очков: мелодия сложности 1 ≈ уровень 3, сложности 4 ≈ уровень 12
    bpm: entry.bpm,
    root: 60,
    events: entry.events,
  };
}
export const LIBRARY_LEVELS = LIBRARY.map(libraryLevel);
export const libraryLevelById = (id) => LIBRARY_LEVELS.find((l) => l.id === id) || null;

// Тональность под диапазон голоса: все ноты внутри range, мелодия по возможности посередине диапазона.
// Возвращает { tonic, fits }. Не помещается — тоника, при которой середина мелодии совпадает с серединой диапазона.
export function libraryTonic(entry, range, { min = 28, max = 76 } = {}) {
  const mid = Math.round((range.lo + range.hi) / 2 - (entry.span.min + entry.span.max) / 2);
  const fit = fitTonics(entry.span, range).filter((t) => t >= min && t <= max);
  if (fit.length) {
    const tonic = fit.reduce((a, b) => (Math.abs(b - mid) < Math.abs(a - mid) ? b : a));
    return { tonic, fits: true };
  }
  return { tonic: Math.max(min, Math.min(max, mid)), fits: false };
}

export const difficultyName = (d) => DIFF_NAME[d] || '';
