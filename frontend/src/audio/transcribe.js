import { freqToMidi } from './pitch.js';
import { finalizeBeats } from '../vocal/melody.js';

// Перевод изолированного вокала в ноты («как в Melodyne», но одноголосный и попроще):
// 1) контур высоты голоса (YIN) → 2) разбиение на ноты → 3) привязка к долям и квантизация.
export const TARGET_SR = 16000; // для речи/пения достаточно, а считается в разы быстрее

const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[s.length >> 1] : NaN;
};

// ---------- 1. контур высоты ----------
// Как в pYIN: на каждом кадре берём несколько кандидатов высоты и выбираем путь через всю запись (Витерби),
// чтобы случайные призвуки и ошибки на октаву не проходили.
function candidates(buf, sr, minHz, maxHz) {
  const half = buf.length >> 1;
  const tauMax = Math.min(half - 1, Math.floor(sr / minHz));
  const tauMin = Math.max(2, Math.floor(sr / maxHz));
  const cm = new Float32Array(tauMax + 2).fill(1);
  let run = 0;
  for (let t = 1; t <= tauMax; t++) {
    let d = 0;
    for (let j = 0; j < half; j++) { const x = buf[j] - buf[j + t]; d += x * x; }
    run += d;
    cm[t] = run ? (d * t) / run : 1;
  }
  const out = [];
  for (let t = tauMin; t < tauMax; t++) {
    if (cm[t] < 0.6 && cm[t] <= cm[t - 1] && cm[t] < cm[t + 1]) {
      const den = cm[t - 1] + cm[t + 1] - 2 * cm[t];
      const tau = den ? t + (cm[t - 1] - cm[t + 1]) / (2 * den) : t;
      out.push({ m: freqToMidi(sr / tau), c: cm[t] + 0.03 * Math.log2(t / tauMin) }); // лёгкий перевес короткому периоду
    }
  }
  return out.sort((x, y) => x.c - y.c).slice(0, 5);
}

export async function trackPitch(samples, sr, opts = {}) {
  const { win = 1024, minHz = 70, maxHz = 1000, onProgress } = opts;
  const hop = Math.round(sr * 0.01);
  const n = Math.max(0, Math.floor((samples.length - win) / hop) + 1);
  const rms = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = i * hop; j < i * hop + win; j++) s += samples[j] * samples[j];
    rms[i] = Math.sqrt(s / win);
  }
  const p90 = n ? Float32Array.from(rms).sort()[Math.floor(n * 0.9)] : 0;
  const gate = Math.max(0.0015, p90 * 0.1);
  const UNVOICED = { m: NaN, c: 0.4 };
  const cols = [], back = [];
  let prev = [], cost = [];
  for (let i = 0; i < n; i++) {
    const col = rms[i] >= gate ? [...candidates(samples.subarray(i * hop, i * hop + win), sr, minHz, maxHz), UNVOICED] : [UNVOICED];
    const from = [];
    const next = col.map((s, k) => {
      let best = i ? Infinity : 0, arg = 0;
      prev.forEach((p, q) => {
        const a = Number.isNaN(p.m), b = Number.isNaN(s.m);
        const move = a && b ? 0 : a || b ? 0.2 : Math.min(1.4, 0.13 * Math.abs(p.m - s.m));
        if (cost[q] + move < best) { best = cost[q] + move; arg = q; }
      });
      from[k] = arg;
      return best + s.c;
    });
    cols.push(col); back.push(from); prev = col; cost = next;
    if (i % 150 === 0) { if (onProgress) onProgress(i / n); await new Promise((res) => setTimeout(res, 0)); }
  }
  const midi = new Float32Array(n).fill(NaN);
  let k = cost.indexOf(Math.min(...cost));
  for (let i = n - 1; i >= 0; i--) { midi[i] = cols[i][k].m; k = back[i][k]; }
  return { midi, rms, hopSec: hop / sr, offsetSec: win / 2 / sr };
}

