import { useState, useEffect, useRef, useMemo } from 'react';
import { ensureAudioRunning, unlockAudioContext, stopAllSounds } from '../audio/synth.js';
import { INSTRUMENTS } from '../audio/instruments.js';
import { midiToFreq } from '../audio/intervals.js';
import { SKILL_BY_ID } from '../trainer/skills.js';
import { hearTrials, canReplay, optionCount } from '../trainer/material.js';
import { markActivity } from '../streak.js';

const INSTR_KEYS = Object.keys(INSTRUMENTS);

// Блок распознавания: 6 попыток «послушай и выбери». Результаты уходят в навыки по каждому элементу отдельно.
// Три ошибки подряд — блок упрощается (меньше вариантов), следующие попытки в прогресс не идут.
export default function HearRunner({ block, states, focus, onDone }) {
  const def = SKILL_BY_ID[block.skillId];
  const trials = useMemo(() => hearTrials(def, block.stage, { states, focus }), []); // eslint-disable-line
  const instrument = INSTRUMENTS[INSTR_KEYS[(block.skillId.length + new Date().getMinutes()) % INSTR_KEYS.length]];
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState(null);
  const [score, setScore] = useState(0);
  const [simplified, setSimplified] = useState(false);
  const [playing, setPlaying] = useState(false);
  const itemsRef = useRef({});
  const wrongRowRef = useRef(0);
  const lockRef = useRef(false);
  const timerRef = useRef(0);
  const trial = trials[idx];
  const stage = simplified ? Math.max(1, block.stage - 1) : block.stage;

  const options = useMemo(() => {
    if (!trial || !simplified) return trial && trial.options;
    const keep = Math.max(2, optionCount(stage));
    const others = trial.options.filter((o) => o.id !== trial.answer).slice(0, keep - 1).map((o) => o.id);
    return trial.options.filter((o) => o.id === trial.answer || others.includes(o.id));
  }, [trial, simplified, stage]);

  const play = async () => {
    if (!trial) return;
    unlockAudioContext(); stopAllSounds();
    setPlaying(true);
    try {
      const ctx = await ensureAudioRunning();
      const t0 = ctx.currentTime + 0.05;
      trial.sounds.forEach((s) => s.midis.forEach((m) => instrument.play(midiToFreq(m), t0 + s.start, s.dur)));
      const end = Math.max(...trial.sounds.map((s) => s.start + s.dur));
      timerRef.current = setTimeout(() => setPlaying(false), end * 1000);
    } catch (e) { setPlaying(false); }
  };

  useEffect(() => {
    if (!trial) return undefined;
    const t = setTimeout(play, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line
  }, [idx]);
  useEffect(() => () => { clearTimeout(timerRef.current); stopAllSounds(); }, []);

  const answer = (id) => {
    if (lockRef.current || !trial) return;
    lockRef.current = true;
    const ok = id === trial.answer;
    setPicked(id);
    if (ok) setScore((s) => s + 1);
    wrongRowRef.current = ok ? 0 : wrongRowRef.current + 1;
    if (trial.recorded && !simplified) {
      const it = itemsRef.current[trial.skillId] || (itemsRef.current[trial.skillId] = { skillId: trial.skillId, results: [], confusions: {} });
      it.results.push(ok ? 1 : 0);
      if (!ok) it.confusions[id] = (it.confusions[id] || 0) + 1;
    }
    markActivity();
    if (!simplified && wrongRowRef.current >= 3) setSimplified(true);
    setTimeout(() => {
      if (idx + 1 >= trials.length) { onDone(Object.values(itemsRef.current), { score: score + (ok ? 1 : 0), total: trials.length }); return; }
      setIdx(idx + 1); setPicked(null); lockRef.current = false;
    }, ok ? 800 : 1500);
  };

  if (!trial) return null;
  const long = options.some((o) => o.label.length > 8);
  return (
    <div>
      <div className="block-dots">{trials.map((t, i) => <span key={i} className={i < idx ? 'done' : i === idx ? 'cur' : ''} />)}</div>
      {simplified && <p className="practice-badge">Упростил: вариантов меньше, эти попытки в прогресс не идут</p>}
      <div className="center-col">
        <button className="play-btn" onClick={play} disabled={!canReplay(stage)}>{playing ? '♪' : '▶'}</button>
        <p className="muted">{canReplay(stage) ? 'Нажми, чтобы послушать ещё раз' : 'Слушаешь один раз — без повтора'}</p>
      </div>
      <div className="section-title">Что это?</div>
      <div className="interval-answer-grid" style={long ? { gridTemplateColumns: '1fr 1fr' } : undefined}>
        {options.map((o) => {
          let cls = 'interval-answer-btn';
          if (picked != null) { if (o.id === trial.answer) cls += ' correct'; else if (o.id === picked) cls += ' wrong'; }
          return <button key={o.id} className={cls} disabled={picked != null} onClick={() => answer(o.id)}>{o.label}</button>;
        })}
      </div>
    </div>
  );
}
