// Запуск: node src/trainer/material.test.mjs   (из папки frontend)
import assert from 'node:assert/strict';
import { SKILLS, SEVENTH_GATE } from './skills.js';
import { hearTrials, singExercise, singFeasible, optionCount, makePhrase } from './material.js';
import { MODES } from './theory.js';
import { fitTonics, pickTonic } from './range.js';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const mkRng = (seed) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };
const RANGES = { default: { lo: 43, hi: 64 }, narrow: { lo: 45, hi: 57 }, wide: { lo: 40, hi: 72 }, female: { lo: 55, hi: 79 } };
const allUnlocked = Object.fromEntries(SKILLS.map((s) => [s.id, { id: s.id, unlocked: true }]));

test('диапазон: fitTonics / pickTonic', () => {
  const r = { lo: 43, hi: 64 };
  const t = fitTonics({ min: 0, max: 12 }, r);
  assert.ok(t.every((x) => x >= 43 && x + 12 <= 64) && t.length === 10);
  assert.equal(fitTonics({ min: 0, max: 30 }, r).length, 0);
  assert.equal(pickTonic({ min: 0, max: 30 }, r), null);
});

test('пение: ВСЕ поющиеся ноты в комфортном диапазоне — для каждого навыка, стадии и диапазона', () => {
  let checked = 0;
  for (const [rn, range] of Object.entries(RANGES)) {
    for (const def of SKILLS) {
      if (!def.modalities.includes('sing')) continue;
      for (let stage = 1; stage <= 5; stage++) {
        for (let seed = 1; seed <= 12; seed++) {
          const ex = singExercise(def, stage, { range, rng: mkRng(seed * 7919 + stage), states: allUnlocked });
          if (!ex) continue;
          checked++;
          const isRange = ex.scoring.kind === 'range';
          const notes = ex.events.map((e) => ex.tonic + e.semi).concat((ex.path || []).map((p) => ex.tonic + p.semi));
          if (!isRange) notes.forEach((m) => assert.ok(m >= range.lo && m <= range.hi, `${def.id} st${stage} [${rn}] нота ${m} вне ${range.lo}-${range.hi}`));
          // события упорядочены и не накладываются
          for (let i = 1; i < ex.events.length; i++) assert.ok(ex.events[i].start >= ex.events[i - 1].start + ex.events[i - 1].beats - 1e-9, `${def.id}: пересечение нот`);
          assert.ok(ex.prompt && ex.prompt.length > 3, `${def.id}: нет подсказки`);
          assert.ok(Number.isFinite(ex.tonic));
        }
      }
    }
  }
  console.log('      проверено упражнений:', checked);
});

test('пение: недоступные при узком диапазоне навыки — только ожидаемые (широкие/аккордовые)', () => {
  for (const [rn, range] of Object.entries(RANGES)) {
    const bad = SKILLS.filter((d) => d.modalities.includes('sing') && !singFeasible(d, range)).map((d) => d.id);
    console.log(`      ${rn} (${range.lo}–${range.hi}, ${range.hi - range.lo} полутонов): недоступно ${bad.length} из ${SKILLS.filter((d) => d.modalities.includes('sing')).length}`, bad.length && bad.length < 14 ? bad.join(', ') : '');
  }
  const def = RANGES.default;
  const hiBad = SKILLS.filter((d) => d.modalities.includes('sing') && !singFeasible(d, def)).length;
  assert.ok(hiBad <= 6, 'при обычном диапазоне недоступно слишком много навыков: ' + hiBad);
  // узкий диапазон (≈1 октава) — аккорды 7-х по ступеням и широкие фразы должны быть недоступны, а не «невозможными»
  assert.ok(!singFeasible(SKILLS.find((d) => d.id === 'D:echo:wide:major'), RANGES.narrow));
});

