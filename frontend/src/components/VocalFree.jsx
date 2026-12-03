import { useEffect, useRef, useState } from 'react';
import { ensureAudioRunning, stopAllSounds, unlockAudioContext, setMasterVolume } from '../audio/synth.js';
import { INSTRUMENTS } from '../audio/instruments.js';
import { midiToFreq } from '../audio/intervals.js';
import { midiName, isBlackKey } from '../audio/pitch.js';
import { MicTracker } from '../audio/mic.js';
import { volToGain } from '../vocal/settings.js';
import { SoundControls, MicSettings } from './VocalSettings.jsx';

const LO = 36;      // C2
const HI = 84;      // C6
const KEY_Y = 46;   // линия клавиатуры
const KH = 30;      // высота клавиш
const PXS = 70;     // пикселей на секунду истории
const HISTORY = 14; // секунд истории на экране

// «Стабильная» нота для замера диапазона: удерживается ≥ 0.3 с с отклонением < 45 центов
const STABLE_SEC = 0.3;

function rangeText(r) {
  if (r.lo == null) return 'пока не измерен — спой несколько нот';
  const span = r.hi - r.lo;
  return `${midiName(r.lo)} – ${midiName(r.hi)} · ${Math.floor(span / 12)} окт. ${span % 12} полут.`;
}

