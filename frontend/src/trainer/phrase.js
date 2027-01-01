// Партии для «Практики на инструменте»: фраза в тональности, сложность растёт по одной «ручке».
export const LEVELS = [
  { name: 'три ноты по соседству', modes: ['major'], len: [3, 3], leap: 1, durs: [1], bpm: 72, listens: 99, key: true, tonic: true },
  { name: 'скачки и восьмые', modes: ['major', 'minor'], len: [4, 5], leap: 4, durs: [1, 0.5], bpm: 76, listens: 99, key: true, tonic: true },
  { name: 'не с тоники, синкопы, барабаны', modes: ['major', 'minor'], len: [5, 6], leap: 4, durs: [1, 0.5, 1.5], bpm: 84, listens: 5, key: true, drums: true },
  { name: 'лады, тональность не дана', modes: ['minor', 'dorian', 'mixolydian'], len: [6, 7], leap: 5, durs: [1, 0.5, 1.5], bpm: 88, listens: 3, drums: true, chords: true },
  { name: 'фанк: шестнадцатые и проходящие', modes: ['minor', 'dorian', 'mixolydian'], len: [8, 10], leap: 7, durs: [0.5, 0.25, 0.75, 1], bpm: 92, listens: 2, drums: true, chords: true, chrom: true },
];
const SC = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10], mixolydian: [0, 2, 4, 5, 7, 9, 10] };
export const RANGE = { bass: [28, 35], piano: [55, 66], guitar: [48, 59] }; // где лежит тоника

export function makePhrase(level, inst, rng = Math.random) {
  const L = LEVELS[level - 1];
  const pick = (a) => a[Math.floor(rng() * a.length)];
  const between = ([a, b]) => a + Math.floor(rng() * (b - a + 1));
  const mode = pick(L.modes), sc = SC[mode], T = between(RANGE[inst]);
  const semi = (d) => sc[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);
  const len = between(L.len);
  let d = L.tonic ? 0 : pick([2, 4, 5, 1]), at = 0;
  const notes = [];
  for (let i = 0; i < len; i++) {
    let s = semi(d);
    if (L.chrom && i > 0 && i < len - 1 && rng() < 0.18) s -= 1; // проходящий полутон снизу
    const beats = i === len - 1 ? 2 : pick(L.durs);
    notes.push({ midi: T + s, at, beats });
    at += beats;
    let next;
    do { next = d + pick([-1, 1]) * (1 + Math.floor(rng() * rng() * L.leap)); } while (next < -3 || next > 9);
    d = i === len - 2 ? pick([0, 0, 4, 2]) : next; // конец тяготеет к опорным ступеням
  }
  return { level, mode, T, notes, beats: at, bpm: L.bpm, chords: [0, 3, 4, 0].map((r) => [0, 2, 4].map((k) => 48 + ((T + semi(r + k)) % 12))) };
}

// Сравнение без учёта октавы и задержки: ноты — общей подпоследовательностью, ритм — по промежуткам между нотами
export function compare(phrase, played) {
  const a = phrase.notes, b = played, n = a.length, m = b.length;
  const same = (i, j) => (((a[i].midi - b[j].midi) % 12) + 12) % 12 === 0;
  const t = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = same(i, j) ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const pairs = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    if (same(i, j) && t[i][j] === t[i + 1][j + 1] + 1) { pairs.push([i, j]); i++; j++; } else if (t[i + 1][j] >= t[i][j + 1]) i++; else j++;
  }
  const beat = 60 / phrase.bpm;
  let good = 0;
  for (let k = 1; k < pairs.length; k++) {
    const want = (a[pairs[k][0]].at - a[pairs[k - 1][0]].at) * beat, got = b[pairs[k][1]].start - b[pairs[k - 1][1]].start;
    if (Math.abs(got - want) < Math.max(0.12, 0.25 * beat)) good++;
  }
  return { hit: new Set(pairs.map(([i]) => i)), acc: pairs.length / Math.max(n, m), rhythm: pairs.length > 1 ? good / (pairs.length - 1) : null };
}
