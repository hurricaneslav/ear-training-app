import { useEffect, useRef, useState } from 'react';
import { ensureAudioRunning, stopAllSounds, unlockAudioContext, setMasterVolume, playOnBus } from '../audio/synth.js';
import { INSTRUMENTS } from '../audio/instruments.js';
import { midiToFreq } from '../audio/intervals.js';
import { MicTracker } from '../audio/mic.js';
import { loadCfg, saveCfg, volToGain } from '../vocal/settings.js';
import { SoundControls, SensControl } from './VocalSettings.jsx';
import { SKILL_BY_ID } from '../trainer/skills.js';
import { singExercise } from '../trainer/material.js';
import { planAttempt, STAGE_NAME } from '../trainer/singPlan.js';
import { evalNotes, evalHold, evalAttack, evalDynamics, evalSiren, evalRange, voicedSeconds } from '../trainer/evaluate.js';
import { noteName } from '../trainer/theory.js';
import Keys from './Keys.jsx';
import { cadence } from '../trainer/material.js';
import { degName, MODES } from '../trainer/theory.js';
import { markActivity } from '../streak.js';
import MicSetup from './MicSetup.jsx';

const ATTEMPTS = { hold: 3, attack: 4, dynamics: 3, siren: 3, range: 2 };
const GREEN = '#22c55e', YELLOW = '#eab308', RED = '#ef4444', BLUE = '#2f7bff', VOICE = '#ff4d6d';
const NAT = new Set([0, 2, 4, 5, 7, 9, 11]);
const CALIB_SEC = 0.6; // тишина при включении микрофона: меряем шум комнаты

