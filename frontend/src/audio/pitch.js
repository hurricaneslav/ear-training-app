// Определение высоты голоса алгоритмом YIN (de Cheveigné & Kawahara, 2002).
// buf — Float32Array из AnalyserNode.getFloatTimeDomainData (fftSize 2048).
// Возвращает { freq, clarity, rms } или null, если звук тихий / не тональный.
export function detectPitch(buf, sampleRate, opts = {}) {
  const { minHz = 70, maxHz = 1100, threshold = 0.15, rmsGate = 0.008 } = opts;
  const half = buf.length >> 1;

  let rms = 0;
  for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
  rms = Math.sqrt(rms / buf.length);
  if (rms < rmsGate) return null;

  const tauMax = Math.min(half - 1, Math.floor(sampleRate / minHz));
  const tauMin = Math.max(2, Math.floor(sampleRate / maxHz));

  // разностная функция
  const d = new Float32Array(tauMax + 1);
  for (let tau = 1; tau <= tauMax; tau++) {
    let sum = 0;
    for (let j = 0; j < half; j++) {
      const diff = buf[j] - buf[j + tau];
      sum += diff * diff;
    }
    d[tau] = sum;
  }

  // кумулятивная нормированная разность
  const cm = new Float32Array(tauMax + 1);
  cm[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    running += d[tau];
    cm[tau] = running === 0 ? 1 : (d[tau] * tau) / running;
  }

  // первый минимум ниже порога (так избегаем ошибок на октаву вниз)
  let tau = -1;
  for (let t = tauMin; t <= tauMax; t++) {
    if (cm[t] < threshold) {
      while (t + 1 <= tauMax && cm[t + 1] < cm[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau === -1) return null;

  // параболическая интерполяция — точность до долей сэмпла
  let better = tau;
  if (tau > 1 && tau < tauMax) {
    const s0 = cm[tau - 1], s1 = cm[tau], s2 = cm[tau + 1];
    const denom = s0 + s2 - 2 * s1;
    if (denom !== 0) better = tau + (s0 - s2) / (2 * denom);
  }
  return { freq: sampleRate / better, clarity: 1 - cm[tau], rms };
}

export function freqToMidi(freq) {
  return 69 + 12 * Math.log2(freq / 440);
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function midiName(midi) {
  const m = Math.round(midi);
  return NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
}
export function isBlackKey(midi) {
  return [1, 3, 6, 8, 10].includes(((Math.round(midi) % 12) + 12) % 12);
}
