// Запуск: node src/trainer/evaluate.test.mjs  (из папки frontend)
import assert from 'node:assert/strict';
import { evalNotes, evalHold, evalAttack, evalDynamics, evalSiren, evalRange } from './evaluate.js';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const FPS = 50;
const gen = (t0, t1, f) => { const o = []; for (let t = t0; t < t1; t += 1 / FPS) o.push({ t, ...f(t) }); return o; };

test('ноты: попадание/промах считаются по допуску', () => {
  const notes = [{ midi: 60, start: 0, end: 1, dur: 1, scored: true }, { midi: 64, start: 1, end: 2, dur: 1, scored: true }];
  const fr = [...gen(0, 1, () => ({ midi: 60.1, rms: 0.1 })), ...gen(1, 2, () => ({ midi: 64.9, rms: 0.1 }))];
  const r = evalNotes(fr, notes, 35, 'exact');
  assert.equal(r.r, 0.5);
});

test('удержание: ровная нота — высокий балл, плавающая — низкий, чужая нота — штраф', () => {
  const steady = gen(0, 5.5, (t) => ({ midi: 55 + 0.04 * Math.sin(t * 30), rms: 0.1 }));
  assert.ok(evalHold(steady, { start: 0, dur: 5 }, 55, 15).r > 0.9);
  const drift = gen(0, 5.5, (t) => ({ midi: 55 + t * 0.35, rms: 0.1 }));
  assert.ok(evalHold(drift, { start: 0, dur: 5 }, 55, 15).r < 0.6);
  const wrong = gen(0, 5.5, () => ({ midi: 58, rms: 0.1 }));
  assert.ok(evalHold(wrong, { start: 0, dur: 5 }, 55, 15).r < 0.4);
  assert.equal(evalHold([], { start: 0, dur: 5 }, 55, 15).r, 0);
});

test('вход: сразу в ноту — 1, «подъезд» снизу — низко', () => {
  const clean = gen(0, 1, () => ({ midi: 57.05, rms: 0.1 }));
  assert.ok(evalAttack(clean, { start: 0 }, 57, 25).r > 0.95);
  const scoop = gen(0, 1, (t) => ({ midi: 57 - Math.max(0, 0.5 - t) * 5, rms: 0.1 }));
  assert.ok(evalAttack(scoop, { start: 0 }, 57, 25).r < 0.6);
});

test('крещендо: громкость растёт при ровной высоте — высокий балл; ровная громкость — низкий', () => {
  const cresc = gen(0, 6, (t) => ({ midi: 52, rms: 0.02 + t * 0.03 }));
  assert.ok(evalDynamics(cresc, { start: 0, dur: 6 }, 52, 35).r > 0.85);
  const flat = gen(0, 6, () => ({ midi: 52, rms: 0.08 }));
  assert.ok(evalDynamics(flat, { start: 0, dur: 6 }, 52, 35).r < 0.5);
});

test('сирена: плавный подъём и спуск по траектории — высокий балл; стоять на месте — низкий', () => {
  const path = [{ t: 0, midi: 50 }, { t: 4, midi: 62 }, { t: 8, midi: 50 }];
  const good = gen(0, 8, (t) => ({ midi: t <= 4 ? 50 + 3 * t : 62 - 3 * (t - 4), rms: 0.1 }));
  assert.ok(evalSiren(good, { start: 0, dur: 8 }, path, 250).r > 0.95);
  const still = gen(0, 8, () => ({ midi: 50, rms: 0.1 }));
  assert.ok(evalSiren(still, { start: 0, dur: 8 }, path, 250).r < 0.5);
});

test('диапазон: устойчивая нота выше границы расширяет, срыв/короткая нота — нет', () => {
  const up = gen(0, 4, (t) => ({ midi: t < 2 ? 60 : 65.2, rms: 0.1 }));
  const r = evalRange(up, { start: 0, dur: 4 }, 'hi', 64);
  assert.equal(r.r, 1); assert.equal(r.extend, 65);
  const blip = gen(0, 4, (t) => ({ midi: t > 1.9 && t < 2.2 ? 70 : 60, rms: 0.1 }));
  const b = evalRange(blip, { start: 0, dur: 4 }, 'hi', 64);
  assert.ok(b.r < 1 && b.extend == null);
  const lo = gen(0, 4, () => ({ midi: 41.8, rms: 0.1 }));
  assert.equal(evalRange(lo, { start: 0, dur: 4 }, 'lo', 43).extend, 42);
});

console.log(`\n${n} тестов прошло`);
