// Запуск: node src/trainer/session.test.mjs  (из папки frontend)
import assert from 'node:assert/strict';
import { SKILLS } from './skills.js';
import { singExercise } from './material.js';
import { exerciseToLevel, modeForStage, isPausedSkill, isSilentRound, PAUSED_MOTOR_KINDS } from './session.js';
import { TOL_BY_STAGE } from './singPlan.js';
import { NOTE_SEC, MIN_NOTE_SEC, noteSec } from './timing.js';
import { buildMelody } from '../vocal/levels.js';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const mkRng = (seed) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };
const RANGE = { lo: 40, hi: 72 };
const singable = SKILLS.filter((d) => d.modalities.includes('sing') && !isPausedSkill(d));

test('длительность ноты: на любой стадии не короче 3 секунд', () => {
  assert.equal(MIN_NOTE_SEC, 3);
  NOTE_SEC.forEach((x, i) => assert.ok(x >= 3, `стадия ${i + 1}: ${x}`));
  for (let st = 1; st <= 5; st++) assert.ok(noteSec(st) >= 3);
  assert.equal(noteSec(1), 3.5); assert.equal(noteSec(5), 3);
});

test('режим раунда по стадии: 1 — подпеваешь, 2 — фраза → повтор, 3+ — по памяти', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(modeForStage), ['along', 'listenFirst', 'memory', 'memory', 'memory']);
});

test('приостановлены ровно attack, dynamics, siren, range; hold — обычная нота и поётся', () => {
  assert.deepEqual(PAUSED_MOTOR_KINDS.sort(), ['attack', 'dynamics', 'range', 'siren']);
  const motor = SKILLS.filter((d) => d.family === 'motor');
  assert.ok(motor.some((d) => d.params.kind === 'hold' && !isPausedSkill(d)));
  motor.filter((d) => d.params.kind !== 'hold').forEach((d) => assert.ok(isPausedSkill(d), d.id));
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

test('в упражнениях-последовательностях (лады, аккорды, фразы) каждая нота звучит не меньше 3 секунд', () => {
  const fams = ['mode', 'chord', 'chordDeg', 'echo', 'harm_voice2'];
  let checked = 0;
  for (const def of singable.filter((d) => fams.includes(d.family))) {
    for (let st = 1; st <= 5; st++) {
      const ex = singExercise(def, st, { range: RANGE, rng: mkRng(st * 7 + 3), states: {} });
      if (!ex) continue;
      const shortest = Math.min(...ex.events.map((e) => (e.beats * 60) / ex.bpm));
      const min = def.params.rhythm && def.params.rhythm !== 'quarters' ? 1.5 : 3; // восьмая — половина доли
      assert.ok(shortest >= min - 1e-9, `${def.id} ст.${st}: ${shortest.toFixed(2)} с`);
      checked++;
    }
  }
  assert.ok(checked > 60);
});

test('hold (удержание) превращается в обычную длинную ноту; бурдон и аккомпанемент переносятся', () => {
  const hold = SKILLS.find((d) => d.family === 'motor' && d.params.kind === 'hold');
  const ex = singExercise(hold, 1, { range: RANGE, rng: mkRng(2), states: {} });
  const lv = exerciseToLevel(ex, 1);
  assert.equal(lv.events.length, 1);
  assert.equal((lv.events[0].beats * 60) / lv.bpm, 5, '5 секунд');
  const tone = SKILLS.find((d) => d.id === 'E:tone:3');
  const et = singExercise(tone, 1, { range: RANGE, rng: mkRng(3), states: {} });
  const lt = exerciseToLevel(et, 1);
  assert.ok(lt.accomp.length >= 1 && lt.drone != null && lt.accompAlways === !!et.backingAlways);
});

test('раунд без голоса (все ноты «none») — это не промах; раунд с промахами — обычный результат', () => {
  assert.equal(isSilentRound([{ status: 'none' }, { status: 'none' }]), true);
  assert.equal(isSilentRound([{ status: 'none' }, { status: 'miss' }]), false);
  assert.equal(isSilentRound([]), false);
});

console.log(`\n${n} тестов прошло`);
