// Запуск: node src/trainer/session.test.mjs  (из папки frontend)
import assert from 'node:assert/strict';
import { SKILLS } from './skills.js';
import { singExercise } from './material.js';
import { exerciseToLevel, modeForStage, isSilentRound } from './session.js';
import { TOL_BY_STAGE } from './singPlan.js';
import { NOTE_SEC, noteSec } from './timing.js';
import { buildMelody } from '../vocal/levels.js';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const mkRng = (seed) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };
const RANGE = { lo: 40, hi: 72 };
const singable = SKILLS.filter((d) => d.modalities.includes('sing') && d.family !== 'motor');

test('длительность ноты: стартуем с 1.5 с и только укорачиваем', () => {
  assert.equal(noteSec(1), 1.5);
  NOTE_SEC.forEach((x, i) => assert.ok(x <= 1.5 && (!i || x < NOTE_SEC[i - 1]), `стадия ${i + 1}: ${x}`));
});

test('режим раунда по стадии: 1 — подпеваешь, 2 — фраза → повтор, 3+ — по памяти', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(modeForStage), ['along', 'listenFirst', 'memory', 'memory', 'memory']);
});

test('каждое упражнение пения → уровень для общего экрана: строится, ноты в диапазоне голоса, допуск по стадии', () => {
  let checked = 0;
  for (const def of singable) {
    for (let st = 1; st <= 5; st++) {
      const ex = singExercise(def, st, { range: RANGE, rng: mkRng(st * 31 + def.id.length), states: {} });
      if (!ex) continue;
      const lv = exerciseToLevel(ex, st);
      assert.equal(lv.trainer, true); assert.equal(lv.tol, TOL_BY_STAGE[st - 1]); assert.equal(lv.bpm, ex.bpm);
      assert.equal(lv.events.length, ex.events.length);
      const notes = buildMelody(lv, ex.tonic, 100);
      notes.forEach((x, i) => {
        assert.equal(x.midi, ex.tonic + ex.events[i].semi);
        assert.ok(x.midi >= RANGE.lo && x.midi <= RANGE.hi, `${def.id} ст.${st}: нота ${x.midi} вне диапазона`);
        if (i) assert.ok(x.start >= notes[i - 1].end - 1e-9, `${def.id}: ноты перекрываются`);
      });
      // аккомпанемент — в полутонах от тоники (иначе при смене тональности он остался бы на месте)
      lv.accomp.forEach((a) => a.midis.forEach((m, k) => assert.equal(m + ex.tonic, ex.backing[lv.accomp.indexOf(a)].midis[k])));
      checked++;
    }
  }
  assert.ok(checked > 200, 'проверено упражнений: ' + checked);
});

test('раунд без голоса (все ноты «none») — это не промах; раунд с промахами — обычный результат', () => {
  assert.equal(isSilentRound([{ status: 'none' }, { status: 'none' }]), true);
  assert.equal(isSilentRound([{ status: 'none' }, { status: 'miss' }]), false);
  assert.equal(isSilentRound([]), false);
});

console.log(`\n${n} тестов прошло`);
