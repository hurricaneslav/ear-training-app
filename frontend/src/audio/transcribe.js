import { detectPitch, freqToMidi } from './pitch.js';
import { finalizeBeats } from '../vocal/melody.js';

// Перевод изолированного вокала в ноты («как в Melodyne», но одноголосный и попроще):
// 1) контур высоты голоса (YIN) → 2) разбиение на ноты → 3) привязка к долям и квантизация.
export const TARGET_SR = 16000; // для речи/пения достаточно, а считается в разы быстрее

const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[s.length >> 1] : NaN;
};

// ---------- 1. контур высоты ----------
// Возвращает midi по кадрам (NaN — нет голоса/не тональный звук) и шаг кадров в секундах.
export async function trackPitch(samples, sr, opts = {}) {
  const { win = 1024, minHz = 70, maxHz = 1000, onProgress } = opts;
  const hop = Math.round(sr * 0.01); // шаг 10 мс
  const n = Math.max(0, Math.floor((samples.length - win) / hop) + 1);

  const rms = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    const o = i * hop;
    for (let j = 0; j < win; j++) s += samples[o + j] * samples[o + j];
    rms[i] = Math.sqrt(s / win);
  }
  // порог «есть голос» — доля от типичной громкости записи, а не фиксированное число:
  // работает и на тихих, и на громких файлах
  const sorted = Float32Array.from(rms).sort();
  const p90 = n ? sorted[Math.floor(n * 0.9)] : 0;
  const gate = Math.max(0.0015, p90 * 0.12);

  const midi = new Float32Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (rms[i] >= gate) {
      const r = detectPitch(samples.subarray(i * hop, i * hop + win), sr, { minHz, maxHz, rmsGate: 0 });
      if (r) midi[i] = freqToMidi(r.freq);
    }
    if (i % 150 === 0) {
      if (onProgress) onProgress(i / n);
      await new Promise((res) => setTimeout(res, 0)); // отдаём управление, чтобы страница не зависала
    }
  }
  return { midi, hopSec: hop / sr, offsetSec: win / 2 / sr };
}

// ---------- 2. контур → ноты (в секундах) ----------
function cleanContour(midi) {
  const n = midi.length;
  const out = Float32Array.from(midi);
  // выбросы: кадры, резко (> 5 полутонов) выпадающие из окружения — обычно «скачок на октаву» YIN
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(midi[i])) continue;
    const near = [];
    for (let k = Math.max(0, i - 4); k <= Math.min(n - 1, i + 4); k++) if (!Number.isNaN(midi[k])) near.push(midi[k]);
    if (near.length >= 4 && Math.abs(midi[i] - median(near)) > 5) out[i] = NaN;
  }
  // медианный фильтр по 5 кадрам — убирает дрожание
  const sm = Float32Array.from(out);
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(out[i])) continue;
    const w = [];
    for (let k = Math.max(0, i - 2); k <= Math.min(n - 1, i + 2); k++) if (!Number.isNaN(out[k])) w.push(out[k]);
    sm[i] = median(w);
  }
  // короткие провалы (≤ 4 кадров) между близкими значениями — заполняем
  let i = 0;
  while (i < n) {
    if (Number.isNaN(sm[i])) {
      let j = i;
      while (j < n && Number.isNaN(sm[j])) j++;
      if (i > 0 && j < n && j - i <= 4 && Math.abs(sm[i - 1] - sm[j]) < 1) {
        for (let k = i; k < j; k++) sm[k] = sm[i - 1] + ((sm[j] - sm[i - 1]) * (k - i + 1)) / (j - i + 1);
      }
      i = j;
    } else i++;
  }
  return sm;
}

export function framesToNotes(midi, hopSec, opts = {}) {
  const { minNote = 0.09, maxGap = 0.06, switchFrames = 4, switchSemi = 0.65, offsetSec = 0 } = opts;
  const m = cleanContour(midi);
  const n = m.length;
  const segs = [];
  let cur = null, pend = [], gap = 0;
  const close = () => { if (cur) segs.push(cur); cur = null; pend = []; };

  for (let i = 0; i < n; i++) {
    const v = m[i];
    if (Number.isNaN(v)) {
      gap++;
      if (cur && gap * hopSec > maxGap) close();
      continue;
    }
    gap = 0;
    if (!cur) { cur = { s: i, e: i, vals: [v] }; continue; }
    const center = median(cur.vals.slice(-15));
    if (Math.abs(v - center) > switchSemi) {
      pend.push({ i, v });
      if (pend.length >= switchFrames) { // новая нота: отклонение держится дольше 40 мс
        segs.push(cur);
        cur = { s: pend[0].i, e: i, vals: pend.map((p) => p.v) };
        pend = [];
      }
    } else {
      for (const p of pend) cur.vals.push(p.v); // короткий всплеск — считаем частью той же ноты
      pend = [];
      cur.vals.push(v);
      cur.e = i;
    }
  }
  close();

  let notes = segs.map((sg) => {
    const start = offsetSec + sg.s * hopSec - hopSec / 2;
    const end = offsetSec + (sg.e + 1) * hopSec - hopSec / 2;
    return { midi: Math.round(median(sg.vals)), start: Math.max(0, start), dur: end - Math.max(0, start) };
  });

  const mergeSame = (list) => {
    const out = [];
    for (const nt of list) {
      const prev = out[out.length - 1];
      if (prev && prev.midi === nt.midi && nt.start - (prev.start + prev.dur) < maxGap + 0.03) {
        prev.dur = nt.start + nt.dur - prev.start;
      } else out.push({ ...nt });
    }
    return out;
  };
  notes = mergeSame(notes).filter((nt) => nt.dur >= minNote);
  return mergeSame(notes);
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
export async function transcribeSamples(samples, sr, { bpm = 100, grid = 0.25, minNote = 0.09, onProgress } = {}) {
  const { midi, hopSec, offsetSec } = await trackPitch(samples, sr, { onProgress });
  const raw = framesToNotes(midi, hopSec, { offsetSec, minNote });
  return { raw, ...notesToBeats(raw, bpm, grid) };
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
