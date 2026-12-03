import { useEffect, useRef, useState } from 'react';
import { ensureAudioRunning, stopAllSounds, unlockAudioContext, setMasterVolume } from '../audio/synth.js';
import { INSTRUMENTS } from '../audio/instruments.js';
import { midiToFreq } from '../audio/intervals.js';
import { midiName, isBlackKey } from '../audio/pitch.js';
import { MicTracker } from '../audio/mic.js';
import { buildMelody } from '../vocal/levels.js';
import { scoreNote, summarize } from '../vocal/scoring.js';
import { nextTonic, volToGain } from '../vocal/settings.js';
import VocalSettings, { SoundControls, SensControl, TONIC_MIN, TONIC_MAX } from './VocalSettings.jsx';
import { api } from '../api.js';

const MEL0 = 2.4;       // сек: сначала играет тоника, потом начинается мелодия
const PX = 120;         // пикселей на секунду на экране
const PAUSE_MS = 2200;  // пауза между раундами в непрерывном режиме
const COLORS = { hit: '#22c55e', close: '#eab308', miss: '#ef4444', none: '#555555' };

// Раунд = мелодия уровня в конкретной тональности. Строится заново на каждый раунд,
// поэтому тонику можно менять прямо в процессе.
function makeRound(level, tonic, octave, tempo = 100) {
  const notes = buildMelody(level, tonic, tempo).map((n) => ({ ...n, start: n.start + MEL0, end: n.end + MEL0 }));
  const pad = octave === 'exact' ? 12 : 3; // при строгой октаве показываем октаву запаса вверх и вниз
  let lo = Math.min(...notes.map((n) => n.midi), tonic) - pad;
  let hi = Math.max(...notes.map((n) => n.midi), tonic) + pad;
  while (hi - lo < 14) { lo -= 1; hi += 1; }
  return { tonic, notes, lo, hi, octave, tol: level.tol, end: notes[notes.length - 1].end + 0.6 };
}

