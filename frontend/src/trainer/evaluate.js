// Оценка попытки пения по кадрам с микрофона: frames = [{ t, midi|null, rms }] (t — секунды от начала попытки).
// Чистые функции без аудио и DOM — проверяются в evaluate.test.mjs.
import { scoreNote } from '../vocal/scoring.js';

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };
const cents = (a, b) => (a - b) * 100;

// Мелодия/ноты: каждая оцениваемая нота — по обычной оценке; результат попытки = доля попаданий.
export function evalNotes(frames, notes, tol, octave) {
  const scored = notes.filter((n) => n.scored !== false);
  const res = scored.map((n) => scoreNote(frames, n, tol, octave));
  const hits = res.filter((r) => r.status === 'hit').length;
  return { r: scored.length ? hits / scored.length : 0, results: res, scored };
}

// Удержание: нужная нота + ровность (доля кадров в пределах ±tol центов от медианы). Окно — после «вхождения» (0.5 c).
export function evalHold(frames, { start, dur }, target, tol) {
  const win = frames.filter((f) => f.t >= start + 0.5 && f.t <= start + dur);
  const voiced = win.filter((f) => f.midi != null);
  if (voiced.length < 6 || voiced.length / win.length < 0.6) return { r: 0, why: 'тихо или нет звука' };
  const med = median(voiced.map((f) => f.midi));
  const stable = voiced.filter((f) => Math.abs(cents(f.midi, med)) <= tol).length / voiced.length;
  const offKey = Math.abs(cents(med, target)) > 100;
  return { r: offKey ? stable * 0.3 : stable, stable, medianErr: cents(med, target), why: offKey ? 'не та нота' : null };
}

// Точный вход: первые ~0.35 с после начала должны быть в допуске (без «подъезда» к ноте)
export function evalAttack(frames, { start }, target, tol) {
  const win = frames.filter((f) => f.t >= start + 0.08 && f.t <= start + 0.45 && f.midi != null);
  if (win.length < 3) return { r: 0, why: 'не успел взять ноту' };
  const inTol = win.filter((f) => Math.abs(cents(f.midi, target)) <= tol).length / win.length;
  return { r: inTol, firstErr: cents(win[0].midi, target) };
}

// Крещендо: громкость растёт (последняя треть заметно громче первой) при ровной высоте
export function evalDynamics(frames, { start, dur }, target, tol) {
  const win = frames.filter((f) => f.t >= start + 0.4 && f.t <= start + dur && f.midi != null && f.rms != null);
  if (win.length < 9) return { r: 0, why: 'тихо или нет звука' };
  const third = Math.floor(win.length / 3);
  const avg = (a) => a.reduce((s, f) => s + f.rms, 0) / a.length;
  const ratio = avg(win.slice(-third)) / Math.max(1e-6, avg(win.slice(0, third)));
  const growth = Math.max(0, Math.min(1, (ratio - 1) / 1.2)); // ×2.2 по амплитуде (≈ +7 дБ) — полный балл
  const med = median(win.map((f) => f.midi));
  const stable = win.filter((f) => Math.abs(cents(f.midi, med)) <= tol).length / win.length;
  const onKey = Math.abs(cents(med, target)) <= 100;
  return { r: (0.6 * growth + 0.4 * stable) * (onKey ? 1 : 0.5), ratio, stable };
}

// Сирена: голос идёт по плавной траектории; path — [{ t, midi }] опорные точки (линейно между ними)
export function evalSiren(frames, { start, dur }, path, tol) {
  const win = frames.filter((f) => f.t >= start && f.t <= start + dur);
  if (win.length < 10) return { r: 0, why: 'тихо или нет звука' };
  const at = (t) => {
    for (let i = 1; i < path.length; i++) {
      if (t <= path[i].t) { const a = path[i - 1], b = path[i]; return a.midi + ((t - a.t) / (b.t - a.t)) * (b.midi - a.midi); }
    }
    return path[path.length - 1].midi;
  };
  const ok = win.filter((f) => f.midi != null && Math.abs(cents(f.midi, at(f.t - start))) <= tol).length;
  return { r: ok / win.length };
}

// Расширение диапазона: самая высокая/низкая устойчивая нота (≥ 0.8 с в пределах ±80 центов)
export function evalRange(frames, { start, dur }, side, edge) {
  const win = frames.filter((f) => f.t >= start && f.t <= start + dur && f.midi != null);
  let best = null, run = [];
  const flush = () => {
    if (run.length >= 2 && run[run.length - 1].t - run[0].t >= 0.8) {
      const m = median(run.map((f) => f.midi));
      if (best == null || (side === 'hi' ? m > best : m < best)) best = m;
    }
    run = [];
  };
  for (const f of win) {
    if (run.length && (Math.abs(cents(f.midi, run[0].midi)) > 80 || f.t - run[run.length - 1].t > 0.25)) flush();
    run.push(f);
  }
  flush();
  if (best == null) return { r: 0, why: 'не удержал ноту дольше секунды' };
  const gain = side === 'hi' ? best - edge : edge - best;
  const r = gain >= 1 ? 1 : gain >= 0 ? 0.8 : gain >= -2 ? 0.5 : 0.2;
  return { r, reached: best, extend: gain >= 1 ? (side === 'hi' ? Math.floor(best) : Math.ceil(best)) : null };
}