// ---------- 2. контур → ноты (в секундах) ----------
// Второй Витерби: состояния — полутоны и пауза. Смена ноты «стоит дорого», поэтому вибрато, подъезды
// и дрожание усредняются в одну ноту, а настоящий переход на полутон проходит за ~50 мс.
export function framesToNotes(midi, hopSec, opts = {}) {
  const { minNote = 0.09, offsetSec = 0, rms = null, lo = 36 } = opts; // lo: бас ниже до большой октавы
  const n = midi.length;
  // поправка на строй певца: если всё спето на 30–40 центов мимо, ноты не должны прыгать между соседними
  let sin = 0, cos = 0;
  for (let i = 3; i < n; i++) {
    if (Math.abs(midi[i] - midi[i - 3]) < 0.3) { sin += Math.sin(2 * Math.PI * midi[i]); cos += Math.cos(2 * Math.PI * midi[i]); }
  }
  const tune = Math.atan2(sin, cos) / (2 * Math.PI);
  const LO = lo, N = 52, REST = N, SWITCH = 8, EDGE = 2;
  let cost = new Float64Array(N + 1);
  const back = [];
  for (let i = 0; i < n; i++) {
    const p = midi[i] - tune;
    let a = 0;
    for (let s = 1; s < N; s++) if (cost[s] < cost[a]) a = s;
    const next = new Float64Array(N + 1), from = new Uint8Array(N + 1);
    for (let s = 0; s <= N; s++) {
      let best = cost[s], arg = s;
      if (s === REST) { if (cost[a] + EDGE < best) { best = cost[a] + EDGE; arg = a; } }
      else {
        if (cost[a] + SWITCH < best) { best = cost[a] + SWITCH; arg = a; }
        if (cost[REST] + EDGE < best) { best = cost[REST] + EDGE; arg = REST; }
      }
      const em = Number.isNaN(p) ? (s === REST ? 0 : 1) : s === REST ? 2 : Math.min(4, ((p - LO - s) / 0.8) ** 2);
      next[s] = best + em; from[s] = arg;
    }
    cost = next; back.push(from);
  }
  const path = new Uint8Array(n);
  let k = cost.indexOf(Math.min(...cost));
  for (let i = n - 1; i >= 0; i--) { path[i] = k; k = back[i][k]; }

  let segs = [];
  for (let i = 0, j = 0; i < n; i = j) {
    while (j < n && path[j] === path[i]) j++;
    if (path[i] === REST) continue;
    // повтор той же ноты на новом слоге — виден по провалу громкости
    let from = i;
    if (rms) {
      const level = median(Array.from(rms.subarray(i, j)));
      for (let t = i + 10; t < j - 10; t++) {
        if (rms[t] < level * 0.3 && rms[t] <= rms[t - 1] && rms[t] <= rms[t + 1] && t - from >= 15 && j - t >= 15) { segs.push({ midi: LO + path[i], s: from, e: t }); from = t; }
      }
    }
    segs.push({ midi: LO + path[i], s: from, e: j });
  }
  // обрывки короче minNote отдаём соседу, если он вплотную
  const min = Math.round(minNote / hopSec);
  segs = segs.filter((g, i) => {
    if (g.e - g.s >= min) return true;
    const nx = segs[i + 1];
    if (nx && nx.s - g.e <= 5 && Math.abs(nx.midi - g.midi) <= 2) nx.s = g.s;
    return false;
  });
  // короткий одиночный скачок на октаву возвращаем к соседям
  segs.forEach((g, i) => {
    const near = segs.slice(Math.max(0, i - 3), i + 4).map((x) => x.midi);
    const d = g.midi - median(near);
    if (Math.abs(d) >= 10 && g.e - g.s < 30) g.midi -= Math.sign(d) * 12;
  });
  // «па-па-па» на быстрых фразах: это чаще всего подъезды и переходы между слогами, а не отдельные ноты
  const short = Math.round(0.12 / hopSec);
  for (let i = 0; i < segs.length; i++) {
    const g = segs[i], a = segs[i - 1], b = segs[i + 1];
    if (g.e - g.s >= short) continue;
    const nearA = a && g.s - a.e <= 5, nearB = b && b.s - g.e <= 5;
    if (nearA && nearB && a.midi === b.midi && Math.abs(g.midi - a.midi) <= 2) { a.e = b.e; segs.splice(i, 2); i--; } // дрожание туда-обратно
    else if (nearB && (Math.abs(b.midi - g.midi) <= 2 || (nearA && (g.midi - a.midi) * (b.midi - g.midi) > 0))) { b.s = g.s; segs.splice(i, 1); i--; } // подъезд или проходящий кусок
  }
  // мелкие щели закрываем, чтобы мелодия текла
  segs.forEach((g, i) => { const nx = segs[i + 1]; if (nx && nx.s - g.e <= 8) g.e = nx.s; });
  return segs.map((g) => {
    const start = Math.max(0, offsetSec + g.s * hopSec - hopSec / 2);
    return { midi: g.midi, start, dur: offsetSec + g.e * hopSec - hopSec / 2 - start };
  });
}

