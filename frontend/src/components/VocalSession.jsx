import { useEffect, useMemo, useRef, useState } from 'react';
import { ensureAudioRunning, stopAllSounds, unlockAudioContext, setMasterVolume, playOnBus } from '../audio/synth.js';
import { INSTRUMENTS } from '../audio/instruments.js';
import { midiToFreq } from '../audio/intervals.js';
import { midiName, isBlackKey } from '../audio/pitch.js';
import { MicTracker } from '../audio/mic.js';
import { buildMelody, sliceMelody, degreeLabel, levelTitle } from '../vocal/levels.js';
import { scoreNote, summarize } from '../vocal/scoring.js';
import { nextTonic, volToGain } from '../vocal/settings.js';
import VocalSettings, { SoundControls, SensControl, TONIC_MIN, TONIC_MAX } from './VocalSettings.jsx';
import { api } from '../api.js';
import { markActivity } from '../streak.js';
import MicSetup from './MicSetup.jsx';

const MEL0 = 2.4;       // сек: сначала играет тоника, потом начинается мелодия
const GAP2 = 2.0;       // сек между «слушаю фразу» и «повторяю» в режиме «сначала фраза»
const PX = 120;         // пикселей на секунду на экране
const PAUSE_MS = 2200;  // пауза между раундами в непрерывном режиме
const COLORS = { hit: '#22c55e', close: '#eab308', miss: '#ef4444', none: '#555555' };
const ST = { hit: 'h', close: 'c', miss: 'm', none: 'n' };
const MODE_TEXT = { along: 'подпеваешь', listenFirst: 'фраза → повтор', memory: 'по памяти' };

// Раунд = мелодия уровня в конкретной тональности (и, при выборе, только её участок).
// Строится заново на каждый раунд, поэтому тональность, темп и участок меняются прямо в процессе.
// mode: 'listen' | 'along' | 'listenFirst' | 'memory'
function makeRound({ level, tonic, octave, tempo, section, mode }) {
  const full = buildMelody(level, tonic, tempo);
  const last = Math.max(0, full.length - 1);
  const from = section ? Math.max(0, Math.min(section.from, last)) : 0;
  const to = section ? Math.max(from, Math.min(section.to, last)) : last;
  const part = sliceMelody(full, from, to).map((n, i) => ({ ...n, idx: from + i }));
  const phraseLen = part.length ? Math.max(...part.map((n) => n.end)) : 0;
  const listenFirst = mode === 'listenFirst';
  const passStart = listenFirst ? MEL0 + phraseLen + GAP2 : MEL0; // когда начинается то, что оценивается
  const shift = (n, o) => ({ ...n, start: n.start + o, end: n.end + o });
  const notes = part.map((n) => shift(n, passStart));
  const demo = listenFirst ? part.map((n) => shift(n, MEL0)) : null; // фраза, которую сначала слушаем
  const pad = octave === 'exact' ? 12 : 3; // при строгой октаве показываем октаву запаса вверх и вниз
  const ms = part.map((n) => n.midi);
  let lo = Math.min(...ms, tonic) - pad;
  let hi = Math.max(...ms, tonic) + pad;
  while (hi - lo < 14) { lo -= 1; hi += 1; }
  const end = (notes.length ? Math.max(...notes.map((n) => n.end)) : passStart) + 0.6;
  // Аккомпанемент уровня (аккорды/бас/первый голос под упражнением тренера): level.accomp = [{ midis: [полутоны от тоники], start, beats, voice? }]
  // и бурдон level.drone (полутоны от тоники): повторяющийся бас, пока идёт оцениваемая часть.
  const beat = 60 / (level.bpm * (tempo / 100));
  const accomp = (level.accomp || []).map((a) => ({ midis: a.midis.map((x) => tonic + x), start: a.start * beat, dur: a.beats * beat * 0.95, voice: a.voice }));
  const droneMidi = level.drone != null ? tonic + level.drone : null;
  const useAccomp = mode !== 'memory' || !!level.accompAlways; // «по памяти»: подсказка-аккомпанемент пропадает (как стадии ≥ 4 в тренере)
  return {
    tonic, notes, demo, phraseLen, passStart, lo, hi, octave, mode, end, tol: level.tol,
    accomp: useAccomp ? accomp : [], droneMidi,
    partial: from > 0 || to < last, // тренировка участка — не идёт в статистику
  };
}

