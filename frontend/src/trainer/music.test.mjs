// Запуск: node src/trainer/music.test.mjs  (из папки frontend)
import assert from 'node:assert/strict';
import { LEVELS } from '../vocal/levels.js';
import {
  levelItem, melodyItem, libraryItem, itemFits, trimEvents, musicExercise, musicAttempts, pickMusic,
  MUSIC_LEVEL_IDS, MUSIC_STAGES, MUSIC_MAX_SEC,
} from './music.js';
import { planAttempt } from './singPlan.js';
import { evalNotes } from './evaluate.js';
import { LIBRARY } from '../vocal/library.js';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const mkRng = (seed) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };
const RANGES = [{ lo: 45, hi: 57 }, { lo: 43, hi: 64 }, { lo: 40, hi: 72 }, { lo: 55, hi: 79 }];
const level = (id) => LEVELS.find((l) => l.id === id);

test('мелодии из старых уровней: во всех диапазонах и на всех стадиях все ноты внутри диапазона, план попытки корректен', () => {
  let checked = 0;
  for (const R of RANGES) for (const id of MUSIC_LEVEL_IDS) {
    const item = levelItem(level(id));
    assert.ok(itemFits(item, R), `уровень ${id} не влезает в ${JSON.stringify(R)}`);
    let key = null;
    MUSIC_STAGES.forEach((st) => {
      const ex = musicExercise(item, st, { range: R, rng: mkRng(id + st), fixedTonic: key });
      assert.ok(ex, `нет упражнения ${id} ст.${st}`);
      if (key == null) key = ex.tonic;
      assert.equal(ex.tonic, key, 'тональность на протяжении блока не меняется');
      ex.events.forEach((e) => { assert.ok(ex.tonic + e.semi >= R.lo && ex.tonic + e.semi <= R.hi, 'нота вне диапазона'); });
      const p = planAttempt(ex, st);
      for (let i = 1; i < p.notes.length; i++) assert.ok(p.notes[i].start >= p.notes[i - 1].end - 1e-9);
      assert.ok(p.singEnd <= p.end);
      if (st >= 3) assert.ok(p.previewWin && !p.show.blocks, 'по памяти: фраза играется один раз, цель скрыта');
      if (st === 1) assert.ok(!p.previewWin && p.show.blocks);
      checked++;
    });
  }
  assert.ok(checked >= 80);
});

test('сколько попыток: блок укладывается в 2–3 минуты, не меньше 3 попыток', () => {
  for (const R of RANGES) for (const id of MUSIC_LEVEL_IDS) {
    const a = musicAttempts(levelItem(level(id)), R);
    assert.ok(a.attempts >= 3 && a.attempts <= 5, `попыток ${a.attempts}`);
    assert.ok(a.seconds >= 100 && a.seconds <= 195, `${id}: ${a.seconds} с`);
  }
});

test('своя мелодия: паузы сохраняются, длинная обрезается до начала (≤20 с), слишком широкая не подходит под диапазон', () => {
  const notes = Array.from({ length: 40 }, (_, i) => ({ id: 'n' + i, midi: 60 + (i % 5), start: i * 1.5, dur: 1 })); // паузы по 0.5 доли
  const item = melodyItem({ id: 3, name: 'Длинная', bpm: 90, tol: 40, notes });
  const last = item.events[item.events.length - 1];
  assert.ok(item.trimmed && (last.start + last.beats) * (60 / item.bpm) <= MUSIC_MAX_SEC + 1e-9);
  assert.ok(item.events[1].start - (item.events[0].start + item.events[0].beats) > 0, 'пауза между нотами осталась');
  const wide = melodyItem({ id: 4, name: 'Широкая', bpm: 90, tol: 40, notes: [{ id: 'a', midi: 40, start: 0, dur: 1 }, { id: 'b', midi: 80, start: 1, dur: 1 }, { id: 'c', midi: 41, start: 2, dur: 1 }] });
  assert.ok(!itemFits(wide, { lo: 43, hi: 64 }));
  const ex = musicExercise(item, 2, { range: RANGES[1], rng: mkRng(1) });
  assert.ok(ex && ex.events.length === item.events.length);
});