export default function VocalSession({ level, cfg, onCfg, hasNext, onBack, onNext, onSaved }) {
  const [phase, setPhase] = useState('idle'); // idle | listen | test | wait | result
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [result, setResult] = useState(null);
  const [rounds, setRounds] = useState([]);

  const canvasRef = useRef(null);
  const rafRef = useRef(0);
  const timerRef = useRef(0);
  const micRef = useRef(null);
  if (!micRef.current) micRef.current = new MicTracker();
  const roundRef = useRef(null);
  const activeRef = useRef(false); // идёт серия раундов (непрерывный режим)
  const dirRef = useRef(1);
  const roundNoRef = useRef(1);
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const liveTimerRef = useRef(0);

  const stopLoop = () => {
    cancelAnimationFrame(rafRef.current);
    stopAllSounds();
    micRef.current.detach();
  };

  // Громкость — сразу, на лету, даже у звучащей ноты
  useEffect(() => { setMasterVolume(volToGain(cfg.volume)); }, [cfg.volume]);

  // Тональность, темп, звук, октава, режим и микрофон меняются прямо во время упражнения:
  // текущий раунд тихо перезапускается с новыми параметрами (с задержкой, чтобы ползунок не дёргал).
  // Между раундами (пауза) и в простое ничего не перезапускаем — следующий раунд просто возьмёт новые значения.
  useEffect(() => {
    const ph = phaseRef.current;
    if (ph !== 'test' && ph !== 'listen') return undefined;
    clearTimeout(liveTimerRef.current);
    liveTimerRef.current = setTimeout(() => {
      const now = phaseRef.current;
      if (now === 'test' || now === 'listen') startRound(now, cfgRef.current.tonic);
    }, 450);
    return undefined;
    // eslint-disable-next-line
  }, [cfg.tonic, cfg.tempo, cfg.instrument, cfg.octave, cfg.singAlong, cfg.agc]);

  useEffect(() => () => {
    clearTimeout(liveTimerRef.current);
    activeRef.current = false;
    clearTimeout(timerRef.current);
    cancelAnimationFrame(rafRef.current);
    stopAllSounds();
    micRef.current.closeStream();
  }, []);

  // ---------- рисование ----------
  const draw = (T, run, view) => {
    const cv = canvasRef.current;
    const round = roundRef.current;
    if (!cv || !round) return;
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);

    const { lo, hi, notes } = round;
    const n = hi - lo + 1, kw = W / n;
    const nowY = view ? view.nowY : H * 0.42;
    const px = view ? view.px : PX;
    const xOf = (m) => (m - lo + 0.5) * kw;
    const place = (m) => (round.octave === 'exact' ? Math.max(lo, Math.min(hi, m)) : foldInto(m, lo, hi));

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
    if (run && run.live != null) {
      const m = Math.round(place(run.live));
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
        const x = xOf(place(f.midi));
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
      drawLevel(g, W, run);
    }
    if (T < MEL0 - 0.2 && !view) {
      g.fillStyle = '#888'; g.font = '14px sans-serif'; g.textAlign = 'center';
      g.fillText(T < 0.7 && run ? 'Тишина… калибровка микрофона' : `Тоника: ${midiName(round.tonic)}`, W / 2, 24);
    }
  };

  const showIdle = () => {
    roundRef.current = makeRound(level, cfgRef.current.tonic, cfgRef.current.octave, cfgRef.current.tempo);
    draw(MEL0, null);
  };
  useEffect(() => { if (phase === 'idle') showIdle(); /* eslint-disable-next-line */ }, [cfg.tonic, cfg.octave, cfg.tempo, phase]);

  // ---------- раунд ----------
  const startRound = async (mode, tonic) => {
    unlockAudioContext(); // синхронно в жесте (нужно iOS/Safari); повторный вызов безвреден
    setError('');
    const c = cfgRef.current;
    const round = makeRound(level, tonic, c.octave, c.tempo);
    roundRef.current = round;
    setMasterVolume(volToGain(c.volume));
    cancelAnimationFrame(rafRef.current);
    stopAllSounds();

    const mic = micRef.current;
    let ctx;
    try {
      ctx = mode === 'test' ? await mic.open({ agc: c.agc, sens: c.sens }) : await ensureAudioRunning();
    } catch (e) {
      activeRef.current = false;
      setPhase('idle');
      setError('Нет доступа к микрофону. Разреши его в настройках браузера (значок замка у адреса) и нажми «Тест» снова.');
      return;
    }

    const t0 = ctx.currentTime + 0.15;
    const play = (INSTRUMENTS[c.instrument] || INSTRUMENTS.piano).play;
    play(midiToFreq(tonic), t0 + 0.2, 1.5);
    if (mode === 'listen' || c.singAlong) {
      round.notes.forEach((n) => play(midiToFreq(n.midi), t0 + n.start, n.dur * 0.92));
    }

    const run = { frames: [], scored: [], live: null, rms: null, gate: 0 };
    let calibrated = false;
    if (mode === 'test') mic.beginCalibration();
    setPhase(mode);

    const loop = () => {
      const T = ctx.currentTime - t0;
      if (mode === 'test') {
        mic.sens = cfgRef.current.sens; // чувствительность меняется на лету
        const calibrating = T < 0.6;
        const r = mic.read(calibrating);
        if (!calibrating && !calibrated) { mic.endCalibration(); calibrated = true; }
        run.live = r.midi; run.rms = r.rms; run.gate = r.gate;
        if (T >= 0) run.frames.push({ t: T, midi: r.midi });
        // ноты, которые уже закончились, оцениваем сразу — цвет появляется по ходу пения
        round.notes.forEach((nt, i) => {
          if (!run.scored[i] && T > nt.end) run.scored[i] = scoreNote(run.frames, nt, round.tol, round.octave);
        });
      }
      draw(T, run);
      if (T >= round.end) { finishRound(mode, round, run); return; }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
  };

  const finishRound = (mode, round, run) => {
    stopLoop();
    if (mode !== 'test') { setPhase('idle'); return; }
    const results = round.notes.map((nt, i) => run.scored[i] || scoreNote(run.frames, nt, round.tol, round.octave));
    const summary = { notes: results, ...summarize(results, level) };
    run.scored = results;
    const cv = canvasRef.current;
    if (cv) draw(round.end, run, { nowY: 36, px: Math.max(20, (cv.clientHeight - 70) / round.end) });
    setResult({ ...summary, tonic: round.tonic, names: round.notes.map((n) => midiName(n.midi)) });
    setRounds((rs) => [...rs.slice(-7), { n: roundNoRef.current, tonic: round.tonic, stars: summary.stars, points: summary.points, avg: summary.avgAbsErr }]);

    api.postVocalAttempt({
      level_id: level.id,
      score: summary.points,
      stars: summary.stars,
      hit_rate: summary.hitRate,
      avg_abs_cents: summary.avgAbsErr,
      notes: round.notes.map((nt, i) => ({ semi: nt.semi, err: results[i].err == null ? null : Math.round(results[i].err) })),
    }).then(() => onSaved && onSaved()).catch(() => {});

    if (activeRef.current && cfgRef.current.continuous) {
      const nx = nextTonic(round.tonic, cfgRef.current, dirRef.current);
      if (!nx) {
        activeRef.current = false;
        setInfo('Достигнут край диапазона тоник — серия завершена.');
        setPhase('result');
        return;
      }
      dirRef.current = nx.dir;
      onCfg({ tonic: nx.tonic });
      setPhase('wait');
      timerRef.current = setTimeout(() => {
        if (!activeRef.current) return;
        roundNoRef.current += 1;
        // читаем тонику в момент старта: если ты сменил её за время паузы — возьмётся новая
        startRound('test', cfgRef.current.tonic);
      }, PAUSE_MS);
    } else {
      activeRef.current = false;
      setPhase('result');
    }
  };

  // ---------- кнопки ----------
  const onTest = () => {
    unlockAudioContext();
    clearTimeout(timerRef.current);
    activeRef.current = true;
    dirRef.current = 1;
    roundNoRef.current = 1;
    setRounds([]); setResult(null); setInfo('');
    startRound('test', cfgRef.current.tonic);
  };
  const onListen = () => {
    unlockAudioContext();
    clearTimeout(timerRef.current);
    activeRef.current = false;
    setResult(null); setInfo('');
    startRound('listen', cfgRef.current.tonic);
  };
  const onRestart = () => {
    unlockAudioContext();
    clearTimeout(timerRef.current);
    startRound('test', cfgRef.current.tonic);
  };
  const stopNow = () => {
    activeRef.current = false;
    clearTimeout(timerRef.current);
    stopLoop();
    setPhase('idle');
  };

  const busy = phase === 'listen' || phase === 'test' || phase === 'wait';
  const shift = (d) => onCfg({ tonic: Math.max(TONIC_MIN, Math.min(TONIC_MAX, cfg.tonic + d)) });
  const seriesPoints = rounds.reduce((a, r) => a + r.points, 0);

  return (
    <div className="screen">
      <button className="back-btn" onClick={() => { stopNow(); onBack(); }}>‹ К уровням</button>
      <h2>{level.id}. {level.name}</h2>
      <p className="muted" style={{ marginBottom: 12 }}>
        {level.desc} · допуск ±{level.tol}¢ · {cfg.octave === 'exact' ? 'октава важна' : 'октава любая'} · {cfg.singAlong ? 'подпеваешь' : 'по памяти'}
      </p>

      <div className="row" style={{ marginBottom: 10 }}>
        <button className="big-btn" style={{ marginTop: 0 }} disabled={busy} onClick={onListen}>🔊 Прослушать</button>
        <button className="big-btn primary" style={{ marginTop: 0 }} disabled={busy} onClick={onTest}>
          🎤 {cfg.continuous ? 'Старт серии' : 'Тест'}
        </button>
        {busy && phase !== 'listen' && (
          <button className="big-btn" style={{ marginTop: 0, flex: '0 0 110px' }} onClick={onRestart}>↻ Заново</button>
        )}
        {busy && <button className="big-btn" style={{ marginTop: 0, flex: '0 0 80px' }} onClick={stopNow}>Стоп</button>}
      </div>

      <div className="row vocal-quick">
        <button className="pill" style={{ textAlign: 'center' }} onClick={() => shift(-1)}>−</button>
        <div className="vocal-key">Тоника {midiName(cfg.tonic)}</div>
        <button className="pill" style={{ textAlign: 'center' }} onClick={() => shift(1)}>+</button>
        <button className={`pill ${cfg.continuous ? 'on' : ''}`} style={{ textAlign: 'center' }} onClick={() => onCfg({ continuous: !cfg.continuous })}>
          ∞ Непрерывно
        </button>
      </div>

      <div className="vocal-split">
      <div className="vocal-main">
      {error && <p className="vocal-error">{error}</p>}
      {info && <p className="vocal-info">{info}</p>}
      {phase === 'wait' && <p className="vocal-info">Следующий раунд сейчас начнётся — тоника {midiName(cfg.tonic)}…</p>}

      <canvas ref={canvasRef} className="vocal-canvas" />
      <p className="muted" style={{ marginTop: 6 }}>
        Синие блоки — что петь. Красная линия — твой голос. После ноты блок краснеет, желтеет или зеленеет. Полоска справа вверху — уровень микрофона (белая метка — порог). Лучше в наушниках.
      </p>


      {rounds.length > 0 && (
        <div className="card" style={{ marginTop: 12 }}>
          <div className="section-title" style={{ marginTop: 0 }}>Серия · {seriesPoints} очков</div>
          {rounds.map((r) => (
            <div key={r.n} className="vocal-hist">
              <span>Раунд {r.n} · {midiName(r.tonic)}</span>
              <span>{'★'.repeat(r.stars)}{'☆'.repeat(3 - r.stars)}</span>
              <span>{r.avg == null ? '—' : Math.round(r.avg) + '¢'} · +{r.points}</span>
            </div>
          ))}
        </div>
      )}

      {result && (
        <div className="card" style={{ marginTop: 14 }}>
          <div style={{ fontSize: 22, marginBottom: 6 }}>
            {'★'.repeat(result.stars)}{'☆'.repeat(3 - result.stars)}{' '}
            {result.passed ? 'Раунд пройден' : 'Не пройдено — нужно ≥ 60% попаданий'}
          </div>
          <p>+{result.points} очков · попаданий {result.hits}/{result.names.length} · средняя ошибка {result.avgAbsErr == null ? '—' : Math.round(result.avgAbsErr) + '¢'} · серия {result.maxStreak}</p>
          <div className="vocal-notes">
            {result.notes.map((r, i) => (
              <span key={i} className="vocal-chip" style={{ borderColor: COLORS[r.status], color: COLORS[r.status] }}>
                {result.names[i]} {r.err == null ? '—' : (r.err > 0 ? '+' : '') + Math.round(r.err)}
              </span>
            ))}
          </div>
          <p className="muted" style={{ marginTop: 6 }}>+ значит выше ноты, − ниже (в центах: 100¢ = полутон).</p>
          {phase === 'result' && (
            <div className="row" style={{ marginTop: 10 }}>
              <button className="big-btn" style={{ marginTop: 0 }} onClick={onTest}>Ещё раз</button>
              {result.passed && hasNext && (
                <button className="big-btn primary" style={{ marginTop: 0 }} onClick={onNext}>Следующий ›</button>
              )}
            </div>
          )}
        </div>
      )}
      </div>
      <aside className="vocal-side">
      <details className="vocal-details" open>
        <summary>Звук и микрофон — меняются прямо во время упражнения</summary>
        <div className="section-title">Звук опорных нот</div>
        <SoundControls cfg={cfg} onCfg={onCfg} level={level} />
        <div className="section-title">Чувствительность микрофона</div>
        <SensControl cfg={cfg} onCfg={onCfg} />
        <p className="muted" style={{ marginTop: 8 }}>
          Громкость и чувствительность меняются мгновенно. Тоника, темп, звук и октава перезапускают текущий раунд через долю секунды (в паузе между раундами — вступают со следующего).
        </p>
      </details>
      <details className="vocal-details">
        <summary>Ещё настройки: октава, режим теста, смена тональности, автоусиление</summary>
        <VocalSettings cfg={cfg} onCfg={onCfg} inSession />
      </details>
      </aside>
      </div>
    </div>
  );
}

// индикатор уровня микрофона: полоска + белая метка порога
function drawLevel(g, W, run) {
  if (run.rms == null) return;
  const lv = (r) => Math.max(0, Math.min(1, (20 * Math.log10(Math.max(r, 1e-6)) + 70) / 60));
  const bw = 90, bx = W - bw - 10, by = 12;
  g.strokeStyle = '#444'; g.lineWidth = 1; g.strokeRect(bx, by, bw, 6);
  g.fillStyle = run.rms >= run.gate ? '#22c55e' : '#777';
  g.fillRect(bx, by, bw * lv(run.rms), 6);
  g.fillStyle = '#fff';
  g.fillRect(bx + bw * lv(run.gate) - 1, by - 3, 2, 12);
}

// сворачивает высоту по октавам в видимый диапазон клавиатуры
function foldInto(midi, lo, hi) {
  let m = midi;
  while (m < lo - 0.5) m += 12;
  while (m > hi + 0.5) m -= 12;
  return m;
}
