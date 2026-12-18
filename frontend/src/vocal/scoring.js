// Оценка исполнения. Чистые функции — без аудио и DOM, можно тестировать в Node.
export const PASS_RATE = 0.6;

// Разница в центах, свёрнутая в диапазон [-600, 600): октава считается эквивалентной,
// поэтому мужской и женский голос могут петь одну и ту же мелодию в своём регистре.
export function foldCents(c) {
  return ((((c + 600) % 1200) + 1200) % 1200) - 600;
}

// frames: [{ t, midi|null }] — время в секундах той же шкалы, что и note.start/end.
// octave: 'any' — октава не важна (разница сворачивается), 'exact' — считается как есть
export function scoreNote(frames, note, tol, octave = 'any') {
  const skip = Math.min(0.25, note.dur * 0.35); // пропускаем «вхождение» в ноту
  const ws = note.start + skip;
  const inWin = frames.filter((f) => f.t >= ws && f.t <= note.end);
  const voiced = inWin.filter((f) => f.midi != null);
  if (voiced.length < 4 || voiced.length / inWin.length < 0.4) {
    return { err: null, absErr: null, score: 0, status: 'none' };
  }
  const errs = voiced
    .map((f) => (octave === 'exact' ? (f.midi - note.midi) * 100 : foldCents((f.midi - note.midi) * 100)))
    .sort((a, b) => a - b);
  const err = errs[errs.length >> 1]; // медиана — устойчива к срывам и вибрато
  const absErr = Math.abs(err);
  let score;
  if (absErr <= tol / 2) score = 1;
  else if (absErr >= tol * 2) score = 0;
  else score = 1 - (absErr - tol / 2) / (tol * 1.5);
  const status = absErr <= tol ? 'hit' : absErr <= tol * 2 ? 'close' : 'miss';
  return { err, absErr, score, status };
}

export function summarize(noteResults, level) {
  const n = noteResults.length;
  const hits = noteResults.filter((r) => r.status === 'hit').length;
  const hitRate = n ? hits / n : 0;
  const sumScore = noteResults.reduce((a, r) => a + r.score, 0);
  const accuracy = n ? sumScore / n : 0;
  const measured = noteResults.filter((r) => r.absErr != null);
  const avgAbsErr = measured.length
    ? measured.reduce((a, r) => a + r.absErr, 0) / measured.length
    : null;

  let streak = 0, maxStreak = 0;
  noteResults.forEach((r) => {
    streak = r.status === 'hit' ? streak + 1 : 0;
    maxStreak = Math.max(maxStreak, streak);
  });

  const passed = hitRate >= PASS_RATE;
  const stars = !passed ? 0 : accuracy >= 0.85 ? 3 : accuracy >= 0.7 ? 2 : 1;
  // сложнее уровень — больше очков; серия попаданий даёт бонус.
  // difficulty — место уровня в списке по сложности (у своей мелодии — от допуска); id для этого не годится:
  // у своих мелодий он 1000+, и очки раздувались бы в разы.
  const points = Math.round((sumScore * 10 + maxStreak * 2) * (1 + 0.15 * (level.difficulty ?? 0)));
  return { hits, hitRate, accuracy, avgAbsErr, maxStreak, passed, stars, points };
}

export function scoreAttempt(notes, frames, level, octave = 'any') {
  const results = notes.map((n) => scoreNote(frames, n, level.tol, octave));
  return { notes: results, ...summarize(results, level) };
}

// ---------------------------------------------------------------------------------------------
// Оценка ноты по УСТОЙЧИВОМУ ОТРЕЗКУ голоса (используется в «Тренировке дня»).
// Вместо «выбросить первые 0.25 с» ищем внутри окна ноты самый длинный отрезок, на котором голос
// «стоит на месте» (разброс высоты ≤ STABLE.band полутона, без провалов дольше STABLE.maxGap с),
// и оцениваем только его: медиана отрезка против целевой ноты. Так не важно, сколько голос «подъезжал»
// к ноте (на короткой ноте 0.5 с фиксированный пропуск съедал большую часть звука), а скользящая
// «размазанная» нота, на которой голос ни разу не встал на месте, честно получает «не услышал».
// Берём САМЫЙ ДЛИННЫЙ отрезок, а не самый удачный — иначе можно было бы «выхватить» случайно
// попавшие в ноту полсекунды из шести.
export const STABLE = {
  band: 0.8,       // полутонов: допустимый разброс высоты внутри отрезка (вибрато ±30–40¢ укладывается)
  maxGap: 0.12,    // с: провал в распознавании дольше этого рвёт отрезок
  minFrames: 5,    // не меньше стольких кадров
  minFrac: 0.3,    // отрезок — не короче 30% длины ноты…
  minSec: 0.12,    // …но не короче 0.12 с
  maxSec: 0.35,    // …и требовать больше 0.35 с не нужно
};

// frames — [{ t, midi|null }] по возрастанию t. Возвращает самый длинный устойчивый отрезок в [from, to].
export function findStableRun(frames, from, to, opts = {}) {
  const { band, maxGap } = { ...STABLE, ...opts };
  const v = frames.filter((f) => f.t >= from && f.t <= to && f.midi != null);
  let best = null, i = 0;
  for (let j = 0; j < v.length; j++) {
    if (j > 0 && v[j].t - v[j - 1].t > maxGap) i = j; // провал: новый отрезок
    for (;;) { // сужаем слева, пока разброс больше допустимого
      let lo = Infinity, hi = -Infinity;
      for (let k = i; k <= j; k++) { if (v[k].midi < lo) lo = v[k].midi; if (v[k].midi > hi) hi = v[k].midi; }
      if (hi - lo <= band) break;
      i++;
    }
    const dur = v[j].t - v[i].t;
    if (!best || dur >= best.dur) best = { i, j, dur, n: j - i + 1 }; // при равенстве — более поздний (голос уже устоялся)
  }
  return best ? { ...best, midis: v.slice(best.i, best.j + 1).map((f) => f.midi), from: v[best.i].t, to: v[best.j].t } : null;
}

export function scoreNoteStable(frames, note, tol, octave = 'any', opts = {}) {
  const o = { ...STABLE, ...opts };
  const need = Math.min(o.maxSec, Math.max(o.minSec, o.minFrac * note.dur));
  const run = findStableRun(frames, note.start, note.end, o);
  if (!run || run.n < o.minFrames || run.dur < need) {
    return { err: null, absErr: null, score: 0, status: 'none', stable: false };
  }
  const errs = run.midis
    .map((m) => (octave === 'exact' ? (m - note.midi) * 100 : foldCents((m - note.midi) * 100)))
    .sort((a, b) => a - b);
  const err = errs[errs.length >> 1];
  const absErr = Math.abs(err);
  let score;
  if (absErr <= tol / 2) score = 1;
  else if (absErr >= tol * 2) score = 0;
  else score = 1 - (absErr - tol / 2) / (tol * 1.5);
  const status = absErr <= tol ? 'hit' : absErr <= tol * 2 ? 'close' : 'miss';
  return { err, absErr, score, status, stable: true, segFrom: run.from, segTo: run.to };
}