// Темп по началам нот: ищем, на какую сетку восьмых они ложатся лучше всего (окнами по 12 с, чтобы терпеть плавание).
// По одному голосу это оценка: бывает вдвое быстрее/медленнее, поэтому темп можно поправить после.
export function estimateBpm(notes) {
  if (notes.length < 6) return 100;
  let best = 100, top = -1;
  for (let bpm = 60; bpm <= 160; bpm += 0.5) {
    const g = 30 / bpm;
    const win = new Map();
    for (const n of notes) {
      const k = Math.floor(n.start / 12), w = Math.min(n.dur, 0.6), ph = (2 * Math.PI * n.start) / g;
      const v = win.get(k) || [0, 0];
      win.set(k, [v[0] + w * Math.cos(ph), v[1] + w * Math.sin(ph)]);
    }
    let score = 0;
    win.forEach(([c, s]) => { score += Math.hypot(c, s); });
    score *= Math.exp(-0.5 * (Math.log2(bpm / 100) / 0.6) ** 2);
    if (score > top) { top = score; best = bpm; }
  }
  return Math.round(best);
}

// ---------- 3. секунды → доли + квантизация ----------
// grid — шаг сетки в долях (0.25 = шестнадцатые при четвертной доле; 0 — без квантизации)
export function notesToBeats(notes, bpm, grid = 0.25) {
  const beatSec = 60 / bpm;
  const { notes: out, beats } = finalizeBeats(
    notes.map((n) => ({ midi: n.midi, start: n.start / beatSec, dur: n.dur / beatSec })),
    grid, { trimLead: true }, // убираем тишину в начале записи
  );
  return { notes: out, beats };
}

// Всё вместе: сэмплы 16 кГц → ноты в долях
export async function transcribeSamples(samples, sr, { bpm: wanted = null, grid = 0, minNote = 0.09, onProgress } = {}) {
  const { midi, rms, hopSec, offsetSec } = await trackPitch(samples, sr, { onProgress });
  const raw = framesToNotes(midi, hopSec, { offsetSec, minNote, rms });
  const bpm = wanted || estimateBpm(raw);
  return { raw, bpm, ...notesToBeats(raw, bpm, grid) };
}

// ---------- браузер: файл → моно 16 кГц ----------
export async function decodeToMono16k(arrayBuffer) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  try {
    const buf = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const len = Math.max(1, Math.ceil(buf.duration * TARGET_SR));
    const off = new OfflineAudioContext(1, len, TARGET_SR); // ресемплинг и сведение в моно делает браузер
    const src = off.createBufferSource();
    src.buffer = buf;
    src.connect(off.destination);
    src.start();
    const rendered = await off.startRendering();
    return { samples: rendered.getChannelData(0), duration: buf.duration };
  } finally {
    ctx.close();
  }
}
