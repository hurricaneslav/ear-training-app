import { ensureAudioRunning } from './synth.js';
import { detectPitch, freqToMidi } from './pitch.js';

// Во сколько раз порог «есть голос» выше уровня фонового шума комнаты.
// Чем меньше число, тем чувствительнее (слышит тише и дальше, но больше ложных срабатываний).
export const SENS_FACTOR = { normal: 4, high: 2.5, max: 1.6 };
const MIN_GATE = 0.0004;
const MAX_GATE = 0.03;
const DEFAULT_FLOOR = 0.0012;

// Обёртка над микрофоном: открывает поток, каждый кадр отдаёт высоту голоса и уровень сигнала.
// Порог тишины не фиксированный, а считается от шума комнаты, измеренного в начале (калибровка):
// поэтому не нужно подкручивать усиление на звуковой карте и сидеть близко к микрофону.
export class MicTracker {
  constructor() {
    this.stream = null;
    this.streamKey = null;
    this.src = null;
    this.analyser = null;
    this.ctx = null;
    this.buf = new Float32Array(2048);
    this.floor = DEFAULT_FLOOR;
    this.sens = 'high';
    this.calib = [];
  }

  get gate() {
    const f = SENS_FACTOR[this.sens] || SENS_FACTOR.high;
    return Math.min(MAX_GATE, Math.max(MIN_GATE, this.floor * f));
  }

  async open({ agc = true, sens = 'high' } = {}) {
    this.sens = sens;
    const key = agc ? 'agc' : 'raw';
    if (!this.stream || this.streamKey !== key || !this.isLive()) {
      this.closeStream();
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: agc },
      });
      this.streamKey = key;
    }
    const ctx = await ensureAudioRunning();
    this.detach();
    this.src = ctx.createMediaStreamSource(this.stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.src.connect(this.analyser); // в динамики/наушники НЕ подключаем
    this.ctx = ctx;
    return ctx;
  }

  // Поток жив, если хотя бы одна дорожка работает (на iOS она может тихо оборваться из-за звонка/уведомления/смены наушников)
  isLive() {
    const tr = this.stream ? this.stream.getAudioTracks() : [];
    return tr.length > 0 && tr.some((t) => t.readyState === 'live');
  }

  beginCalibration() { this.calib = []; }

  // Фоновый шум = нижняя треть уровней за время калибровки (устойчиво к тому, что кто-то запел раньше времени)
  endCalibration() {
    if (this.calib.length >= 10) {
      const s = [...this.calib].sort((a, b) => a - b);
      this.floor = Math.min(0.01, Math.max(0.0001, s[Math.floor(s.length * 0.3)]));
    }
    this.calib = [];
  }

  // Один кадр: { midi (дробный) | null, rms, gate }
  read(calibrating = false) {
    this.analyser.getFloatTimeDomainData(this.buf);
    let sum = 0;
    for (let i = 0; i < this.buf.length; i++) sum += this.buf[i] * this.buf[i];
    const rms = Math.sqrt(sum / this.buf.length);
    if (calibrating) this.calib.push(rms);
    const gate = this.gate;
    const r = detectPitch(this.buf, this.ctx.sampleRate, { rmsGate: gate });
    return { midi: r ? freqToMidi(r.freq) : null, rms, gate };
  }

  detach() {
    if (this.src) {
      try { this.src.disconnect(); } catch (e) { /* уже отключён */ }
      this.src = null;
    }
  }

  closeStream() {
    this.detach();
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
      this.streamKey = null;
    }
  }
}