// practice: режим «Практика» — раунды идут как обычно, но ничего не пишется (ни очки, ни статистика, ни прогресс)
// embedded: раунд встроен в блок «Тренировки дня» (без кнопок «назад» и «следующий уровень»);
// onRoundDone(summary) вызывается после каждого завершённого тестового раунда
// trainer: блок «Тренировки дня» — раунд не пишется в статистику вокала (результат уходит в навык через onRoundDone), надписи без слова «практика»
// againLabel / hideAgain: подпись кнопки повтора и её скрытие (когда попытки блока закончились)
export default function VocalSession({ level, cfg, onCfg, practice = false, embedded = false, trainer = false, againLabel = 'Ещё раз', hideAgain = false, onRoundDone, hasNext, onBack, onNext, onSaved }) {
  const noRecord = practice || trainer; // ничего не пишем в статистику вокала
  const [phase, setPhase] = useState('idle'); // idle | listen | test | wait | result
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [result, setResult] = useState(null);
  const [rounds, setRounds] = useState([]);
  const [section, setSection] = useState(null); // { from, to } — участок для тренировки / лупа

  const canvasRef = useRef(null);
  const rafRef = useRef(0);
  const timerRef = useRef(0);
  const micRef = useRef(null);
  if (!micRef.current) micRef.current = new MicTracker();
  const roundRef = useRef(null);
  const activeRef = useRef(false);   // идёт серия раундов (непрерывный режим)
  const seriesModeRef = useRef('test'); // что крутится в серии: тест или прослушивание
  const dirRef = useRef(1);
  const roundNoRef = useRef(1);
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  const sectionRef = useRef(section);
  sectionRef.current = section;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const liveTimerRef = useRef(0);
  const sectionKey = section ? `${section.from}-${section.to}` : '';

  const stopLoop = () => {
    cancelAnimationFrame(rafRef.current);
    stopAllSounds();
    micRef.current.detach();
  };

  const roundParams = (mode, tonic) => ({
    level, tonic, octave: cfgRef.current.octave, tempo: cfgRef.current.tempo, section: sectionRef.current,
    mode: mode === 'listen' ? 'listen' : cfgRef.current.testMode,
  });

  // Громкость — сразу, на лету, даже у звучащей ноты
  useEffect(() => { setMasterVolume(volToGain(cfg.volume)); }, [cfg.volume]);

  // Тональность, темп, звук, режим, участок и микрофон меняются прямо во время упражнения:
  // текущий раунд тихо перезапускается с новыми параметрами (с задержкой, чтобы ползунок не дёргал).
  // Между раундами (пауза) и в простое ничего не перезапускаем — следующий раунд возьмёт новые значения.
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
  }, [cfg.tonic, cfg.tempo, cfg.instrument, cfg.octave, cfg.testMode, cfg.agc, sectionKey]);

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

    const { lo, hi, notes, demo } = round;
    const n = hi - lo + 1, kw = W / n;
    const nowY = view ? view.nowY : H * 0.42;
    const px = view ? view.px : PX;
    const xOf = (m) => (m - lo + 0.5) * kw;
    const place = (m) => (round.octave === 'exact' ? Math.max(lo, Math.min(hi, m)) : foldInto(m, lo, hi));
    const showDeg = cfgRef.current.showDegrees;
    const labels = []; // подписи ступеней — рисуются поверх клавиатуры

    for (let m = lo; m <= hi; m++) {
      g.fillStyle = isBlackKey(m) ? '#0d0d0d' : '#060606';
      g.fillRect((m - lo) * kw, 0, kw, H);
    }

    // блок ноты + подпись ступени у «посадочного» края
    const block = (nt, color, textColor) => {
      const yb = nowY - (nt.start - T) * px, yt = nowY - (nt.end - T) * px;
      if (yb < -10 || yt > H + 10) return;
      const w = kw * 0.8, x = xOf(nt.midi) - w / 2;
      g.fillStyle = color;
      g.fillRect(x, yt, w, Math.max(2, yb - yt));
      if (showDeg) {
        // Подпись ставим в очередь и рисуем ПОСЛЕ клавиатуры, чтобы нота, стоящая на линии «сейчас»,
        // не прятала её под полосой клавиш. Рисуем всегда: раньше подпись скрывалась при ширине блока < 14px,
        // а на телефоне и при строгой октаве (диапазон шире) блоки уже.
        labels.push({
          text: degreeLabel(nt.semi), cx: x + w / 2,
          ty: yb - yt >= 20 ? yb - 6 : (yb + yt) / 2 + 4,
          fs: Math.round(Math.max(9, Math.min(13, w * 0.5))),
        });
      }
    };
    if (demo) demo.forEach((nt) => block(nt, '#1d4590', '#c9d8f5')); // фраза «для прослушивания» — приглушённая
    notes.forEach((nt, i) => {
      const res = run && run.scored[i];
      block(nt, res ? COLORS[res.status] : '#2f7bff', res && res.status === 'close' ? '#000' : '#fff');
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

    // подписи ступеней: белый текст с тёмной обводкой читается и на узком блоке, и поверх клавиш
    g.textAlign = 'center'; g.lineJoin = 'round'; g.strokeStyle = 'rgba(0,0,0,0.85)'; g.fillStyle = '#fff';
    labels.forEach((l) => {
      g.font = `bold ${l.fs}px sans-serif`;
      g.lineWidth = l.fs < 11 ? 2 : 3;
      g.strokeText(l.text, l.cx, l.ty);
      g.fillText(l.text, l.cx, l.ty);
    });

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

    if (!view) { // подсказка сверху
      let text = null;
      if (round.mode === 'listenFirst' && T >= MEL0 - 0.2 && T < round.passStart - 0.2) {
        text = T < MEL0 + round.phraseLen + 0.2 ? 'Слушай фразу' : 'Теперь повтори сам';
      } else if (T < 0.7 && run && run.testing) text = 'Тишина… калибровка микрофона';
      else if (T < MEL0 - 0.2) text = `Тоника: ${midiName(round.tonic)}`;
      if (text) {
        g.fillStyle = '#888'; g.font = '14px sans-serif'; g.textAlign = 'center';
        g.fillText(text, W / 2, 24);
      }
    }
  };

  const showIdle = () => {
    roundRef.current = makeRound(roundParams('test', cfgRef.current.tonic));
    draw(MEL0, null);
  };
  useEffect(() => { if (phase === 'idle') showIdle(); /* eslint-disable-next-line */ }, [cfg.tonic, cfg.octave, cfg.tempo, cfg.testMode, cfg.showDegrees, sectionKey, phase, level]);

  // ---------- раунд ----------
  const startRound = async (mode, tonic) => {
    unlockAudioContext(); // синхронно в жесте (нужно iOS/Safari); повторный вызов безвреден
    setError('');
    const c = cfgRef.current;
    const round = makeRound(roundParams(mode, tonic));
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
    const bass = INSTRUMENTS.bass.play;
    const refVol = volToGain(c.refVolume == null ? 100 : c.refVolume);   // «эталон»: фраза, подсказки, аккомпанемент
    const droneVol = volToGain(c.droneVolume == null ? 0 : c.droneVolume); // бурдон: по умолчанию выключен
    play(midiToFreq(tonic), t0 + 0.2, 1.5); // тоника в начале звучит всегда
    const accompAt = (offset) => round.accomp.forEach((a) => a.midis.forEach((m) => (a.voice === 'bass' ? bass : play)(midiToFreq(m), t0 + offset + a.start, a.dur)));
    playOnBus(refVol, () => {
      if (round.mode === 'listenFirst') {
        round.demo.forEach((n) => play(midiToFreq(n.midi), t0 + n.start, n.dur * 0.92));
        accompAt(MEL0);
      } else if (round.mode === 'listen' || round.mode === 'along') {
        round.notes.forEach((n) => play(midiToFreq(n.midi), t0 + n.start, n.dur * 0.92));
      } // 'memory': кроме тоники ничего не играет
      accompAt(round.passStart); // в «по памяти» список пуст, если у уровня нет accompAlways (см. makeRound)
    });
    if (round.mode === 'listenFirst') play(midiToFreq(tonic), t0 + MEL0 + round.phraseLen + 0.3, 1.2); // напоминание тоники перед повтором
    if (round.droneMidi != null) {
      playOnBus(droneVol, () => {
        for (let k = 0; round.passStart + k * 2.8 < round.end - 0.3; k++) bass(midiToFreq(round.droneMidi), t0 + round.passStart + k * 2.8, 3.2);
      });
    }

    const run = { frames: [], scored: [], live: null, rms: null, gate: 0, testing: mode === 'test' };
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

  // после раунда: в серии — следующий (с новой тональностью), иначе конец
  const continueSeries = (mode, round, pause) => {
    if (activeRef.current && cfgRef.current.continuous) {
      const nx = nextTonic(round.tonic, cfgRef.current, dirRef.current);
      if (!nx) {
        activeRef.current = false;
        setInfo('Достигнут край диапазона тоник — серия завершена.');
        setPhase(mode === 'test' ? 'result' : 'idle');
        return;
      }
      dirRef.current = nx.dir;
      if (nx.tonic !== round.tonic) onCfg({ tonic: nx.tonic });
      setPhase('wait');
      timerRef.current = setTimeout(() => {
        if (!activeRef.current) return;
        roundNoRef.current += 1;
        // тоника читается в момент старта: если ты сменил её за время паузы — возьмётся новая
        startRound(mode, cfgRef.current.tonic);
      }, pause);
    } else {
      activeRef.current = false;
      setPhase(mode === 'test' ? 'result' : 'idle');
    }
  };

  const finishRound = (mode, round, run) => {
    stopLoop();
    if (mode !== 'test') { continueSeries('listen', round, 900); return; }

    const results = round.notes.map((nt, i) => run.scored[i] || scoreNote(run.frames, nt, round.tol, round.octave));
    const summary = { notes: results, ...summarize(results, level) };
    run.scored = results;
    const cv = canvasRef.current;
    if (cv) draw(round.end, run, { nowY: 36, px: Math.max(20, (cv.clientHeight - 70) / round.end) });
    setResult({ ...summary, tonic: round.tonic, names: round.notes.map((n) => midiName(n.midi)), partial: round.partial, practice: noRecord });
    setRounds((rs) => [...rs.slice(-7), { n: roundNoRef.current, tonic: round.tonic, stars: summary.stars, points: summary.points, hit: summary.hitRate, avg: summary.avgAbsErr, partial: round.partial, practice: noRecord }]);

    if (onRoundDone && !round.partial) onRoundDone(summary);
    markActivity(); // любой завершённый раунд (и практика тоже) засчитывается в серию дней подряд

    // Статистика: одна короткая запись на раунд. Тренировка участка и режим «Практика» в зачёт не идут.
    if (!round.partial && !noRecord) {
      api.postVocalAttempt({
        level_id: level.id,
        score: summary.points,
        stars: summary.stars,
        hit_rate: summary.hitRate,
        accuracy: summary.accuracy,
        avg_abs_cents: summary.avgAbsErr,
        notes: round.notes.map((nt, i) => ({
          i: nt.idx,
          st: ST[results[i].status],
          e: results[i].err == null ? null : Math.round(results[i].err),
          sc: Math.round(results[i].score * 100) / 100,
        })),
      }).then(() => onSaved && onSaved(level.id, { points: summary.points, stars: summary.stars })).catch(() => {});
    }
    continueSeries('test', round, PAUSE_MS);
  };

  // ---------- кнопки ----------
  const beginSeries = (mode) => {
    unlockAudioContext();
    clearTimeout(timerRef.current);
    activeRef.current = true;
    seriesModeRef.current = mode;
    dirRef.current = 1;
    roundNoRef.current = 1;
    setResult(null); setInfo('');
    if (mode === 'test') setRounds([]);
    startRound(mode, cfgRef.current.tonic);
  };
  const onTest = () => beginSeries('test');
  const onListen = () => beginSeries('listen');
  const onRestart = () => {
    unlockAudioContext();
    clearTimeout(timerRef.current);
    startRound(seriesModeRef.current, cfgRef.current.tonic);
  };
  const stopNow = () => {
    activeRef.current = false;
    clearTimeout(timerRef.current);
    stopLoop();
    setPhase('idle');
  };

  const busy = phase === 'listen' || phase === 'test' || phase === 'wait';
  const shift = (d) => onCfg({ tonic: Math.max(TONIC_MIN, Math.min(TONIC_MAX, cfg.tonic + d)) });
  const seriesPoints = rounds.reduce((a, r) => a + (r.partial || r.practice ? 0 : r.points), 0);
  const stripNotes = useMemo(() => buildMelody(level, cfg.tonic, 100), [level, cfg.tonic]);
  const title = levelTitle(level);

  return (
    <div className="screen">
      {!embedded && <button className="back-btn" onClick={() => { stopNow(); onBack(); }}>‹ К уровням</button>}
      {!trainer && <h2>{title}</h2>}
      {practice && !trainer && (
        <p className="practice-badge">🎯 Практика — очки, звёзды и статистика не записываются</p>
      )}
      {!trainer && (
      <p className="muted" style={{ marginBottom: 12 }}>
        {level.desc} · допуск ±{level.tol}¢ · {cfg.octave === 'exact' ? 'октава важна' : 'октава любая'} · {MODE_TEXT[cfg.testMode]}
      </p>
      )}

      <div className="row" style={{ marginBottom: 10 }}>
        <button className="big-btn" style={{ marginTop: 0 }} disabled={busy} onClick={onListen}>🔊 {cfg.continuous ? 'Слушать по кругу' : 'Прослушать'}</button>
        {!(trainer && hideAgain) && (
          <button className="big-btn primary" style={{ marginTop: 0 }} disabled={busy} onClick={onTest}>
            {trainer && phase === 'result' ? againLabel : `🎤 ${cfg.continuous ? 'Старт серии' : 'Тест'}`}
          </button>
        )}
        {busy && phase !== 'listen' && seriesModeRef.current === 'test' && (
          <button className="big-btn" style={{ marginTop: 0, flex: '0 0 110px' }} onClick={onRestart}>↻ Заново</button>
        )}
        {busy && <button className="big-btn" style={{ marginTop: 0, flex: '0 0 80px' }} onClick={stopNow}>Стоп</button>}
      </div>

      <div className="row vocal-quick">
        <button className="pill" style={{ textAlign: 'center' }} onClick={() => shift(-1)}>−</button>
        <div className="vocal-key">{level.custom ? 'Первая нота' : 'Тоника'} {midiName(cfg.tonic)}</div>
        <button className="pill" style={{ textAlign: 'center' }} onClick={() => shift(1)}>+</button>
        {!embedded && (
          <button className={`pill ${cfg.continuous ? 'on' : ''}`} style={{ textAlign: 'center' }} onClick={() => onCfg({ continuous: !cfg.continuous })}>
            ∞ Непрерывно
          </button>
        )}
      </div>

      <div className="vocal-split">
        <div className="vocal-main">
          {error && <p className="vocal-error">{error}</p>}
          {info && <p className="vocal-info">{info}</p>}
          {phase === 'wait' && <p className="vocal-info">Следующий раунд сейчас начнётся — тоника {midiName(cfg.tonic)}…</p>}

          {!embedded && <SectionStrip notes={stripNotes} section={section} onChange={setSection} />}
          {!embedded && <div className="vocal-section-line">
            {section ? (
              <>
                <span>Участок: ноты {section.from + 1}–{section.to + 1} из {stripNotes.length} · тренировка, в статистику не идёт</span>
                <button className="pill" onClick={() => setSection(null)}>× Вся мелодия</button>
              </>
            ) : (
              <span className="muted">Выдели участок мышью на ленте нот, чтобы тренировать только его; с «∞ Непрерывно» он будет повторяться по кругу.</span>
            )}
          </div>}

          <MicSetup mic={micRef.current} />
          <canvas ref={canvasRef} className="vocal-canvas" />
          <p className="muted" style={{ marginTop: 6 }}>
            Синие блоки — что петь, на них подписана ступень (1 — тоника). Красная линия — твой голос. После ноты блок краснеет, желтеет или зеленеет. Полоска справа вверху — уровень микрофона (белая метка — порог). Лучше в наушниках.
          </p>

          {rounds.length > 0 && (
            <div className="card" style={{ marginTop: 12 }}>
              <div className="section-title" style={{ marginTop: 0 }}>{trainer ? 'Попытки блока' : practice ? 'Серия · практика' : `Серия · ${seriesPoints} очков`}</div>
              {rounds.map((r) => (
                <div key={r.n} className="vocal-hist">
                  <span>Раунд {r.n} · {midiName(r.tonic)}{r.partial ? ' · участок' : ''}</span>
                  {practice || trainer ? <span /> : <span>{'★'.repeat(r.stars)}{'☆'.repeat(3 - r.stars)}</span>}
                  <span>{Math.round(r.hit * 100)}% ({r.avg == null ? '—' : Math.round(r.avg) + '¢'}){practice || trainer ? '' : ` · +${r.points}`}</span>
                </div>
              ))}
            </div>
          )}

          {result && (
            <div className="card" style={{ marginTop: 14 }}>
              {result.practice || trainer ? (
                <div style={{ fontSize: 22, marginBottom: 6 }}>{trainer ? 'Попытка' : '🎯 Практика'} · попали {Math.round(result.hitRate * 100)}%</div>
              ) : (
                <div style={{ fontSize: 22, marginBottom: 6 }}>
                  {'★'.repeat(result.stars)}{'☆'.repeat(3 - result.stars)}{' '}
                  {result.passed ? 'Раунд пройден' : 'Не пройдено — нужно ≥ 60% попаданий'}
                </div>
              )}
              <p>
                {result.practice ? '' : `+${result.points} очков · `}попали {result.hits} из {result.names.length} нот ({Math.round(result.hitRate * 100)}%) · точность {Math.round(result.accuracy * 100)}% (ср. ошибка {result.avgAbsErr == null ? '—' : Math.round(result.avgAbsErr) + '¢'}) · серия {result.maxStreak}
              </p>
              <div className="vocal-notes">
                {result.notes.map((r, i) => (
                  <span key={i} className="vocal-chip" style={{ borderColor: COLORS[r.status], color: COLORS[r.status] }}>
                    {result.names[i]} {Math.round(r.score * 100)}% ({r.err == null ? '—' : (r.err > 0 ? '+' : '') + Math.round(r.err) + '¢'})
                  </span>
                ))}
              </div>
              <p className="muted" style={{ marginTop: 6 }}>
                У каждой ноты: точность в % (в скобках — отклонение: + выше ноты, − ниже; 100¢ = полутон).
                {result.partial && ' Это тренировка участка — в статистику не идёт.'}
                {result.practice && !trainer && ' Режим практики — в статистику не идёт.'}
              </p>
              {phase === 'result' && !trainer && (
                <div className="row" style={{ marginTop: 10 }}>
                  <button className="big-btn" style={{ marginTop: 0 }} onClick={onTest}>{againLabel}</button>
                  {result.passed && hasNext && !embedded && !result.partial && !result.practice && (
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
            <SoundControls cfg={cfg} onCfg={onCfg} level={level} showDrone={!!level.drone || level.drone === 0} />
            <div className="section-title">Чувствительность микрофона</div>
            <SensControl cfg={cfg} onCfg={onCfg} />
            <p className="muted" style={{ marginTop: 8 }}>
              Громкость и чувствительность меняются мгновенно. Тоника, темп, звук, режим и участок перезапускают текущий раунд через долю секунды (в паузе между раундами — вступают со следующего).
            </p>
          </details>
          <details className="vocal-details" open>
            <summary>Ещё настройки: режим теста, октава, ступени, смена тональности</summary>
            <VocalSettings cfg={cfg} onCfg={onCfg} inSession />
          </details>
        </aside>
      </div>
    </div>
  );
}

// Лента всей мелодии: тянешь мышью — выделяешь участок. Клик выбирает одну ноту.
function SectionStrip({ notes, section, onChange }) {
  const ref = useRef(null);
  const dragRef = useRef(null);
  const total = notes.length ? Math.max(...notes.map((n) => n.end)) : 1;

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth, H = cv.clientHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#080808'; g.fillRect(0, 0, W, H);
    if (!notes.length) return;
    const ms = notes.map((n) => n.midi);
    const mn = Math.min(...ms) - 1, mx = Math.max(...ms) + 1;
    const rowH = Math.min(8, (H - 8) / (mx - mn + 1));
    notes.forEach((n, i) => {
      const inSec = !section || (i >= section.from && i <= section.to);
      g.fillStyle = inSec ? '#2f7bff' : '#222c42';
      g.fillRect((n.start / total) * W, 4 + (mx - n.midi) * rowH, Math.max(2, ((n.end - n.start) / total) * W - 1), Math.max(2, rowH - 1));
    });
    if (section) {
      const a = notes[section.from], b = notes[section.to];
      g.strokeStyle = '#fff'; g.lineWidth = 1;
      g.strokeRect((a.start / total) * W - 1.5, 1.5, ((b.end - a.start) / total) * W + 3, H - 3);
    }
  }, [notes, section, total]);

  const idxAt = (clientX) => {
    const r = ref.current.getBoundingClientRect();
    const t = ((clientX - r.left) / r.width) * total;
    let best = 0, bd = Infinity;
    notes.forEach((n, i) => {
      const d = t < n.start ? n.start - t : t > n.end ? t - n.end : 0;
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  };
  const down = (e) => {
    ref.current.setPointerCapture(e.pointerId);
    const i = idxAt(e.clientX);
    dragRef.current = i;
    onChange({ from: i, to: i });
  };
  const move = (e) => {
    if (dragRef.current == null) return;
    const i = idxAt(e.clientX), i0 = dragRef.current;
    onChange({ from: Math.min(i0, i), to: Math.max(i0, i) });
  };
  const up = () => { dragRef.current = null; };
  return <canvas ref={ref} className="vocal-strip" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />;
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