export default function VocalFree({ cfg, onCfg, onBack }) {
  const [on, setOn] = useState(false);
  const [error, setError] = useState('');
  const [ui, setUi] = useState({ now: '—', lo: null, hi: null });

  const canvasRef = useRef(null);
  const rafRef = useRef(0);
  const micRef = useRef(null);
  if (!micRef.current) micRef.current = new MicTracker();
  const rangeRef = useRef({ lo: null, hi: null });
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;

  useEffect(() => { setMasterVolume(volToGain(cfg.volume)); }, [cfg.volume]);

  useEffect(() => () => {
    cancelAnimationFrame(rafRef.current);
    stopAllSounds();
    micRef.current.closeStream();
  }, []);

  // ---------- рисование ----------
  const draw = (T, frames, live, calibrating) => {
    const cv = canvasRef.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);

    const n = HI - LO + 1, kw = W / n;
    const xOf = (m) => (m - LO + 0.5) * kw;

    for (let m = LO; m <= HI; m++) {
      const c = ((m % 12) + 12) % 12 === 0;
      g.fillStyle = c ? '#141414' : isBlackKey(m) ? '#0d0d0d' : '#060606';
      g.fillRect((m - LO) * kw, 0, kw, H);
    }

    // клавиатура
    for (let m = LO; m <= HI; m++) {
      g.fillStyle = isBlackKey(m) ? '#3a3a3a' : '#e8e8e8';
      g.fillRect((m - LO) * kw, KEY_Y - KH / 2, kw - 1, KH);
      if (((m % 12) + 12) % 12 === 0) {
        g.fillStyle = '#000'; g.font = '10px sans-serif'; g.textAlign = 'center';
        g.fillText(midiName(m), xOf(m), KEY_Y + KH / 2 - 4);
      }
    }

    // достигнутый диапазон: зелёная полоса под клавиатурой
    const r = rangeRef.current;
    if (r.lo != null) {
      g.fillStyle = '#22c55e';
      g.fillRect((r.lo - LO) * kw, KEY_Y + KH / 2 + 3, (r.hi - r.lo + 1) * kw - 1, 4);
    }

    if (live && live.midi != null && live.midi >= LO - 0.5 && live.midi <= HI + 0.5) {
      const m = Math.round(live.midi);
      g.fillStyle = 'rgba(255,77,109,0.55)';
      g.fillRect((m - LO) * kw, KEY_Y - KH / 2, kw - 1, KH);
    }

    // след голоса: новое у клавиатуры, старое уходит вниз
    g.strokeStyle = '#ff4d6d'; g.lineWidth = 2; g.beginPath();
    let pen = false, lastX = 0;
    for (let i = frames.length - 1; i >= 0; i--) {
      const f = frames[i];
      const y = KEY_Y + KH / 2 + 10 + (T - f.t) * PXS;
      if (y > H) break;
      if (f.midi == null || f.midi < LO - 0.5 || f.midi > HI + 0.5) { pen = false; continue; }
      const x = xOf(f.midi);
      if (pen && Math.abs(x - lastX) > kw * 3) pen = false;
      if (!pen) { g.moveTo(x, y); pen = true; } else g.lineTo(x, y);
      lastX = x;
    }
    g.stroke();

    if (live) {
      g.textAlign = 'left'; g.fillStyle = '#fff';
      if (calibrating) {
        g.font = '14px sans-serif'; g.fillStyle = '#888';
        g.fillText('Тишина… калибровка микрофона', 10, H - 14);
      } else if (live.midi != null) {
        const cents = Math.round((live.midi - Math.round(live.midi)) * 100);
        g.font = 'bold 34px sans-serif';
        g.fillText(midiName(live.midi), 14, H - 40);
        g.font = '15px sans-serif'; g.fillStyle = '#aaa';
        g.fillText(`${cents > 0 ? '+' : ''}${cents}¢ · ${Math.round(440 * Math.pow(2, (live.midi - 69) / 12))} Гц`, 14, H - 16);
      }
      // уровень микрофона
      const lv = (x) => Math.max(0, Math.min(1, (20 * Math.log10(Math.max(x, 1e-6)) + 70) / 60));
      const bw = 90, bx = W - bw - 10, by = H - 22;
      g.strokeStyle = '#444'; g.lineWidth = 1; g.strokeRect(bx, by, bw, 6);
      g.fillStyle = live.rms >= live.gate ? '#22c55e' : '#777';
      g.fillRect(bx, by, bw * lv(live.rms), 6);
      g.fillStyle = '#fff'; g.fillRect(bx + bw * lv(live.gate) - 1, by - 3, 2, 12);
    }
  };

  useEffect(() => { if (!on) draw(0, [], null, false); /* eslint-disable-next-line */ }, [on]);

  // ---------- микрофон ----------
  const stopMic = () => {
    cancelAnimationFrame(rafRef.current);
    micRef.current.closeStream();
    setOn(false);
  };

  const startMic = async () => {
    unlockAudioContext();
    setError('');
    const mic = micRef.current;
    let ctx;
    try {
      ctx = await mic.open({ agc: cfgRef.current.agc, sens: cfgRef.current.sens });
    } catch (e) {
      setError('Нет доступа к микрофону. Разреши его в настройках браузера (значок замка у адреса) и нажми «Включить микрофон» снова.');
      return;
    }
    setOn(true);
    const t0 = ctx.currentTime;
    const frames = [];
    const st = { m: null, since: 0 };
    let calibrated = false, lastUi = -1;
    mic.beginCalibration();

    const loop = () => {
      const T = ctx.currentTime - t0;
      mic.sens = cfgRef.current.sens; // чувствительность меняется на лету
      const calibrating = T < 0.7;
      const live = mic.read(calibrating);
      if (!calibrating && !calibrated) { mic.endCalibration(); calibrated = true; }
      frames.push({ t: T, midi: live.midi });
      while (frames.length && frames[0].t < T - HISTORY) frames.shift();

      // замер диапазона по устойчиво удерживаемым нотам
      let changed = false;
      if (!calibrating && live.midi != null) {
        const rm = Math.round(live.midi);
        const cents = (live.midi - rm) * 100;
        if (Math.abs(cents) < 45 && rm >= LO && rm <= HI) {
          if (st.m !== rm) { st.m = rm; st.since = T; }
          else if (T - st.since >= STABLE_SEC) {
            const r = rangeRef.current;
            if (r.lo == null || rm < r.lo) { r.lo = rm; changed = true; }
            if (r.hi == null || rm > r.hi) { r.hi = rm; changed = true; }
          }
        } else st.m = null;
      } else st.m = null;

      draw(T, frames, live, calibrating);
      if (changed || T - lastUi > 0.2) {
        lastUi = T;
        const r = rangeRef.current;
        setUi({
          now: live.midi == null ? '—' : `${midiName(live.midi)} ${Math.round((live.midi - Math.round(live.midi)) * 100) > 0 ? '+' : ''}${Math.round((live.midi - Math.round(live.midi)) * 100)}¢`,
          lo: r.lo, hi: r.hi,
        });
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
  };

  const resetRange = () => {
    rangeRef.current = { lo: null, hi: null };
    setUi((u) => ({ ...u, lo: null, hi: null }));
  };

  // клик по клавише — сыграть ноту (чтобы сравнить голос с эталоном)
  const onCanvasClick = async (e) => {
    const rect = canvasRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    if (Math.abs(y - KEY_Y) > KH / 2 + 4) return;
    const m = LO + Math.floor(x / (rect.width / (HI - LO + 1)));
    if (m < LO || m > HI) return;
    unlockAudioContext();
    const ctx = await ensureAudioRunning();
    setMasterVolume(volToGain(cfgRef.current.volume));
    (INSTRUMENTS[cfgRef.current.instrument] || INSTRUMENTS.piano).play(midiToFreq(m), ctx.currentTime + 0.03, 1.4);
  };

  return (
    <div className="screen">
      <button className="back-btn" onClick={() => { stopMic(); onBack(); }}>‹ К уровням</button>
      <h2>Свободный режим</h2>
      <p className="muted" style={{ marginBottom: 12 }}>
        Включи микрофон и пой что угодно: видно, какую ноту ты берёшь и насколько она высока или низка. Приложение само отмечает самую низкую и самую высокую ноту, которую ты уверенно держал, — это твой диапазон.
      </p>

      <div className="row" style={{ marginBottom: 10 }}>
        {!on ? (
          <button className="big-btn primary" style={{ marginTop: 0 }} onClick={startMic}>🎤 Включить микрофон</button>
        ) : (
          <button className="big-btn" style={{ marginTop: 0 }} onClick={stopMic}>Стоп</button>
        )}
        <button className="big-btn" style={{ marginTop: 0, flex: '0 0 190px' }} onClick={resetRange}>Сбросить диапазон</button>
      </div>

      <div className="vocal-split">
      <div className="vocal-main">
      {error && <p className="vocal-error">{error}</p>}

      <p style={{ marginBottom: 8 }}>
        Сейчас: <b>{on ? ui.now : '—'}</b> · Диапазон: <b>{rangeText({ lo: ui.lo, hi: ui.hi })}</b>
      </p>

      <canvas ref={canvasRef} className="vocal-canvas" style={{ cursor: 'pointer' }} onClick={onCanvasClick} />
      <p className="muted" style={{ marginTop: 6 }}>
        Клавиатура C2–C6. Красная линия — твой голос (новое у клавиатуры, старое уходит вниз), зелёная полоса под клавишами — достигнутый диапазон. Клик по клавише играет эту ноту — так можно сверить голос с эталоном (лучше в наушниках).
      </p>

      </div>
      <aside className="vocal-side">
      <details className="vocal-details" open>
        <summary>Звук и микрофон</summary>
        <div className="section-title">Звук эталонных нот</div>
        <SoundControls cfg={cfg} onCfg={onCfg} showTempo={false} />
        <MicSettings cfg={cfg} onCfg={onCfg} />
      </details>
      </aside>
      </div>
    </div>
  );
}
