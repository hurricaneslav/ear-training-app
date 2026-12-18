// Запуск: node src/trainer/evaluate.test.mjs  (из папки frontend)
import assert from 'node:assert/strict';
import { evalNotes, evalHold, evalAttack, evalDynamics, evalSiren, evalRange, OnsetTracker, findOnset, alignShift, shiftNotes, voicedSeconds } from './evaluate.js';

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

test('вступление: находит начало пения, не ловит короткие щелчки и дыхание', () => {
  const fr = [...gen(0, 2, () => ({ midi: null })), ...gen(2.0, 2.06, () => ({ midi: 84, rms: 0.1 })), ...gen(2.06, 3.0, () => ({ midi: null })), ...gen(3.0, 6, () => ({ midi: 55, rms: 0.1 }))];
  const o = findOnset(fr, 1.0);
  assert.ok(o >= 2.99 && o <= 3.05, 'onset ' + o);
  assert.equal(findOnset(gen(0, 5, () => ({ midi: null })), 0), null);
  assert.equal(findOnset(gen(0, 5, (t) => ({ midi: t % 0.3 < 0.1 ? 55 : null })), 0), null, 'отрывистые щелчки — не вступление');
});

test('вступление: прыжок высоты начинает новый отрезок, а не продлевает старый', () => {
  const fr = [...gen(0, 0.1, () => ({ midi: 70 })), ...gen(0.1, 0.4, () => ({ midi: 55 }))];
  const o = findOnset(fr, 0);
  assert.ok(o >= 0.09 && o <= 0.14, 'onset ' + o);
});

test('выравнивание: позднее и раннее вступление дают тот же результат, что и вовремя', () => {
  const mk = (start) => [{ midi: 60, start, end: start + 1, dur: 1, scored: true }, { midi: 64, start: start + 1, end: start + 2, dur: 1, scored: true }];
  const sung = (offset) => [...gen(0, 2, () => ({ midi: null })), ...gen(2 + offset, 3 + offset, () => ({ midi: 60, rms: 0.1 })), ...gen(3 + offset, 4 + offset, () => ({ midi: 64, rms: 0.1 }))];
  for (const off of [-1.0, 0, 1.4]) {
    const fr = sung(off);
    const sh = alignShift(findOnset(fr, 1.0), 2.0);
    assert.ok(Math.abs(sh - off) < 0.08, `сдвиг ${sh} для ${off}`);
    const aligned = evalNotes(fr, shiftNotes(mk(2.0), sh), 35, 'exact').r;
    assert.equal(aligned, 1, `при вступлении ${off} с выравниванием — все ноты`);
  }
  assert.ok(evalNotes(sung(1.4), mk(2.0), 35, 'exact').r < 1, 'без выравнивания позднее вступление терялось');
  assert.equal(alignShift(null, 2.0), 0);
  assert.equal(alignShift(9, 2.0), 2.2); assert.equal(alignShift(-5, 2.0), -1.5);
});

test('голос не услышан: мало распознанных секунд — это отсутствие записи, а не промах', () => {
  assert.ok(voicedSeconds(gen(0, 10, () => ({ midi: null })), 0, 10) < 0.01);
  assert.ok(voicedSeconds(gen(0, 10, (t) => ({ midi: t > 8 && t < 8.1 ? 55 : null })), 0, 10) < 0.35);
  assert.ok(voicedSeconds(gen(0, 10, () => ({ midi: 55 })), 2, 6) > 3.5);
});

// ---------- устойчивый отрезок голоса внутри ноты ----------
test('устойчивый отрезок: «подъезд» к ноте снизу не мешает — оценивается установившаяся часть', () => {
  const note = [{ midi: 60, start: 0, end: 0.6, dur: 0.6, scored: true }];
  // 0.25 с голос скользит с 58.2 до 60, остальное — ровно на ноте
  const fr = gen(0, 0.6, (t) => ({ midi: t < 0.25 ? 58.2 + (t / 0.25) * 1.8 : 60.05, rms: 0.1 }));
  assert.equal(evalNotes(fr, note, 35, 'exact').r, 1);
});

test('устойчивый отрезок: короткая нота 0.5 с оценивается по своему звуку, а не по остатку после пропуска 0.25 с', () => {
  const note = [{ midi: 64, start: 0, end: 0.5, dur: 0.5, scored: true }];
  const fr = gen(0, 0.5, (t) => ({ midi: t < 0.15 ? 63 : 64, rms: 0.1 })); // 0.15 с на полутон ниже, затем ровно
  assert.equal(evalNotes(fr, note, 35, 'exact').r, 1);
});

test('устойчивый отрезок: «размазанная» нота без устойчивого места — не засчитывается; ровная, но неверная — промах', () => {
  const note = [{ midi: 60, start: 0, end: 1, dur: 1, scored: true }];
  const glide = gen(0, 1, (t) => ({ midi: 58 + t * 4, rms: 0.1 })); // непрерывный глиссандо на 4 полутона за секунду
  const r1 = evalNotes(glide, note, 35, 'exact');
  assert.equal(r1.r, 0); assert.equal(r1.results[0].status, 'none');
  const wrong = gen(0, 1, () => ({ midi: 60.9, rms: 0.1 })); // стабильно на 90¢ выше
  assert.equal(evalNotes(wrong, note, 35, 'exact').results[0].status, 'miss');
});

test('устойчивый отрезок: берём самый длинный отрезок, а не случайно удачный', () => {
  const note = [{ midi: 60, start: 0, end: 1, dur: 1, scored: true }];
  // 0.15 с точно на ноте, затем 0.8 с на 60¢ выше → итог по длинному отрезку («close»), а не «hit»
  const fr = gen(0, 1, (t) => ({ midi: t < 0.15 ? 60 : 60.6, rms: 0.1 }));
  assert.equal(evalNotes(fr, note, 35, 'exact').results[0].status, 'close');
});

console.log(`\n${n} тестов прошло`);
