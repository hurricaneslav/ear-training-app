// Запуск: node src/trainer/singPlan.test.mjs  (из папки frontend)
import assert from 'node:assert/strict';
import { SKILLS } from './skills.js';
import { singExercise } from './material.js';
import { planAttempt } from './singPlan.js';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const mkRng = (seed) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };
const get = (id, stage, seed = 3) => singExercise(SKILLS.find((d) => d.id === id), stage, { range: { lo: 43, hi: 64 }, rng: mkRng(seed), states: {} });
const voices = (p) => p.sounds.map((s) => s.voice);

test('стадия 1: эталон звучит вместе с пением, бурдон и след включены', () => {
  const ex = get('B:degree:5:major', 1), p = planAttempt(ex, 1);
  assert.ok(voices(p).includes('ref') && voices(p).includes('drone') && voices(p).includes('cue'));
  const ref = p.sounds.find((s) => s.voice === 'ref');
  assert.ok(Math.abs(ref.start - p.singStart) < 1e-9, 'эталон должен стартовать вместе с пением');
  assert.ok(p.show.blocks && p.show.liveTrace && !p.previewWin);
});

test('стадия 2: сначала эталон (прослушивание), потом пение без эталона; след виден', () => {
  const ex = get('B:degree:5:major', 2), p = planAttempt(ex, 2);
  assert.ok(p.previewWin && p.previewWin.end < p.singStart);
  assert.ok(p.sounds.filter((s) => s.voice === 'ref').every((s) => s.start < p.singStart), 'эталон не должен звучать во время пения');
  assert.ok(p.show.liveTrace);
});

test('стадия 3: только тоника/бурдон; цель видна, след скрыт', () => {
  const ex = get('A:interval:M6:down', 3), p = planAttempt(ex, 3);
  assert.deepEqual([...new Set(voices(p))].sort(), ['cue']);
  assert.ok(p.show.blocks && !p.show.liveTrace);
  const m = get('B:mode:ionian', 3), pm = planAttempt(m, 3);
  assert.ok(voices(pm).includes('drone'));
});

test('стадия 4: цель скрыта (только текст), тоника звучит коротко перед попыткой, бурдона нет', () => {
  const ex = get('B:mode:dorian', 4), p = planAttempt(ex, 4);
  assert.ok(!p.show.blocks && !p.show.sub && !p.show.liveTrace);
  assert.ok(voices(p).includes('cue') && !voices(p).includes('drone'));
});

test('стадия 5: тоника только на первой попытке блока; потом тишина', () => {
  const ex = get('B:degree:3:major', 5);
  assert.ok(voices(planAttempt(ex, 5, { firstAttempt: true })).includes('cue'));
  assert.equal(planAttempt(ex, 5, { firstAttempt: false }).sounds.length, 0);
  assert.ok(voices(planAttempt(ex, 5, { firstAttempt: false, tonicChanged: true })).includes('cue'));
  assert.ok(planAttempt(ex, 5, { firstAttempt: false }).tol === 20);
});

test('эхо-фразы: на стадии 3+ фраза проигрывается один раз, а цель скрыта', () => {
  const ex = get('D:echo:len4:major', 3), p = planAttempt(ex, 3);
  assert.ok(p.previewWin && !p.show.blocks);
  assert.ok(p.sounds.filter((s) => s.voice === 'ref').every((s) => s.start < p.singStart));
});

test('гармония: бас звучит всегда (droneAlways), мелодия второго голоса — тоже', () => {
  const tone = get('E:tone:3', 5), pt = planAttempt(tone, 5);
  assert.ok(voices(pt).includes('bass'), 'бас задания — отдельный голос, не глушится ползунком бурдона');
  const v2 = get('E:voice2:third', 5), pv = planAttempt(v2, 5);
  assert.ok(voices(pv).includes('backing'));
  const roots = get('E:roots:iiVI', 5), pr = planAttempt(roots, 5);
  assert.ok(!voices(pr).includes('backing'), 'аккорды-подсказка исчезают на стадии 4–5');
  assert.ok(voices(planAttempt(roots, 2)).includes('backing'));
});

test('времена: звуки не раньше нуля; пение целиком внутри попытки; ноты упорядочены', () => {
  for (const def of SKILLS) {
    if (!def.modalities.includes('sing')) continue;
    for (let st = 1; st <= 5; st++) {
      const ex = singExercise(def, st, { range: { lo: 43, hi: 64 }, rng: mkRng(st + 11), states: {} });
      if (!ex) continue;
      const p = planAttempt(ex, st);
      p.sounds.forEach((s) => assert.ok(s.start >= 0 && s.dur > 0, `${def.id} st${st}`));
      assert.ok(p.singEnd <= p.end && p.singStart > 0.5, def.id);
      for (let i = 1; i < p.notes.length; i++) assert.ok(p.notes[i].start >= p.notes[i - 1].end - 1e-9);
      assert.ok(p.tol >= 20 && p.tol <= 50);
    }
  }
});

test('сирена: траектория в секундах, диапазон на экране', () => {
  const ex = get('F:siren', 3), p = planAttempt(ex, 3);
  assert.equal(p.path.length, 3);
  assert.ok(p.path[1].t > p.path[0].t && p.path[1].midi > p.path[0].midi);
});

test('счёт «раз-два»: со 2-й стадии есть щелчки перед пением; подгонки начала под вступление нет — ноты стоят на своих местах', () => {
  const p2 = planAttempt(get('A:interval:M3:up', 2), 2);
  assert.equal(p2.clicks.length, 2);
  assert.ok(p2.clicks[0] < p2.clicks[1] && p2.clicks[1] < p2.singStart && p2.clicks[0] > p2.listenEnd, 'щелчки в тишине между звучанием и пением');
  for (const st of [1, 2, 3, 4, 5]) {
    const p = planAttempt(get('B:degree:5:major', st), st);
    assert.ok(!p.align && Math.abs(p.notes[0].start - p.singStart) < 1e-9, 'первая нота начинается ровно с окном «пой»');
    assert.ok(Math.abs(p.end - p.singEnd - 0.6) < 1e-9);
  }
  assert.equal(planAttempt(get('A:interval:M3:up', 1), 1).clicks.length, 0);
});

test('бас, над которым поётся задание (тон над басом), — отдельный голос «bass», а не украшение «drone»', () => {
  const tone = planAttempt(get('E:tone:3', 1), 1).sounds.map((x) => x.voice);
  assert.ok(tone.includes('bass') && !tone.includes('drone'), tone.join());
  const deg = planAttempt(get('B:degree:5:major', 1), 1).sounds.map((x) => x.voice);
  assert.ok(deg.includes('drone') && !deg.includes('bass'), deg.join());
});

test('калибровка шума: на первой попытке до звука есть тишина ≥0.6 с', () => {
  const ex = get('B:degree:5:major', 3);
  const p = planAttempt(ex, 3, { calibrate: true });
  assert.ok(Math.min(...p.sounds.map((s) => s.start)) >= 0.7, 'первый звук раньше конца калибровки');
  const q = planAttempt(ex, 3, { calibrate: false });
  assert.ok(Math.min(...q.sounds.map((s) => s.start)) < 0.7);
});

test('эхо: после фразы нет повторного напоминания тоники (оно могло ловиться микрофоном как «голос»)', () => {
  const ex = get('D:echo:len4:major', 2), p = planAttempt(ex, 2);
  const cues = p.sounds.filter((s) => s.voice === 'cue');
  assert.equal(cues.length, 1);
  assert.ok(cues[0].start + cues[0].dur <= p.previewWin.start);
});

console.log(`\n${n} тестов прошло`);