test('выбор: подходящая мелодия есть всегда, если диапазон хоть сколько-то разумный; совсем узкий — нет блока', () => {
  for (const R of RANGES) assert.ok(pickMusic({ range: R, rng: mkRng(5) }));
  const narrow = pickMusic({ range: { lo: 60, hi: 67 }, rng: mkRng(5) }); // 7 полутонов: мелодии I–III не влезают, а короткие из библиотеки — да
  assert.ok(narrow && (narrow.kind === 'library' || [0, 3].includes(narrow.levelId)), JSON.stringify(narrow));
  assert.equal(pickMusic({ range: { lo: 60, hi: 62 }, rng: mkRng(5) }), null, 'в 2 полутона не помещается ничего — блока нет, а не мелодия за пределами голоса');
});

test('оценка музыкальной попытки: идеальное пение по плану → все ноты попали (проход через planAttempt + evalNotes)', () => {
  const item = levelItem(level(8));
  const ex = musicExercise(item, 2, { range: RANGES[1], rng: mkRng(2) });
  const p = planAttempt(ex, 2);
  const frames = [];
  for (let t = 0; t < p.end; t += 0.02) {
    const nt = p.notes.find((x) => t >= x.start && t < x.end);
    frames.push({ t, midi: nt ? nt.midi + 0.05 : null, rms: 0.1 });
  }
  const r = evalNotes(frames, p.notes, p.tol, 'exact');
  assert.equal(r.r, 1);
});

test('библиотека в музыкальном блоке: берутся только короткие мелодии, они влезают в диапазон, тональность одна на весь блок', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 200; seed++) {
    const R = RANGES[seed % RANGES.length];
    const d = pickMusic({ range: R, rng: mkRng(seed * 13 + 5) });
    if (!d || d.kind !== 'library') continue;
    const e = LIBRARY.find((x) => x.id === d.libId);
    seen.add(e.slug);
    const item = libraryItem(e);
    const sec = (e.totalBeats - e.leadBeats) * (60 / item.bpm);
    assert.ok(sec <= 24, `${e.slug}: ${sec.toFixed(1)} с — слишком длинная для блока`);
    assert.ok(itemFits(item, R));
    let key = null;
    MUSIC_STAGES.forEach((st) => {
      const ex = musicExercise(item, st, { range: R, rng: mkRng(seed + st), fixedTonic: key });
      assert.ok(ex); if (key == null) key = ex.tonic; assert.equal(ex.tonic, key);
      ex.events.forEach((ev) => assert.ok(ex.tonic + ev.semi >= R.lo && ex.tonic + ev.semi <= R.hi));
      planAttempt(ex, st);
    });
    const a = musicAttempts(item, R);
    assert.ok(a.attempts >= 3 && a.seconds >= 90 && a.seconds <= 200, `${e.slug}: ${a.attempts} попыток, ${a.seconds} с`);
  }
  assert.ok(seen.size >= 5, 'в выбор попадают разные мелодии библиотеки: ' + [...seen]);
  assert.ok(!seen.has('silent-night') && !seen.has('jingle-bells') && !seen.has('ode-to-joy'), 'длинные — не берём');
});

test('«Другое» в музыкальном блоке: avoid исключает и мелодию библиотеки', () => {
  const first = pickMusic({ range: RANGES[1], rng: mkRng(4), melodies: [] });
  for (let i = 0; i < 30; i++) {
    const d = pickMusic({ range: RANGES[1], rng: mkRng(100 + i), melodies: [], avoid: first });
    assert.ok(d && JSON.stringify(d) !== JSON.stringify(first));
  }
});

console.log(`\n${n} тестов прошло`);
