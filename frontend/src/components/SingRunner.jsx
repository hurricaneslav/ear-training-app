import { useEffect, useRef, useState } from 'react';
import { ensureAudioRunning, stopAllSounds, unlockAudioContext, setMasterVolume } from '../audio/synth.js';
import { INSTRUMENTS } from '../audio/instruments.js';
import { midiToFreq } from '../audio/intervals.js';
import { MicTracker } from '../audio/mic.js';
import { loadCfg, volToGain } from '../vocal/settings.js';
import { SKILL_BY_ID } from '../trainer/skills.js';
import { singExercise } from '../trainer/material.js';
import { planAttempt, STAGE_NAME } from '../trainer/singPlan.js';
import { evalNotes, evalHold, evalAttack, evalDynamics, evalSiren, evalRange, OnsetTracker, alignShift, shiftNotes, voicedSeconds } from '../trainer/evaluate.js';
import { noteName } from '../trainer/theory.js';
import { markActivity } from '../streak.js';

const ATTEMPTS = { hold: 3, attack: 4, dynamics: 3, siren: 3, range: 2 };
const INSTR_KEYS = Object.keys(INSTRUMENTS);
const GREEN = '#22c55e', YELLOW = '#eab308', RED = '#ef4444', BLUE = '#2f7bff';
const NAT = new Set([0, 2, 4, 5, 7, 9, 11]);