test('слух: ответ среди вариантов, число вариантов по стадии, без повторов', () => {
  let checked = 0;
  for (const def of SKILLS) {
    if (!def.modalities.includes('hear') || def.family === 'prog') continue;
    for (let stage = 1; stage <= 5; stage++) {
      const tr = hearTrials(def, stage, { rng: mkRng(stage * 31 + 5), states: allUnlocked });
      assert.equal(tr.length, 6, def.id);
      tr.forEach((t) => {
        checked++;
        assert.ok(t.options.some((o) => o.id === t.answer), `${def.id} st${stage}: ответ не среди вариантов`);
        assert.equal(new Set(t.options.map((o) => o.id)).size, t.options.length, `${def.id}: повторы вариантов`);
        assert.ok(t.options.length <= (def.params && def.params.kind === 'inv' ? 4 : optionCount(stage)), `${def.id}: слишком много вариантов`);
        assert.ok(t.options.length >= 2);
        assert.ok(t.sounds.length > 0 && t.sounds.every((s) => s.midis.every((m) => m >= 30 && m <= 90)), `${def.id}: звуки вне диапазона`);
      });
    }
  }
  console.log('      проверено попыток:', checked);
});

test('слух: корень фиксирован на стадиях 1–3 (интервалы), меняется на 4–5', () => {
  const def = SKILLS.find((d) => d.id === 'A:interval:M3:up');
  const lows = (st) => new Set(hearTrials(def, st, { rng: mkRng(3), states: allUnlocked }).map((t) => Math.min(...t.sounds[0].midis)));
  assert.equal(lows(2).size, 1);
  assert.ok(lows(4).size > 1);
});

test('слух: фокус на путанице — только два интервала в наборе, ответ среди них', () => {
  const def = SKILLS.find((d) => d.id === 'A:interval:M6:up');
  const tr = hearTrials(def, 1, { rng: mkRng(9), states: allUnlocked, focus: { a: 'M6', b: 'm7' } });
  tr.forEach((t) => { assert.ok(['M6', 'm7'].includes(t.answer)); assert.equal(t.options.length, 2); });
});

test('фразы: длина, ширина, возврат на тонику, ноты — из лада', () => {
  const rng = mkRng(77);
  for (const len of [3, 4, 5, 6, 8]) for (let i = 0; i < 50; i++) {
    const ph = makePhrase({ semis: MODES.dorian.semis, len, width: 12, rng });
    assert.equal(ph.length, len);
    const sem = ph.map((e) => e.semi);
    assert.ok(Math.max(...sem) - Math.min(...sem) <= 12);
    sem.forEach((x) => assert.ok(MODES.dorian.semis.includes(((x % 12) + 12) % 12)));
    for (let k = 1; k < len; k++) assert.notEqual(sem[k], sem[k - 1], 'повтор соседних нот');
    if (len >= 4) assert.equal(sem[len - 1], 0, 'фраза не вернулась на тонику');
  }
});

test('ритм: синкопа и восьмые дают разные длительности', () => {
  const rng = mkRng(5);
  const q = makePhrase({ semis: MODES.ionian.semis, len: 5, rhythm: 'quarters', width: 7, rng });
  const e = makePhrase({ semis: MODES.ionian.semis, len: 5, rhythm: 'eighths', width: 7, rng });
  const s = makePhrase({ semis: MODES.ionian.semis, len: 5, rhythm: 'syncopa', width: 7, rng });
  assert.ok(q.slice(0, -1).every((x) => x.beats === 1));
  assert.ok(e.some((x) => x.beats === 0.5));
  assert.ok(s.some((x) => x.beats === 0.5) && s.some((x) => x.beats === 1.5));
});

test('арпеджио, лады, аккорды по ступеням, второй голос: ВСЕ ноты одной длины; длина ноты — параметр стадии', () => {
  const ids = SKILLS.filter((d) => ['mode', 'chord', 'chordDeg', 'echo', 'harm_voice2'].includes(d.family) && d.params.rhythm !== 'eighths' && d.params.rhythm !== 'syncopa').map((d) => d.id);
  const want = { 1: 1.5, 2: 1.3, 3: 1.15, 4: 1.0, 5: 0.85 };
  let checked = 0;
  for (const id of ids) {
    const def = SKILLS.find((d) => d.id === id);
    for (let st = 1; st <= 5; st++) {
      const ex = singExercise(def, st, { range: { lo: 40, hi: 72 }, rng: mkRng(st * 7 + 1), states: {} });
      if (!ex) continue;
      const sec = ex.events.map((e) => (e.beats * 60) / ex.bpm);
      sec.forEach((x) => assert.ok(Math.abs(x - want[st]) < 1e-9, `${id} ст.${st}: нота ${x} с, ожидали ${want[st]}`));
      checked++;
    }
  }
  assert.ok(checked > 100, 'проверено упражнений: ' + checked);
});

