// Запуск: node src/vocal/library.test.mjs  (из папки frontend)
import assert from 'node:assert/strict';
import {
  LIBRARY, PENDING, LIB_ID_BASE, isLibraryId, parseTune, compileEvents, libraryLevel, LIBRARY_LEVELS, libraryTonic, libraryEntryById,
} from './library.js';
import { LEVELS, buildMelody, degreeLabel } from './levels.js';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const bySlug = (s) => LIBRARY.find((e) => e.slug === s);

// ---------- независимая запись нот: буквы (C4 = 60), в тональности C; тоника = C4 ----------
const LETTER = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const midiOf = (name) => {
  const m = /^([A-G])(#|b)?(\d)$/.exec(name);
  assert.ok(m, 'не разобрал ноту ' + name);
  return 12 * (Number(m[3]) + 1) + LETTER[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
};
const lettersToSemis = (s) => s.replace(/\|/g, ' ').trim().split(/\s+/).map((x) => midiOf(x) - 60);
const semisOf = (slug) => bySlug(slug).events.map((e) => e.semi);

// ---------- мини-разбор ABC (для мелодий, у которых есть найденная нотная запись) ----------
// key: тоника (MIDI) и знаки при ключе; unit — длина L в четвертях. Поддержано ровно то, что встречается в записях:
// ноты A–G/a–g с , ', длительности 3 /2 3/4 /, пары > (с точкой), лига -, паузы z, скобки/украшения игнорируются.
function parseAbc(src, { tonic, sharps = [], unit }) {
  const text = src.replace(/\s+-/g, '-').replace(/-\s*\|\s*/g, '- ').replace(/"[^"]*"/g, '').replace(/[()HM]|\[\||\|\]|\|\||:\||\|:/g, ' ').replace(/\|/g, ' ');
  const re = /([A-Ga-gz])([,']*)(\d+\/\d+|\d*\/?\d*)([<>]?)(-?)/g;
  const out = [];
  let m, pendingDot = null;
  while ((m = re.exec(text)) !== null) {
    if (!m[0].trim()) continue;
    const [, L, oct, lenS, dot, tie] = m;
    let mult = 1;
    if (lenS) {
      if (lenS.includes('/')) {
        const [a, b] = lenS.split('/');
        mult = (a === '' ? 1 : Number(a)) / (b === '' ? 2 : Number(b));
      } else mult = Number(lenS);
    }
    if (pendingDot === '>') mult *= 0.5; else if (pendingDot === '<') mult *= 1.5;
    if (dot === '>') mult *= 1.5; else if (dot === '<') mult *= 0.5;
    pendingDot = dot || null;
    if (L === 'z') { out.push({ midi: null, beats: mult * unit }); continue; }
    const up = L === L.toLowerCase();
    let midi = 12 * ((up ? 5 : 4) + 1) + LETTER[L.toUpperCase()];
    if (sharps.includes(L.toUpperCase())) midi += 1;
    for (const ch of oct) midi += ch === ',' ? -12 : 12;
    out.push({ midi: midi - tonic + 60, beats: mult * unit, tie: !!tie });
  }
  // лиги: склеиваем соседние ноты одной высоты
  const merged = [];
  for (const k of out) {
    const last = merged[merged.length - 1];
    if (last && last.tie && last.midi === k.midi && k.midi != null) { last.beats += k.beats; last.tie = k.tie; } else merged.push({ ...k });
  }
  return merged;
}
const compare = (slug, expected, { skipLastBeats = false } = {}) => {
  const e = bySlug(slug);
  const got = [];
  let t = 0;
  // события вместе с паузами, как в источнике: восстанавливаем паузы по зазорам (ведущая пауза срезана компилятором)
  e.events.forEach((ev) => { if (ev.start > t + 1e-9) got.push({ midi: null, beats: ev.start - t }); got.push({ midi: 60 + ev.semi, beats: ev.beats }); t = ev.start + ev.beats; });
  const exp = expected.slice(expected.findIndex((x) => x.midi != null)); // тоже без ведущих пауз
  assert.equal(got.length, exp.length, `${slug}: событий ${got.length}, в источнике ${exp.length}`);
  got.forEach((g, i) => {
    assert.equal(g.midi, exp[i].midi, `${slug}: нота ${i}: ${g.midi} вместо ${exp[i].midi}`);
    if (skipLastBeats && i === got.length - 1) return;
    assert.ok(Math.abs(g.beats - exp[i].beats) < 1e-9, `${slug}: длительность ноты ${i}: ${g.beats} вместо ${exp[i].beats}`);
  });
};

// ================= общие свойства =================
test('идентификаторы: уникальны, ≥ 2 000 000, не пересекаются со встроенными (0–99) и своими (1000 + id) мелодиями', () => {
  const ids = LIBRARY.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length);
  ids.forEach((id) => {
    assert.ok(isLibraryId(id) && id >= LIB_ID_BASE && id <= 100_000_000, 'level_id в пределах, которые принимает бэкенд: ' + id);
    assert.ok(!LEVELS.some((l) => l.id === id));
  });
  assert.ok(!isLibraryId(1000 + 999_999), 'свои мелодии (1000 + id) библиотечными не считаются, пока их id < 1 999 000');
  assert.equal(libraryEntryById(ids[0]).slug, LIBRARY[0].slug);
});

test('состав первой партии: 12 мелодий, у каждой полные метаданные; не прошедшие сверку — в PENDING, а не в библиотеке', () => {
  assert.equal(LIBRARY.length, 12);
  LIBRARY.forEach((e) => {
    ['slug', 'name', 'origin', 'mode', 'learn', 'verified'].forEach((k) => assert.ok(e[k] && typeof e[k] === 'string', `${e.slug}.${k}`));
    assert.ok(Array.isArray(e.meter) && e.meter.length === 2);
    assert.ok(e.bpm >= 40 && e.bpm <= 140, e.slug + ' bpm');
    assert.ok(Number.isInteger(e.difficulty) && e.difficulty >= 1 && e.difficulty <= 5);
    assert.ok(e.tags.length >= 1);
    assert.ok(['sources', 'memory'].includes(e.verified));
    if (e.verified === 'sources') assert.ok(e.sources && e.sources.length, e.slug + ' — сверена, но не указано с чем');
  });
  assert.deepEqual(PENDING.map((p) => p.slug).sort(), ['amazing-grace', 'dona-nobis-pacem']);
  PENDING.forEach((p) => { assert.ok(!LIBRARY.some((e) => e.slug === p.slug)); assert.ok(p.reason.length > 20); });
});

test('метр: сумма длительностей кратна такту (в т.ч. с затактом и паузами) — ловит ошибки в ритме', () => {
  LIBRARY.forEach((e) => {
    const bars = e.totalBeats / e.barBeats;
    assert.ok(Math.abs(bars - Math.round(bars)) < 1e-9, `${e.slug}: ${e.totalBeats} долей при такте ${e.barBeats} — ${bars} тактов`);
  });
  const bars = Object.fromEntries(LIBRARY.map((e) => [e.slug, e.totalBeats / e.barBeats]));
  assert.deepEqual(bars, {
    'hot-cross-buns': 4, 'mary-had-a-little-lamb': 8, 'au-clair-de-la-lune': 8, 'frere-jacques': 8, 'twinkle-twinkle': 12, 'jingle-bells': 16,
    'ode-to-joy': 16, 'when-the-saints': 8, 'row-row-row-your-boat': 8, 'happy-birthday': 8, 'joy-to-the-world': 20, 'silent-night': 12,
  });
});

test('диапазон, первая и последняя нота: как у оригинала', () => {
  const want = { // [min, max, первая, последняя] в полутонах от тоники
    'hot-cross-buns': [0, 4, 4, 0], 'mary-had-a-little-lamb': [0, 7, 4, 0], 'au-clair-de-la-lune': [0, 4, 0, 0],
    'frere-jacques': [-5, 9, 0, 0], 'twinkle-twinkle': [0, 9, 0, 0], 'jingle-bells': [0, 7, 4, 0], 'ode-to-joy': [-5, 7, 4, 0],
    'when-the-saints': [0, 7, 0, 0], 'row-row-row-your-boat': [0, 12, 0, 0], 'happy-birthday': [-5, 7, -5, 0],
    'joy-to-the-world': [0, 12, 12, 0], 'silent-night': [0, 17, 7, 0],
  };
  LIBRARY.forEach((e) => {
    const [mn, mx, f, l] = want[e.slug];
    assert.deepEqual([e.span.min, e.span.max, e.first, e.last], [mn, mx, f, l], e.slug);
    assert.equal(e.range, mx - mn);
  });
});

test('события: время идёт без перекрытий, первая нота — в нуле, паузы — только зазоры', () => {
  LIBRARY.forEach((e) => {
    assert.equal(e.events[0].start, 0, e.slug);
    for (let i = 1; i < e.events.length; i++) {
      const prev = e.events[i - 1];
      assert.ok(e.events[i].start >= prev.start + prev.beats - 1e-9, `${e.slug}: нота ${i} начинается раньше конца предыдущей`);
    }
  });
});

test('разбор записи: бросает на опечатке, понимает октавы, альтерации и паузы', () => {
  assert.throws(() => parseTune('1 2 8'));
  assert.throws(() => parseTune('1 2:0'));
  assert.deepEqual(parseTune("5, 1' #4 b7 r:.5").map((k) => k.semi), [-5, 12, 6, 10, null]);
  const { events, lead } = compileEvents(parseTune('r:.5 1:.5 r 3:.5'));
  assert.equal(lead, 0.5);
  assert.deepEqual(events, [{ semi: 0, start: 0, beats: 0.5 }, { semi: 4, start: 1.5, beats: 0.5 }]);
});

// ================= построчная сверка с независимой буквенной записью =================
test('Hot Cross Buns — ноты по буквам', () => {
  assert.deepEqual(semisOf('hot-cross-buns'), lettersToSemis('E4 D4 C4 | E4 D4 C4 | C4 C4 C4 C4 D4 D4 D4 D4 | E4 D4 C4'));
});
test('Mary Had a Little Lamb — ноты по буквам', () => {
  assert.deepEqual(semisOf('mary-had-a-little-lamb'), lettersToSemis('E4 D4 C4 D4 | E4 E4 E4 | D4 D4 D4 | E4 G4 G4 | E4 D4 C4 D4 | E4 E4 E4 E4 | D4 D4 E4 D4 | C4'));
});
test('Au clair de la lune — ноты по буквам (две фразы)', () => {
  const phrase = 'C4 C4 C4 D4 | E4 D4 | C4 E4 D4 D4 | C4';
  assert.deepEqual(semisOf('au-clair-de-la-lune'), lettersToSemis(`${phrase} | ${phrase}`));
});
test('Frère Jacques — ноты по буквам; скачок вниз на кварту в конце', () => {
  assert.deepEqual(semisOf('frere-jacques'), lettersToSemis(
    'C4 D4 E4 C4 | C4 D4 E4 C4 | E4 F4 G4 | E4 F4 G4 | G4 A4 G4 F4 E4 C4 | G4 A4 G4 F4 E4 C4 | C4 G3 C4 | C4 G3 C4'));
  const s = semisOf('frere-jacques');
  assert.equal(s[s.length - 2] - s[s.length - 3], -5);
});
test('Twinkle — ноты по буквам; квинта вверх в самом начале', () => {
  const a = 'C4 C4 G4 G4 | A4 A4 G4 | F4 F4 E4 E4 | D4 D4 C4';
  const b = 'G4 G4 F4 F4 | E4 E4 D4';
  assert.deepEqual(semisOf('twinkle-twinkle'), lettersToSemis(`${a} | ${b} | ${b} | ${a}`));
  assert.equal(semisOf('twinkle-twinkle')[2] - semisOf('twinkle-twinkle')[1], 7);
});
test('Ode to Joy — ноты по буквам, ритм с точками', () => {
  const A = 'E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4';
  const A1 = `${A} | E4 D4 D4`, A2 = `${A} | D4 C4 C4`;
  const B = 'D4 D4 E4 C4 | D4 E4 F4 E4 C4 | D4 E4 F4 E4 D4 | C4 D4 G3';
  assert.deepEqual(semisOf('ode-to-joy'), lettersToSemis(`${A1} | ${A2} | ${B} | ${A2}`));
  const ev = bySlug('ode-to-joy').events;
  assert.deepEqual(ev.slice(12, 15).map((e) => e.beats), [1.5, 0.5, 2], 'E. D D — точка у первой ноты');
});
test('Row, Row, Row Your Boat — ноты по буквам, 6/8: арпеджио тоники вниз с октавы', () => {
  assert.deepEqual(semisOf('row-row-row-your-boat'), lettersToSemis(
    'C4 C4 | C4 D4 E4 | E4 D4 E4 F4 | G4 | C5 C5 C5 G4 G4 G4 | E4 E4 E4 C4 C4 C4 | G4 F4 E4 D4 | C4'));
  assert.deepEqual(bySlug('row-row-row-your-boat').events.slice(0, 2).map((e) => e.beats), [1.5, 1.5]);
});

// ================= сверка с найденными нотными записями (ABC / LilyPond), разобранными независимо =================
test('Happy Birthday — совпадает с ABC-записью (ключ G, L=1/4) нота в ноту и по длительности', () => {
  const abc = 'D3/4D/4 | E D G | F2 D3/4D/4 | E D A | G2 D3/4D/4 | d B G | (F HE) c3/4c/4 | B G A | G2 |]';
  compare('happy-birthday', parseAbc(abc, { tonic: 67, sharps: ['F'], unit: 1 }));
  // и независимо — по буквам в C: «dear» берёт октавный скачок вверх от «Hap-py»
  assert.deepEqual(semisOf('happy-birthday'), lettersToSemis(
    'G3 G3 | A3 G3 C4 | B3 G3 G3 | A3 G3 D4 | C4 G3 G3 | G4 E4 C4 | B3 A3 F4 F4 | E4 C4 D4 | C4'));
});

test('Joy to the World — совпадает с ABC Дж. Чамберса (ключ D, 2/4, L=1/8) нота в ноту и по длительности', () => {
  const abc = `d2 c>B | A3 G | F2 E2 | D3 | A | B3 B | c3 c | d4 - | d3 | d | dc BA | A>G Fd | dc BA | A>G F |
    F | FF FF/G/ | A3 G/F/ | EE EE/F/ | G3 | F/E/ | Dd- dB | A>G FG | F2 E2 | D4`;
  compare('joy-to-the-world', parseAbc(abc, { tonic: 62, sharps: ['F', 'C'], unit: 0.5 }));
  const s = semisOf('joy-to-the-world');
  assert.deepEqual(s.slice(0, 8), [12, 11, 9, 7, 5, 4, 2, 0], 'мажорная гамма вниз с первой же ноты');
});

test('Jingle Bells — совпадает с ABC припева (L=1/4); финальная концовка «G G F D C» — по памяти, отдельно', () => {
  const first = 'e e e2 | e e e2 | e g c3/2 d1/2 | e4 | f f f3/2 f1/2 | f e e e1/2 e1/2 | e d d e | d2 g2 |';
  const second = 'e e e2 | e e e2 | e g c3/2 d1/2 | e4 | f f f3/2 f1/2 | f e e e1/2 e1/2 | g g f d | c4';
  compare('jingle-bells', parseAbc(`${first} ${second}`, { tonic: 72, unit: 1 }));
  const s = semisOf('jingle-bells');
  assert.equal(s[7] - s[6], 3, 'E→G: терция вверх');
  assert.equal(s[8] - s[7], -7, 'G→C: квинта вниз — C здесь НИЖЕ E (а не октавой выше)');
});

test('When the Saints — совпадает с LilyPond-записью (de.wikibooks) нота в ноту и по длительности, паузы тоже', () => {
  // r8 c8 e f | g2 r8 c8 e f | g2 r8 c8 e f | g4 e c e | d2 r4 e8 d | c4. c8 e4 g8 g | g f4. r4 e8 f | g4 e c d | c2
  const N = (midi, beats) => ({ midi, beats });
  const R = (beats) => ({ midi: null, beats });
  const exp = [R(.5), N(60, .5), N(64, .5), N(65, .5),
    N(67, 2), R(.5), N(60, .5), N(64, .5), N(65, .5),
    N(67, 2), R(.5), N(60, .5), N(64, .5), N(65, .5),
    N(67, 1), N(64, 1), N(60, 1), N(64, 1),
    N(62, 2), R(1), N(64, .5), N(62, .5),
    N(60, 1.5), N(60, .5), N(64, 1), N(67, .5), N(67, .5),
    N(67, .5), N(65, 1.5), R(1), N(64, .5), N(65, .5),
    N(67, 1), N(64, 1), N(60, 1), N(62, 1),
    N(60, 2)];
  compare('when-the-saints', exp);
});

test('Silent Night — высоты и ритм совпадают с буквенной записью (talk.maemo.org, 6/8); последняя нота у нас дольше (3 доли вместо 1.5)', () => {
  const abc = 'G>A G | E3 | G>A G | E3 | d2 d | B3 | c2 c | G3 | A2 A | c>B A | G>A G | E3 | A2 A | c>B A | G>A G | E3 | d2 d | f>d B | c3 | e3 | c G E | G>F D | C3';
  compare('silent-night', parseAbc(abc, { tonic: 60, unit: 0.5 }), { skipLastBeats: true });
  const ev = bySlug('silent-night').events;
  assert.equal(ev[ev.length - 1].beats, 3, 'финальная нота — полный такт (6/8)');
});

// ================= подбор тональности =================
test('libraryTonic: все ноты внутри диапазона голоса; если помещается — fits=true, мелодия ближе к середине диапазона', () => {
  const ranges = [{ lo: 43, hi: 64 }, { lo: 45, hi: 57 }, { lo: 48, hi: 64 }, { lo: 55, hi: 79 }, { lo: 40, hi: 72 }];
  for (const r of ranges) for (const e of LIBRARY) {
    const { tonic, fits } = libraryTonic(e, r);
    if (e.range <= r.hi - r.lo) {
      assert.ok(fits, `${e.slug} должна поместиться в ${JSON.stringify(r)}`);
      assert.ok(tonic + e.span.min >= r.lo && tonic + e.span.max <= r.hi, `${e.slug}: ${tonic} вне диапазона ${JSON.stringify(r)}`);
      const mid = (r.lo + r.hi) / 2 - (e.span.min + e.span.max) / 2;
      assert.ok(Math.abs(tonic - mid) <= 1, `${e.slug}: тоника ${tonic}, середина ${mid}`);
    } else assert.equal(fits, false, `${e.slug} не должна помещаться в ${JSON.stringify(r)}`);
  }
  // самая широкая (Silent Night, 17) не помещается в узкий диапазон — об этом нужно сказать, а не молча транспонировать
  assert.equal(libraryTonic(bySlug('silent-night'), { lo: 45, hi: 57 }).fits, false);
  assert.equal(libraryTonic(bySlug('silent-night'), { lo: 43, hi: 64 }).fits, true);
});

test('уровень для тренажёра: строится buildMelody, времена идут по порядку, очки растут со сложностью, подписи ступеней для нот ниже тоники', () => {
  LIBRARY.forEach((e) => {
    const lv = libraryLevel(e);
    assert.equal(lv.id, e.id); assert.equal(lv.library, true); assert.ok(!lv.custom);
    const notes = buildMelody(lv, 60, 100);
    assert.equal(notes.length, e.events.length);
    notes.forEach((x, i) => { if (i) assert.ok(x.start >= notes[i - 1].end - 1e-9); assert.equal(x.midi, 60 + e.events[i].semi); });
    const sec = notes[notes.length - 1].end;
    assert.ok(sec > 8 && sec < 80, `${e.slug}: ${sec.toFixed(1)} с`); // не короче 8 и не длиннее ~минуты
  });
  assert.equal(LIBRARY_LEVELS.length, LIBRARY.length);
  assert.ok(libraryLevel(bySlug('silent-night')).difficulty > libraryLevel(bySlug('hot-cross-buns')).difficulty);
  assert.equal(degreeLabel(-5), '5,'); // Happy Birthday начинается с квинты ниже тоники
});

console.log(`\n${n} тестов прошло`);