// Блок пения: несколько попыток одного навыка. Что звучит и что видно — по стадии (см. trainer/singPlan.js).
// Для музыкального блока (MusicRunner) навыка нет: упражнение строит makeExercise(stage, ctx), стадия меняется от попытки
// к попытке (stages[i]), число попыток задаёт attempts.
export default function SingRunner({ block, states, range, onDone, onSkip, onRangeUpdate, makeExercise = null, stages = null, attempts = null }) {
  const def = block.skillId ? SKILL_BY_ID[block.skillId] : null;
  const stageAt = (i) => (stages ? stages[Math.min(i, stages.length - 1)] : block.stage);
  const total = attempts || (def && def.family === 'motor' && ATTEMPTS[def.params.kind]) || 5;
  const instrument = INSTRUMENTS[INSTR_KEYS[((block.skillId || 'music').length + new Date().getMinutes()) % INSTR_KEYS.length]];

  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState('ready'); // ready | listen | sing | result
  const [ex, setEx] = useState(null);
  const [res, setRes] = useState(null);
  const [error, setError] = useState('');
  const [gen, setGen] = useState(false); // упражнение уже пробовали сгенерировать
  const resultsRef = useRef([]);
  const micRef = useRef(null);
  const cvRef = useRef(null);
  const rafRef = useRef(0);
  const planRef = useRef(null);
  const runRef = useRef({ frames: [], final: false });
  const fixedTonicRef = useRef(null);
  const prevTonicRef = useRef(null);
  const exRef = useRef(null);
  const calibratedRef = useRef(false);
  const busyRef = useRef(false);          // попытка уже запущена: второй тап не должен запускать вторую запись
  const noVoiceRowRef = useRef(0);
  const meterRef = useRef({ level: 0, hearing: false });
  const [meter, setMeter] = useState({ level: 0, hearing: false });
  const [starting, setStarting] = useState(false);
  if (!micRef.current) micRef.current = new MicTracker();

  const newExercise = (i = 0) => {
    const stage = stageAt(i);
    const ctx = { range, states, rng: Math.random, fixedTonic: stage >= 5 ? fixedTonicRef.current : null, avoid: prevTonicRef.current != null ? [prevTonicRef.current] : [] };
    const e = makeExercise ? makeExercise(stage, ctx) : singExercise(def, stage, ctx);
    if (e && stage >= 5 && fixedTonicRef.current == null) fixedTonicRef.current = e.tonic;
    exRef.current = e; setEx(e); setGen(true);
    planRef.current = e ? planAttempt(e, stage, { firstAttempt: i === 0, calibrate: !calibratedRef.current, tonicChanged: prevTonicRef.current != null && prevTonicRef.current !== e.tonic }) : null;
    runRef.current = { frames: [], final: false, results: null };
    setRes(null);
    return e;
  };

  useEffect(() => { newExercise(0); /* eslint-disable-next-line */ }, []);
  useEffect(() => () => {
    cancelAnimationFrame(rafRef.current); stopAllSounds();
    try { micRef.current.detach(); micRef.current.closeStream(); } catch (e) { /* уже закрыт */ }
  }, []);
  useEffect(() => { draw(0); /* eslint-disable-next-line */ }, [ex, phase, res]);

  // ---------- рисование: горизонтальная «нотная дорожка», время слева направо ----------
  const draw = (T) => {
    const cv = cvRef.current, e = exRef.current, plan = planRef.current;
    if (!cv || !e || !plan) return;
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = 200;
    if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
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
    if (plan.previewWin) { g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(xt(plan.previewWin.start), 0, xt(plan.previewWin.end) - xt(plan.previewWin.start), H); g.fillStyle = '#666'; g.textAlign = 'left'; g.fillText('слушай', xt(plan.previewWin.start) + 4, 12); }
    g.strokeStyle = '#333'; g.strokeRect(xt(plan.singStart), 1, xt(plan.singEnd) - xt(plan.singStart), H - 2);
    g.fillStyle = '#666'; g.textAlign = 'left'; g.fillText('пой', xt(plan.singStart) + 4, 12);

    const showBlocks = plan.show.blocks || final;
    // эталонные ноты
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
    // след голоса
    if (plan.show.liveTrace || final) {
      g.fillStyle = '#fff';
      run.frames.forEach((f) => { if (f.midi != null && f.t >= plan.singStart - 0.1 && f.midi >= lo - 1 && f.midi <= hi + 1) g.fillRect(xt(f.t) - 1, ym(f.midi) - 1.5, 2.5, 3); });
    }
    // бегунок
    if (T > 0 && !final) { g.fillStyle = '#ff4d6d'; g.fillRect(xt(Math.min(T, tEnd)) - 1, 0, 2, H); }
  };

  // ---------- попытка ----------
  const begin = async () => {
    if (busyRef.current) return; // защита от двойного нажатия
    const e = exRef.current, plan = planRef.current;
    if (!e || !plan) return;
    busyRef.current = true; setStarting(true);
    unlockAudioContext(); stopAllSounds(); setError('');
    const mic = micRef.current;
    const cfg = loadCfg();
    let ctx;
    try { ctx = await mic.open({ agc: cfg.agc, sens: cfg.sens }); } catch (err) {
      busyRef.current = false; setStarting(false);
      setError('Нет доступа к микрофону. Разреши его в настройках (значок замка у адреса) и нажми «Спеть» снова.');
      return;
    }
    if (!mic.isLive()) { // поток оборвался (уведомление, звонок, переключение наушников) — открываем заново
      mic.closeStream();
      try { ctx = await mic.open({ agc: cfg.agc, sens: cfg.sens }); } catch (err) { busyRef.current = false; setStarting(false); setError('Микрофон отключился. Проверь доступ и нажми «Спеть» снова.'); return; }
    }
    setMasterVolume(volToGain(cfg.volume));
    const t0 = ctx.currentTime + 0.15;
    const play = instrument.play, bass = INSTRUMENTS.bass.play;
    plan.sounds.forEach((s) => {
      if (s.voice === 'drone') {
        for (let k = 0; k * 2.8 < s.dur; k++) bass(midiToFreq(s.midis[0]), t0 + s.start + k * 2.8, Math.min(3.2, s.dur - k * 2.8 + 0.3)); // бурдон — повторяемый бас
      } else s.midis.forEach((m) => play(midiToFreq(m), t0 + s.start, s.dur));
    });
    plan.clicks.forEach((c) => play(midiToFreq(96), t0 + c, 0.05)); // счёт «раз-два» перед пением
    if (!calibratedRef.current) mic.beginCalibration();
    const run = { frames: [], final: false, results: null };
    runRef.current = run;
    const onset = plan.align ? new OnsetTracker(plan.searchFrom) : null;
    let lastMeter = 0;
    setStarting(false);
    setPhase(plan.previewWin ? 'listen' : 'sing');
    const loop = () => {
      const T = ctx.currentTime - t0;
      const calibrating = !calibratedRef.current && T < 0.6;
      const r = mic.read(calibrating);
      if (!calibrating && !calibratedRef.current) { mic.endCalibration(); calibratedRef.current = true; }
      if (T >= 0) run.frames.push({ t: T, midi: r.midi, rms: r.rms });
      if (onset) onset.push(T, r.midi);
      meterRef.current = { level: Math.min(1, r.rms / Math.max(1e-6, r.gate * 4)), hearing: r.midi != null };
      if (T - lastMeter > 0.1) { lastMeter = T; setMeter(meterRef.current); }
      if (plan.previewWin) setPhase((p) => (p === 'result' ? p : T >= plan.singStart - 0.3 ? 'sing' : 'listen'));
      draw(T);
      // вступил раньше — заканчиваем раньше: запись идёт, пока не допоёшь (с запасом), но не дольше общего лимита
      const endT = onset && onset.onset != null ? Math.min(plan.end, onset.onset + (plan.singEnd - plan.singStart) + 0.9) : plan.end;
      if (T >= endT) { finish(e, plan, run, onset ? onset.onset : null); return; }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
  };

  const finish = (e, plan, run, onsetT) => {
    stopAllSounds();
    busyRef.current = false;
    setMeter({ level: 0, hearing: false });
    const sc = e.scoring;
    // Голоса почти не было (микрофон не услышал / не успел) — это НЕ промах: в прогресс не пишем, предлагаем повторить
    const heard = voicedSeconds(run.frames, plan.align ? plan.searchFrom : plan.singStart - 0.3, plan.end);
    if (heard < 0.35 && sc.kind !== 'range') {
      noVoiceRowRef.current += 1;
      run.final = true; run.results = null;
      setRes({ noVoice: true, r: 0, row: noVoiceRowRef.current }); setPhase('result'); draw(0);
      return;
    }
    noVoiceRowRef.current = 0;
    const shift = plan.align ? alignShift(onsetT, plan.singStart) : 0;
    const win = { start: plan.singStart + shift, dur: plan.singEnd - plan.singStart };
    const notes = shift ? shiftNotes(plan.notes, shift) : plan.notes;
    plan.notes = notes; // на экране после попытки показываем ноты там, где ты их пел
    const target = e.tonic + (e.events[0] ? e.events[0].semi : 0);
    let out;
    if (sc.kind === 'hold') out = evalHold(run.frames, win, target, sc.tol);
    else if (sc.kind === 'attack') out = evalAttack(run.frames, win, target, sc.tol);
    else if (sc.kind === 'dynamics') out = evalDynamics(run.frames, win, target, sc.tol);
    else if (sc.kind === 'siren') out = evalSiren(run.frames, win, plan.path.map((p) => ({ t: p.t, midi: p.midi })), sc.tol);
    else if (sc.kind === 'range') { out = evalRange(run.frames, { start: plan.singStart, dur: plan.singEnd - plan.singStart + 1 }, sc.side, sc.edge); if (out.extend != null && onRangeUpdate) onRangeUpdate(sc.side, out.extend); }
    else {
      const ev = evalNotes(run.frames, notes, plan.tol, e.exact ? 'exact' : 'any');
      out = { r: ev.r, results: ev.results, scoredIdx: notes.map((n, i) => (n.scored ? i : -1)).filter((i) => i >= 0), hits: ev.results.filter((x) => x.status === 'hit').length, count: ev.results.length };
    }
    run.final = true; run.results = out;
    resultsRef.current.push(out.r);
    prevTonicRef.current = e.tonic;
    markActivity();
    setRes(out); setPhase('result'); draw(0);
  };

  // «Голос не услышан»: та же попытка заново (новое упражнение того же навыка), без записи в прогресс
  const retry = () => { newExercise(idx); setPhase('ready'); };

  const next = () => {
    if (idx + 1 >= total) {
      const rs = resultsRef.current;
      const mean = rs.reduce((a, b) => a + b, 0) / Math.max(1, rs.length);
      onDone([{ skillId: block.skillId, results: rs }], { text: `${block.kind === 'music' ? 'Музыкальный блок' : 'Прошлый блок'}: ${Math.round(mean * 100)}%` });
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
  const stage = stageAt(idx);
  const feedback = () => {
    if (!res) return null;
    if (res.noVoice) return 'Не услышал твой голос — эта попытка не засчитана.';
    const pct = Math.round(res.r * 100);
    const k = ex.scoring.kind;
    if (res.why) return `${res.why}. Попробуй ещё раз громче и ближе к микрофону.`;
    if (k === 'notes') return `Попал в ${res.hits} из ${res.count} нот (${pct}%)`;
    if (k === 'hold') return `Ровность ${pct}%${Math.abs(res.medianErr) > 25 ? ` · нота ${res.medianErr > 0 ? 'выше' : 'ниже'} на ${Math.round(Math.abs(res.medianErr))}¢` : ''}`;
    if (k === 'attack') return `Попадание с первого раза: ${pct}%${res.firstErr != null ? ` · первый звук ${res.firstErr > 0 ? 'выше' : 'ниже'} на ${Math.round(Math.abs(res.firstErr))}¢` : ''}`;
    if (k === 'dynamics') return `Крещендо: ${pct}%${res.ratio ? ` (громче в ${res.ratio.toFixed(1)} раза)` : ''}`;
    if (k === 'siren') return `Плавность по траектории: ${pct}%`;
    if (k === 'range') return res.extend != null ? `Новая граница: ${noteName(res.extend)} — запомнил.` : `Удержал ноту: ${pct}%. Граница не изменилась.`;
    return `${pct}%`;
  };

  return (
    <div>
      <div className="block-dots">{Array.from({ length: total }, (_, i) => <span key={i} className={i < idx ? 'done' : i === idx ? 'cur' : ''} />)}</div>
      {ex && <div className="sing-prompt">{ex.prompt}</div>}
      {ex && plan && plan.show.sub && ex.sub && <p className="muted" style={{ margin: '0 0 8px' }}>{ex.sub}</p>}
      <p className="muted" style={{ margin: '0 0 6px', fontSize: 12 }}>Опора {stage}: {STAGE_NAME[stage - 1]}</p>
      <canvas ref={cvRef} className="sing-canvas" />
      {(phase === 'listen' || phase === 'sing') && (
        <div className="mic-meter" title="Уровень микрофона: если полоска не двигается, когда ты поёшь, микрофон тебя не слышит">
          <span>🎤</span>
          <div className="mic-meter-bar"><div className={`mic-meter-fill ${meter.hearing ? 'hearing' : ''}`} style={{ width: `${Math.round(meter.level * 100)}%` }} /></div>
          <span className="muted" style={{ fontSize: 12 }}>{meter.hearing ? 'слышу' : '…'}</span>
        </div>
      )}
      {error && <p className="vocal-error">{error}</p>}
      <div style={{ marginTop: 10 }}>
        {phase === 'ready' && <button className="big-btn primary" onClick={begin} disabled={starting}>{starting ? '🎤 Включаю микрофон…' : '🎤 Спеть'}</button>}
        {phase === 'listen' && <p className="muted">Слушай…</p>}
        {phase === 'sing' && <p style={{ color: '#fff' }}>Пой!</p>}
        {phase === 'result' && (
          <div className="card">
            <div style={{ fontSize: 18, marginBottom: 6 }}>{feedback()}</div>
            {res.noVoice
              ? (
                <>
                  <p className="muted" style={{ margin: '0 0 8px' }}>
                    Проверь: микрофон не закрыт рукой, наушники подключены, Telegram разрешён микрофон; пой чуть громче и ближе.
                    {res.row >= 2 ? ' Если так несколько раз подряд — выйди из упражнения и зайди снова.' : ''}
                  </p>
                  <button className="big-btn primary" style={{ marginBottom: 0 }} onClick={retry}>Ещё раз</button>
                </>
              )
              : <button className="big-btn primary" style={{ marginBottom: 0 }} onClick={next}>{idx + 1 >= total ? 'Завершить блок ›' : 'Дальше ›'}</button>}
          </div>
        )}
      </div>
      {phase === 'ready' && onSkip && <button className="link-btn" onClick={onSkip}>не могу петь сейчас — другое</button>}
    </div>
  );
}