test('кадансовая фраза: удлинённая последняя нота — только по опции cadence', () => {
  const a = makePhrase({ semis: MODES.ionian.semis, len: 5, width: 7, rng: mkRng(3) });
  const b = makePhrase({ semis: MODES.ionian.semis, len: 5, width: 7, rng: mkRng(3), cadence: true });
  assert.equal(a[a.length - 1].beats, 1);
  assert.ok(b[b.length - 1].beats >= 1.5);
  assert.deepEqual(a.map((e) => e.semi), b.map((e) => e.semi), 'опция меняет только длительность');
});

test('ритмические фразы: самая короткая нота (восьмая) не короче 0.4 с на любой стадии', () => {
  for (const st of [1, 3, 5]) {
    const ex = singExercise(SKILLS.find((d) => d.id === 'D:rhythm:syncopa'), st, { range: { lo: 40, hi: 72 }, rng: mkRng(9), states: {} });
    const mn = Math.min(...ex.events.map((e) => (e.beats * 60) / ex.bpm));
    assert.ok(mn >= 0.4, `ст.${st}: ${mn}`);
  }
});

test('септаккорды закрыты гейтом: ступени мажора + эхо-фраза из 5 нот на стадии ≥3', () => {
  const gated = SKILLS.filter((d) => d.gated).map((d) => d.id);
  for (const id of ['C:chord:maj7:root', 'C:chord:dom7:root', 'C:chord:m7:inv', 'C:bydeg:seventh:major', 'E:tone:7', 'E:roots:iiVI']) assert.ok(gated.includes(id), id);
  for (const id of ['C:chord:maj:root', 'C:bydeg:triad:major', 'E:tone:3', 'E:roots:IVviIV']) assert.ok(!gated.includes(id), id);
  assert.ok(SEVENTH_GATE.includes('D:echo:len5:major') && SEVENTH_GATE.filter((x) => x.startsWith('B:degree')).length === 7);
});

test('одиночные целевые ноты (интервал, ступень, тон над басом) и прогрессии тоже идут по шкале стадии, а не тянутся 3 с', () => {
  const want = { 1: 1.5, 2: 1.3, 3: 1.15, 4: 1.0, 5: 0.85 };
  let checked = 0;
  for (const def of SKILLS.filter((d) => ['interval', 'degree', 'tone', 'roots', 'guide'].includes(d.family))) {
    for (let st = 1; st <= 5; st++) {
      const ex = singExercise(def, st, { range: { lo: 40, hi: 72 }, rng: mkRng(st + 11), states: {} });
      if (!ex) continue;
      ex.events.forEach((e) => assert.ok(Math.abs((e.beats * 60) / ex.bpm - want[st]) < 1e-9, `${def.id} ст.${st}: ${(e.beats * 60) / ex.bpm}`));
      checked++;
    }
  }
  assert.ok(checked > 80, 'проверено: ' + checked);
});

console.log(`\n${n} тестов прошло`);

test('прогрессии и бас: ответы среди вариантов, первый аккорд — тоника, вариант ответа проигрывается', () => {
  for (const def of SKILLS.filter((s) => s.family === 'prog')) {
    for (const t of hearTrials(def, 1, { rng: mkRng(7), states: allUnlocked }, 40)) {
      const { kind, level } = def.params;
      assert.equal(t.seq.length, kind === 'rhythm' || (kind === 'dict' && level === 3) ? 4 : 3, def.id);
      assert.ok(t.seq.every((x) => t.options.some((o) => o.id === x)), def.id);
      assert.equal(t.playIds(t.seq).length, t.sounds.length);
      assert.ok(t.sounds.every((s) => s.midis.every((m) => m >= 30 && m <= 90)));
    }
  }
});
