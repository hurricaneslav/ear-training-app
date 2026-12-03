import { useEffect, useMemo, useRef, useState } from 'react';
import { ensureAudioRunning, stopAllSounds, unlockAudioContext } from '../audio/synth.js';
import { INSTRUMENTS } from '../audio/instruments.js';
import { midiToFreq } from '../audio/intervals.js';
import { detectPitch, freqToMidi, midiName, isBlackKey } from '../audio/pitch.js';
import { buildMelody } from '../vocal/levels.js';
import { scoreNote, summarize } from '../vocal/scoring.js';
import { api } from '../api.js';

const MEL0 = 2.4;        // сек: сначала играет тоника, потом начинается мелодия
const PX = 120;          // пикселей на секунду на экране
const COLORS = { hit: '#22c55e', close: '#eab308', miss: '#ef4444', none: '#555555' };

export default function VocalSession({ level, tonicMidi, singAlong, hasNext, onBack, onNext, onSaved }) {
  const [phase, setPhase] = useState('idle'); // idle | listen | test | result
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  const canvasRef = useRef(null);
  const rafRef = useRef(0);
  const streamRef = useRef(null);
  const srcRef = useRef(null);
  const runRef = useRef(null); // состояние текущего прогона (без ре-рендеров)

  const notes = useMemo(
    () => buildMelody(level, tonicMidi).map((n) => ({ ...n, start: n.start + MEL0, end: n.end + MEL0 })),
    [level, tonicMidi]
  );
  const end = notes[notes.length - 1].end + 0.6;
  const range = useMemo(() => {
    let lo = Math.min(...notes.map((n) => n.midi), tonicMidi) - 3;
    let hi = Math.max(...notes.map((n) => n.midi), tonicMidi) + 3;
    while (hi - lo < 14) { lo -= 1; hi += 1; }
    return { lo, hi };
  }, [notes, tonicMidi]);

  const stopAll = () => {
    cancelAnimationFrame(rafRef.current);
    stopAllSounds();
    if (srcRef.current) { try { srcRef.current.disconnect(); } catch (e) { /* уже отключён */ } srcRef.current = null; }
  };

  useEffect(() => () => {
    stopAll();
    if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { drawIdle(); /* eslint-disable-next-line */ }, [notes, range]);

  // ---------- рисование ----------
  const draw = (T, run, view) => {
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

    const { lo, hi } = range;
    const n = hi - lo + 1, kw = W / n;
    const nowY = view ? view.nowY : H * 0.42;
    const px = view ? view.px : PX;
    const xOf = (m) => (m - lo + 0.5) * kw;

    for (let m = lo; m <= hi; m++) {
      g.fillStyle = isBlackKey(m) ? '#0d0d0d' : '#060606';
      g.fillRect((m - lo) * kw, 0, kw, H);
    }

    // целевые ноты: будущие сверху, спетые уходят вниз и красятся по результату
    notes.forEach((nt, i) => {
      const yb = nowY - (nt.start - T) * px, yt = nowY - (nt.end - T) * px;
      if (yb < -10 || yt > H + 10) return;
      const res = run && run.scored[i];
      g.fillStyle = res ? COLORS[res.status] : '#2f7bff';
      g.fillRect(xOf(nt.midi) - kw * 0.4, yt, kw * 0.8, Math.max(2, yb - yt));
    });

    // клавиатура на линии «сейчас»
    const KH = 30;
    for (let m = lo; m <= hi; m++) {
      g.fillStyle = isBlackKey(m) ? '#3a3a3a' : '#e8e8e8';
      g.fillRect((m - lo) * kw, nowY - KH / 2, kw - 1, KH);
      if (((m % 12) + 12) % 12 === 0) {
        g.fillStyle = '#000'; g.font = '10px sans-serif'; g.textAlign = 'center';
        g.fillText(midiName(m), xOf(m), nowY + KH / 2 - 4);
      }
    }
    // подсветка клавиши, которую поёт пользователь
    if (run && run.live != null) {
      const m = Math.round(foldInto(run.live, lo, hi));
      g.fillStyle = 'rgba(255,77,109,0.55)';
      g.fillRect((m - lo) * kw, nowY - KH / 2, kw - 1, KH);
    }

    // след голоса — ниже линии «сейчас»
    if (run) {
      g.strokeStyle = '#ff4d6d'; g.lineWidth = 2; g.beginPath();
      let pen = false, lastX = 0;
      for (let i = run.frames.length - 1; i >= 0; i--) {
        const f = run.frames[i];
        const y = nowY - (f.t - T) * px;
        if (y > H) break;
        if (f.midi == null) { pen = false; continue; }
        const x = xOf(foldInto(f.midi, lo, hi));
        if (pen && Math.abs(x - lastX) > kw * 3) pen = false;
        if (!pen) { g.moveTo(x, y); pen = true; } else g.lineTo(x, y);
        lastX = x;
      }
      g.stroke();
      if (run.live != null) {
        g.fillStyle = '#fff'; g.font = '13px sans-serif'; g.textAlign = 'left';
        const cents = Math.round((run.live - Math.round(run.live)) * 100);
        g.fillText(`${midiName(run.live)} ${cents > 0 ? '+' : ''}${cents}¢`, 10, 20);
      }
    }
    if (T < MEL0 - 0.2) {
      g.fillStyle = '#888'; g.font = '14px sans-serif'; g.textAlign = 'center';
      g.fillText(`Тоника: ${midiName(tonicMidi)}`, W / 2, 24);
    }
  };
  const drawIdle = () => draw(MEL0 - 0.0, null);

  // ---------- запуск ----------
  const start = async (mode) => {
    unlockAudioContext(); // синхронно в обработчике клика (нужно iOS/Safari)
    setError(''); setResult(null);
    stopAll();

    if (mode === 'test') {
      try {
        if (!streamRef.current) {
          streamRef.current = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
          });
        }
      } catch (e) {
        setError('Нет доступа к микрофону. Разреши его в настройках браузера (значок замка у адреса) и нажми «Тест» снова.');
        return;
      }
    }
    const ctx = await ensureAudioRunning();

    let analyser = null;
    if (mode === 'test') {
      srcRef.current = ctx.createMediaStreamSource(streamRef.current);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      srcRef.current.connect(analyser); // в динамики НЕ подключаем
    }

    const t0 = ctx.currentTime + 0.15;
    const play = INSTRUMENTS.piano.play;
    play(midiToFreq(tonicMidi), t0 + 0.2, 1.5);
    if (mode === 'listen' || singAlong) {
      notes.forEach((n) => play(midiToFreq(n.midi), t0 + n.start, n.dur * 0.92));
    }

    const run = { frames: [], scored: [], live: null };
    runRef.current = run;
    const buf = new Float32Array(2048);
    setPhase(mode);

    const loop = () => {
      const T = ctx.currentTime - t0;
      if (analyser) {
        analyser.getFloatTimeDomainData(buf);
        const r = detectPitch(buf, ctx.sampleRate);
        const m = r ? freqToMidi(r.freq) : null;
        run.live = m;
        if (T >= 0) run.frames.push({ t: T, midi: m });
        // ноты, которые уже закончились, оцениваем сразу — цвет появляется по ходу пения
        notes.forEach((nt, i) => {
          if (!run.scored[i] && T > nt.end) run.scored[i] = scoreNote(run.frames, nt, level.tol);
        });
      }
      draw(T, run);
      if (T >= end) { finish(mode, run); return; }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
  };

  const finish = (mode, run) => {
    stopAll();
    if (mode !== 'test') { setPhase('idle'); return; }
    const results = notes.map((nt, i) => run.scored[i] || scoreNote(run.frames, nt, level.tol));
    const summary = { notes: results, ...summarize(results, level) };
    run.scored = results;
    const cv = canvasRef.current;
    if (cv) draw(end, run, { nowY: 36, px: Math.max(20, (cv.clientHeight - 70) / end) });
    setResult(summary);
    setPhase('result');
    api.postVocalAttempt({
      level_id: level.id,
      score: summary.points,
      stars: summary.stars,
      hit_rate: summary.hitRate,
      avg_abs_cents: summary.avgAbsErr,
      notes: notes.map((nt, i) => ({ semi: nt.semi, err: results[i].err == null ? null : Math.round(results[i].err) })),
    }).then(() => onSaved && onSaved()).catch(() => {});
  };

  const stopNow = () => { stopAll(); setPhase('idle'); drawIdle(); };
  const busy = phase === 'listen' || phase === 'test';

  return (
    <div className="screen">
      <button className="back-btn" onClick={() => { stopAll(); onBack(); }}>‹ К уровням</button>
      <h2>{level.id}. {level.name}</h2>
      <p className="muted" style={{ marginBottom: 12 }}>
        {level.desc} · тоника {midiName(tonicMidi)} · допуск ±{level.tol}¢ · {singAlong ? 'подпеваешь вместе с мелодией' : 'поёшь по памяти (играет только тоника)'}
      </p>

      <div className="row" style={{ marginBottom: 12 }}>
        <button className="big-btn" style={{ marginTop: 0 }} disabled={busy} onClick={() => start('listen')}>🔊 Прослушать</button>
        <button className="big-btn primary" style={{ marginTop: 0 }} disabled={busy} onClick={() => start('test')}>🎤 Тест</button>
        {busy && <button className="big-btn" style={{ marginTop: 0, flex: '0 0 90px' }} onClick={stopNow}>Стоп</button>}
      </div>

      {error && <p className="vocal-error">{error}</p>}
      <canvas ref={canvasRef} className="vocal-canvas" />
      <p className="muted" style={{ marginTop: 6 }}>
        Синие блоки — что петь (опускаются на клавиатуру). Красная линия — твой голос. После ноты блок краснеет, желтеет или зеленеет. Октава не важна — пой в удобном регистре. Лучше в наушниках.
      </p>

      {result && (
        <div className="card" style={{ marginTop: 14 }}>
          <div style={{ fontSize: 22, marginBottom: 6 }}>
            {'★'.repeat(result.stars)}{'☆'.repeat(3 - result.stars)}{' '}
            {result.passed ? 'Уровень пройден' : 'Не пройдено — нужно ≥ 60% попаданий'}
          </div>
          <p>+{result.points} очков · попаданий {result.hits}/{notes.length} · средняя ошибка {result.avgAbsErr == null ? '—' : Math.round(result.avgAbsErr) + '¢'} · серия {result.maxStreak}</p>
          <div className="vocal-notes">
            {result.notes.map((r, i) => (
              <span key={i} className="vocal-chip" style={{ borderColor: COLORS[r.status], color: COLORS[r.status] }}>
                {midiName(notes[i].midi)} {r.err == null ? '—' : (r.err > 0 ? '+' : '') + Math.round(r.err)}
              </span>
            ))}
          </div>
          <p className="muted" style={{ marginTop: 6 }}>+ значит выше ноты, − ниже (в центах: 100¢ = полутон).</p>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="big-btn" style={{ marginTop: 0 }} onClick={() => start('test')}>Ещё раз</button>
            {result.passed && hasNext && (
              <button className="big-btn primary" style={{ marginTop: 0 }} onClick={onNext}>Следующий ›</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// сворачивает высоту по октавам в видимый диапазон клавиатуры
function foldInto(midi, lo, hi) {
  let m = midi;
  while (m < lo - 0.5) m += 12;
  while (m > hi + 0.5) m -= 12;
  return m;
}