// Блок пения: несколько попыток одного навыка. Что звучит и что видно — по стадии (см. trainer/singPlan.js).
// Микрофон открыт всё время, пока блок на экране: голос видно и до «Спеть», и пока звучит подсказка (саундчек) —
// в оценку идёт только то, что спето в окне «пой». Ноты всегда стоят на своих местах: никакой подгонки под вступление.
export default function SingRunner({ block, states, range, onDone, onSkip, onRangeUpdate }) {
  const def = SKILL_BY_ID[block.skillId];
  const stage = block.stage;
  const total = (def.family === 'motor' && ATTEMPTS[def.params.kind]) || 5;

  const [cfg, setCfg] = useState(loadCfg);     // настройки звука и микрофона — общие с разделом «Вокал»
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState('ready'); // ready | listen | sing | result
  const [ex, setEx] = useState(null);
  const [res, setRes] = useState(null);
  const [error, setError] = useState('');
  const [gen, setGen] = useState(false);       // упражнение уже пробовали сгенерировать
  const [starting, setStarting] = useState(false);
  const [micState, setMicState] = useState('opening'); // opening | on | off
  const [meter, setMeter] = useState({ level: 0, midi: null, calibrating: true });
  const cfgRef = useRef(cfg); cfgRef.current = cfg;
  const rangeUpdateRef = useRef(onRangeUpdate); rangeUpdateRef.current = onRangeUpdate;
  const resultsRef = useRef([]);
  const micRef = useRef(null);
  const openingRef = useRef(null);
  const calibRef = useRef({ from: null, done: false });
  const liveRef = useRef(null);      // высота голоса прямо сейчас
  const attemptRef = useRef(null);   // идущая попытка { t0, e, plan, run }
  const cvRef = useRef(null);
  const rafRef = useRef(0);
  const meterAtRef = useRef(0);
  const planRef = useRef(null);
  const runRef = useRef({ frames: [], final: false });
  const fixedTonicRef = useRef(null);
  const prevTonicRef = useRef(null);
  const exRef = useRef(null);
  const busyRef = useRef(false);     // попытка уже запущена: второй тап не должен запускать вторую
  const noVoiceRowRef = useRef(0);
  const aliveRef = useRef(true);
  if (!micRef.current) micRef.current = new MicTracker();

  const newExercise = (i = 0) => {
    const ctx = { range, states, rng: Math.random, fixedTonic: fixedTonicRef.current /* одна тональность на весь блок */, avoid: prevTonicRef.current != null ? [prevTonicRef.current] : [] };
    const e = singExercise(def, stage, ctx);
    if (e && fixedTonicRef.current == null) fixedTonicRef.current = e.tonic;
    exRef.current = e; setEx(e); setGen(true);
    planRef.current = e ? planAttempt(e, stage, { firstAttempt: i === 0, tonicChanged: prevTonicRef.current != null && prevTonicRef.current !== e.tonic }) : null;
    runRef.current = { frames: [], final: false, results: null };
    setRes(null);
    return e;
  };

  // ---------- микрофон: открыт постоянно ----------
  const openMic = () => {
    if (openingRef.current) return openingRef.current;
    openingRef.current = (async () => {
      const mic = micRef.current;
      try { await mic.open({ agc: cfgRef.current.agc, sens: cfgRef.current.sens }); } catch (e) { if (aliveRef.current) setMicState('off'); return false; }
      if (!aliveRef.current) { mic.closeStream(); return false; }
      if (!calibRef.current.done) { calibRef.current.from = mic.ctx.currentTime; mic.beginCalibration(); }
      setMicState('on');
      return true;
    })().finally(() => { openingRef.current = null; });
    return openingRef.current;
  };

  // ---------- рисование: нотная дорожка, время слева направо ----------
  const draw = (T) => {
    const cv = cvRef.current, e = exRef.current, plan = planRef.current;
    if (!cv || !e || !plan) return;
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight || 220;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#050505'; g.fillRect(0, 0, W, H);
    const run = runRef.current, final = run.final;
    const L = 30, pad = 6, tEnd = plan.end;
    const xt = (t) => L + (t / tEnd) * (W - L - pad);
    const mids = e.events.map((n) => e.tonic + n.semi).concat(plan.path.map((p) => p.midi));
    if (!mids.length) mids.push(e.tonic);
    let lo = Math.min(...mids) - 3, hi = Math.max(...mids) + 3;
    if (hi - lo < 12) { const c = (hi + lo) / 2; lo = c - 6; hi = c + 6; }
    const ym = (m) => H - 12 - ((m - lo) / (hi - lo)) * (H - 24);
    const rowH = Math.max(6, (H - 24) / (hi - lo));
    // сетка и подписи нот
    g.font = '10px sans-serif'; g.textAlign = 'right';
    for (let m = Math.ceil(lo); m <= hi; m++) {
      g.fillStyle = NAT.has(((m % 12) + 12) % 12) ? '#141414' : '#0b0b0b';
      g.fillRect(L, ym(m) - rowH / 2, W - L - pad, rowH - 1);
      if (rowH >= 9 && NAT.has(((m % 12) + 12) % 12)) { g.fillStyle = '#555'; g.fillText(noteName(m), L - 3, ym(m) + 3); }
    }
    // зоны: слушаем / поём
    g.textAlign = 'left';
    if (plan.previewWin) { g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(xt(plan.previewWin.start), 0, xt(plan.previewWin.end) - xt(plan.previewWin.start), H); g.fillStyle = '#666'; g.fillText('слушай', xt(plan.previewWin.start) + 4, 12); }
    g.strokeStyle = '#333'; g.strokeRect(xt(plan.singStart), 1, xt(plan.singEnd) - xt(plan.singStart), H - 2);
    g.fillStyle = '#666'; g.fillText('пой', xt(plan.singStart) + 4, 12);

    const showBlocks = plan.show.blocks || final;
    plan.notes.forEach((n, i) => {
      if (!showBlocks) return;
      const r = final && run.results && run.results.results ? run.results.results[run.results.scoredIdx.indexOf(i)] : null;
      g.fillStyle = r ? (r.status === 'hit' ? GREEN : r.status === 'close' ? YELLOW : RED) : n.scored ? BLUE : '#3d4a6b';
      g.fillRect(xt(n.start), ym(n.midi) - rowH * 0.4, Math.max(3, xt(n.end) - xt(n.start) - 1), rowH * 0.8);
      if (n.label || n.scored) {
        g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = 'bold 10px sans-serif';
        const lab = n.label || ['1', '♭2', '2', '♭3', '3', '4', '♯4', '5', '♭6', '6', '♭7', '7'][((n.semi % 12) + 12) % 12];
        g.fillText(lab, (xt(n.start) + xt(n.end)) / 2, ym(n.midi) + 3);
        g.font = '10px sans-serif';
      }
    });
    if (plan.path.length && (plan.show.path || final)) {
      g.strokeStyle = BLUE; g.lineWidth = 3; g.beginPath();
      plan.path.forEach((p, i) => (i ? g.lineTo(xt(p.t + plan.singStart), ym(p.midi)) : g.moveTo(xt(p.t + plan.singStart), ym(p.midi))));
      g.stroke(); g.lineWidth = 1;
    }
    if (!showBlocks && !plan.path.length && e.events.length) {
      g.fillStyle = '#777'; g.textAlign = 'center'; g.fillText('цель скрыта — ориентируйся на подсказку', W / 2, H / 2);
    }
    // след голоса: до окна «пой» — саундчек (бледный, не считается); в окне — по стадии
    // одним контуром на цвет: тысяча отдельных заливок за кадр тормозит слабые устройства (кадры и запись пропадают)
    for (const [color, isCheck] of [['rgba(255,77,109,0.45)', true], [VOICE, false]]) {
      if (isCheck ? final : !(plan.show.liveTrace || final)) continue;
      g.fillStyle = color; g.beginPath();
      for (const f of run.frames) {
        if (f.midi == null || f.midi < lo - 1 || f.midi > hi + 1 || (f.t < plan.singStart - 0.1) !== isCheck) continue;
        g.rect(xt(f.t) - 1, ym(f.midi) - 1.5, 2.5, 3);
      }
      g.fill();
    }
    // «где мой голос сейчас» — линия на уровне спетой ноты (на стадиях без следа — не показывается во время пения)
    const live = liveRef.current;
    const hideLive = attemptRef.current && T >= plan.singStart - 0.1 && !plan.show.liveTrace;
    if (live != null && !hideLive && !final) {
      const y = ym(Math.max(lo, Math.min(hi, live)));
      g.strokeStyle = VOICE; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(L, y); g.lineTo(W - pad, y); g.stroke(); g.setLineDash([]);
      g.fillStyle = VOICE; g.textAlign = 'right'; g.font = 'bold 11px sans-serif';
      g.fillText(`${live > hi ? '↑ ' : live < lo ? '↓ ' : ''}${noteName(Math.round(live))}`, W - pad - 2, y - 4 < 14 ? y + 13 : y - 4);
    }
    if (T > 0 && !final) { g.fillStyle = '#fff'; g.fillRect(xt(Math.min(T, tEnd)) - 1, 0, 2, H); } // бегунок
  };

  // ---------- оценка ----------
  const finish = ({ e, plan, run }) => {
    stopAllSounds();
    busyRef.current = false;
    const sc = e.scoring;
    // Голоса почти не было (микрофон не услышал) — это НЕ промах: в прогресс не пишем, предлагаем повторить
    const heard = voicedSeconds(run.frames, plan.singStart - 0.1, plan.end);
    if (heard < 0.35 && sc.kind !== 'range') {
      noVoiceRowRef.current += 1;
      run.final = true; run.results = null;
      setRes({ noVoice: true, r: 0, row: noVoiceRowRef.current }); setPhase('result');
      return;
    }
    noVoiceRowRef.current = 0;
    const win = { start: plan.singStart, dur: plan.singEnd - plan.singStart };
    const target = e.tonic + (e.events[0] ? e.events[0].semi : 0);
    let out;
    if (sc.kind === 'hold') out = evalHold(run.frames, win, target, sc.tol);
    else if (sc.kind === 'attack') out = evalAttack(run.frames, win, target, sc.tol);
    else if (sc.kind === 'dynamics') out = evalDynamics(run.frames, win, target, sc.tol);
    else if (sc.kind === 'siren') out = evalSiren(run.frames, win, plan.path.map((p) => ({ t: p.t, midi: p.midi })), sc.tol);
    else if (sc.kind === 'range') { out = evalRange(run.frames, { start: plan.singStart, dur: plan.singEnd - plan.singStart + 1 }, sc.side, sc.edge); if (out.extend != null && rangeUpdateRef.current) rangeUpdateRef.current(sc.side, out.extend); }
    else {
      const ev = evalNotes(run.frames, plan.notes, plan.tol, e.exact ? 'exact' : 'any');
      out = { r: ev.r, results: ev.results, scoredIdx: plan.notes.map((n, i) => (n.scored ? i : -1)).filter((i) => i >= 0), hits: ev.results.filter((x) => x.status === 'hit').length, count: ev.results.length };
    }
    run.final = true; run.results = out;
    resultsRef.current.push(out.r);
    prevTonicRef.current = e.tonic;
    markActivity();
    setRes(out); setPhase('result');
  };

  // один кадр: микрофон читаем всегда; если идёт попытка — записываем и ведём бегунок
  const tick = () => {
    rafRef.current = requestAnimationFrame(tick);
    const mic = micRef.current;
    const a = attemptRef.current;
    if (!mic.analyser || !mic.ctx) { draw(-1); return; }
    const now = mic.ctx.currentTime;
    const cal = calibRef.current;
    const calibrating = !cal.done && cal.from != null && now - cal.from < CALIB_SEC;
    const r = mic.read(calibrating);
    if (!cal.done && cal.from != null && !calibrating) { mic.endCalibration(); cal.done = true; }
    liveRef.current = calibrating ? null : r.midi;
    if (now - meterAtRef.current > 0.1) {
      meterAtRef.current = now;
      setMeter({ level: Math.min(1, r.rms / Math.max(1e-6, r.gate * 4)), midi: liveRef.current, calibrating });
    }
    let T = -1;
    if (a) {
      T = now - a.t0;
      if (T >= 0) a.run.frames.push({ t: T, midi: r.midi, rms: r.rms });
      if (a.plan.previewWin) setPhase((p) => (p === 'result' ? p : T >= a.plan.singStart - 0.3 ? 'sing' : 'listen'));
      if (T >= a.plan.end) { attemptRef.current = null; finish(a); draw(-1); return; }
    }
    draw(T);
  };

  useEffect(() => { newExercise(0); /* eslint-disable-next-line */ }, []);
  useEffect(() => {
    aliveRef.current = true;
    openMic(); // включаем микрофон сразу — можно проверить голос до первой попытки
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      aliveRef.current = false;
      cancelAnimationFrame(rafRef.current); attemptRef.current = null; stopAllSounds(); setMasterVolume(1);
      try { micRef.current.detach(); micRef.current.closeStream(); } catch (e) { /* уже закрыт */ }
    };
    // eslint-disable-next-line
  }, []);

  const onCfg = (patch) => {
    const next = { ...cfgRef.current, ...patch };
    cfgRef.current = next; saveCfg(next); setCfg(next);
    if (patch.sens) micRef.current.sens = patch.sens;
    if (patch.volume != null) setMasterVolume(volToGain(patch.volume));
  };

  // ---------- настроиться и послушать (до и после попытки, в оценку не идёт) ----------
  const [lit, setLit] = useState(null);
  const litRef = useRef([]);
  const hush = () => { litRef.current.forEach(clearTimeout); litRef.current = []; setLit(null); stopAllSounds(); };
  const tonal = def.family === 'degree' || def.family === 'mode';
  const demo = async (tune) => {
    const e = exRef.current;
    hush(); unlockAudioContext();
    const ctx = await ensureAudioRunning();
    const t0 = ctx.currentTime + 0.05;
    const minor = def.params.ctx === 'minor' || (def.family === 'mode' && MODES[def.params.mode].semis.includes(3));
    const list = !tune ? e.events.map((n, i) => ({ midis: [e.tonic + n.semi], start: i * 0.7, dur: 0.65 }))
      : tonal ? cadence(e.tonic, minor) : [{ midis: [e.tonic], start: 0, dur: 1.5 }];
    list.forEach((s) => {
      s.midis.forEach((m) => INSTRUMENTS.piano.play(midiToFreq(m), t0 + s.start, s.dur));
      if (!tune) litRef.current.push(setTimeout(() => setLit(s.midis[0]), s.start * 1000));
    });
    if (!tune) litRef.current.push(setTimeout(() => setLit(null), list.length * 700));
  };
  useEffect(() => () => litRef.current.forEach(clearTimeout), []);

  // ---------- попытка ----------
  const begin = async () => {
    if (busyRef.current) return; // защита от двойного нажатия
    const e = exRef.current, plan = planRef.current;
    if (!e || !plan) return;
    busyRef.current = true; setStarting(true); hush();
    unlockAudioContext(); stopAllSounds(); setError('');
    const mic = micRef.current;
    const ok = (mic.analyser && mic.isLive()) || await openMic(); // поток мог оборваться (звонок, смена наушников)
    if (!ok) {
      busyRef.current = false; setStarting(false);
      setError('Нет доступа к микрофону. Разреши его в настройках (значок замка у адреса) и нажми «Спеть» снова.');
      return;
    }
    const ctx = await ensureAudioRunning();
    if (!aliveRef.current) return;
    const c = cfgRef.current;
    setMasterVolume(volToGain(c.volume));
    const cal = calibRef.current; // если микрофон только что включился — дождёмся конца замера тишины
    const calibLeft = cal.done || cal.from == null ? 0 : Math.max(0, CALIB_SEC - (ctx.currentTime - cal.from));
    const t0 = ctx.currentTime + 0.15 + calibLeft;
    const play = (INSTRUMENTS[c.instrument] || INSTRUMENTS.piano).play, bass = INSTRUMENTS.bass.play;
    const refVol = volToGain(c.refVolume == null ? 100 : c.refVolume), droneVol = volToGain(c.droneVolume == null ? 0 : c.droneVolume);
    const repeat = (fn, midi, s) => { for (let k = 0; k * 2.8 < s.dur; k++) fn(midiToFreq(midi), t0 + s.start + k * 2.8, Math.min(3.2, s.dur - k * 2.8 + 0.3)); };
    plan.sounds.forEach((s) => {
      const chord = () => s.midis.forEach((m) => play(midiToFreq(m), t0 + s.start, s.dur));
      if (s.voice === 'cue') chord();                                       // тоника перед попыткой
      else if (s.voice === 'drone') playOnBus(droneVol, () => repeat(bass, s.midis[0], s));   // бурдон-украшение
      else if (s.voice === 'bass') playOnBus(refVol, () => repeat(play, s.midis[0], s));      // бас, без которого задание не спеть
      else playOnBus(refVol, chord);                                        // эталон и аккомпанемент
    });
    plan.clicks.forEach((k) => play(midiToFreq(96), t0 + k, 0.05)); // счёт «раз-два» перед пением
    const run = { frames: [], final: false, results: null };
    runRef.current = run;
    attemptRef.current = { t0, e, plan, run };
    setStarting(false);
    setPhase(plan.previewWin ? 'listen' : 'sing');
  };

  const cancel = () => { // «заново»: та же попытка с начала, ничего не засчитано
    attemptRef.current = null; busyRef.current = false; stopAllSounds();
    runRef.current = { frames: [], final: false, results: null };
    setPhase('ready');
  };

  // «Голос не услышан»: та же попытка заново (новое упражнение того же навыка), без записи в прогресс
  const retry = () => { newExercise(idx); setPhase('ready'); };

  const next = () => {
    hush();
    if (idx + 1 >= total) {
      const rs = resultsRef.current;
      const mean = rs.reduce((a, b) => a + b, 0) / Math.max(1, rs.length);
      onDone([{ skillId: block.skillId, results: rs, voice: true }], { text: `Прошлый блок: ${Math.round(mean * 100)}%` });
      return;
    }
    newExercise(idx + 1); // следующее упражнение готово сразу: подсказка и цель не отстают от кнопки «Спеть»
    setPhase('ready'); setIdx(idx + 1);
  };

  // ---------- интерфейс ----------
  if (gen && ex === null) {
    return (
      <div>
        <p className="vocal-error">С твоим диапазоном голоса это упражнение пока недоступно (нужна тональность, в которой все ноты комфортны).</p>
        <button className="big-btn" onClick={onSkip}>Другое упражнение</button>
      </div>
    );
  }
  const plan = planRef.current;
  const feedback = () => {
    if (!res) return null;
    if (res.noVoice) return 'Не услышал твой голос — эта попытка не засчитана.';
    const pct = Math.round(res.r * 100);
    const k = ex.scoring.kind;
    if (res.why === 'тихо или нет звука') return 'Тихо или нет звука. Пой чуть громче и ближе к микрофону.';
    if (res.why === 'не та нота') return `Не та нота: ${res.medianErr > 0 ? 'выше' : 'ниже'} нужной на ${(Math.abs(res.medianErr) / 100).toFixed(1)} полутона.`;
    if (res.why) return `${res.why[0].toUpperCase()}${res.why.slice(1)}.`;
    if (k === 'notes') return `Попал в ${res.hits} из ${res.count} нот (${pct}%)`;
    if (k === 'hold') return `Ровность ${pct}%${Math.abs(res.medianErr) > 25 ? ` · нота ${res.medianErr > 0 ? 'выше' : 'ниже'} на ${Math.round(Math.abs(res.medianErr))}¢` : ''}`;
    if (k === 'attack') return `Попадание с первого раза: ${pct}%${res.firstErr != null ? ` · первый звук ${res.firstErr > 0 ? 'выше' : 'ниже'} на ${Math.round(Math.abs(res.firstErr))}¢` : ''}`;
    if (k === 'dynamics') return `Крещендо: ${pct}%${res.ratio ? ` (громче в ${res.ratio.toFixed(1)} раза)` : ''}`;
    if (k === 'siren') return `Плавность по траектории: ${pct}%`;
    if (k === 'range') return res.extend != null ? `Новая граница: ${noteName(res.extend)} — запомнил.` : `Удержал ноту: ${pct}%. Граница не изменилась.`;
    return `${pct}%`;
  };
  const busy = phase === 'listen' || phase === 'sing';

  return (
    <div>
      <div className="block-dots">{Array.from({ length: total }, (_, i) => <span key={i} className={i < idx ? 'done' : i === idx ? 'cur' : ''} />)}</div>
      {ex && <div className="sing-prompt">{ex.prompt}</div>}
      {ex && plan && plan.show.sub && ex.sub && <p className="muted" style={{ margin: '0 0 6px' }}>{ex.sub}</p>}
      <p className="muted" style={{ margin: '0 0 8px', fontSize: 12 }}>Опора {stage}: {STAGE_NAME[stage - 1]}</p>

      {/* главные кнопки — всегда здесь, над дорожкой */}
      <div className="sing-actions">
        {phase === 'ready' && <button className="big-btn primary" onClick={begin} disabled={starting}>{starting ? '🎤 Секунду…' : '🎤 Спеть'}</button>}
        {busy && (
          <div className="row">
            <div className="sing-status">{phase === 'listen' ? 'Слушай…' : 'Пой!'}</div>
            <button className="big-btn" style={{ marginTop: 0, flex: '0 0 130px' }} onClick={cancel}>↻ Заново</button>
          </div>
        )}
        {phase === 'result' && res && (
          <>
            {res.noVoice
              ? <button className="big-btn primary" onClick={retry}>Ещё раз</button>
              : <button className="big-btn primary" onClick={next}>{idx + 1 >= total ? 'Завершить блок ›' : 'Дальше ›'}</button>}
            <div className="sing-feedback">{feedback()}</div>
            {res.noVoice && (
              <p className="muted" style={{ marginTop: 4 }}>
                Проверь: микрофон не закрыт рукой, наушники подключены; пой чуть громче и ближе — красная линия на дорожке покажет, что тебя слышно.
                {res.row >= 2 ? ' Если так несколько раз подряд — выйди из упражнения и зайди снова.' : ''}
              </p>
            )}
          </>
        )}
      </div>

      {ex && ex.scoring.kind === 'notes' && (phase === 'ready' || phase === 'result') && (
        <div className="card review">
          {phase === 'ready' && <button className="pill" onClick={() => demo(true)}>▶ настроиться</button>}{' '}
          {(phase === 'result' || stage <= 3) && (
            <>
              <button className="pill" onClick={() => demo(false)}>▶ послушать</button>
              <Keys lit={lit} keys={ex.events.map((n) => ({ m: ex.tonic + n.semi, t: n.label || degName(n.semi) }))} />
            </>
          )}
        </div>
      )}
      <MicSetup mic={micRef.current} onChange={openMic} />
      <canvas ref={cvRef} className="sing-canvas" />
      <div className="mic-meter">
        <span>🎤</span>
        <div className="mic-meter-bar">
          <div className={`mic-meter-fill ${meter.midi != null ? 'hearing' : ''}`} style={{ width: `${Math.round(meter.level * 100)}%` }} />
          <i className="mic-meter-gate" />
        </div>
        <span className="muted mic-meter-note">
          {micState === 'off' ? 'выключен' : micState === 'opening' ? 'включаю…' : meter.calibrating ? 'тихо…' : meter.midi != null ? noteName(Math.round(meter.midi)) : '—'}
        </span>
      </div>
      {micState === 'off' && <button className="big-btn" onClick={() => { unlockAudioContext(); setMicState('opening'); openMic(); }}>Включить микрофон</button>}
      {error && <p className="vocal-error">{error}</p>}
      {phase === 'ready' && onSkip && <button className="link-btn" onClick={onSkip}>не могу петь сейчас — другое</button>}

      <details className="vocal-details">
        <summary>Настройки звука и микрофона</summary>
        <div className="section-title">Звук</div>
        <SoundControls cfg={cfg} onCfg={onCfg} showTempo={false} showDrone />
        <div className="section-title">Чувствительность микрофона</div>
        <SensControl cfg={cfg} onCfg={onCfg} />
      </details>
    </div>
  );
}
