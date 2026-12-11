import { useState, useEffect, useRef, useMemo } from 'react';
import { playInterval } from '../audio/player.js';
import { unlockAudioContext } from '../audio/synth.js';
import { getInterval } from '../audio/intervals.js';
import { markActivity } from '../streak.js';
import { makeIntervalTrials, buildOptions, canReplay } from '../trainer/intervalTrials.js';

const DIR_TO_PLAY = { up: 'up', down: 'down', harm: 'harmonic' };

// Блок «распознавание интервалов»: 6 попыток. Результаты уходят в навыки по каждому интервалу отдельно.
// Три ошибки подряд — блок упрощается (меньше вариантов), следующие попытки в прогресс не идут.
export default function IntervalBlock({ block, states, onDone }) {
  const trials = useMemo(
    () => makeIntervalTrials({ targetSkillId: block.skillId, states, stage: block.stage }),
    // eslint-disable-next-line
    [],
  );
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState(null);
  const [score, setScore] = useState(0);
  const [simplified, setSimplified] = useState(false);
  const [playing, setPlaying] = useState(false);
  const itemsRef = useRef({});   // skillId → { skillId, results, confusions }
  const streakWrongRef = useRef(0);
  const lockRef = useRef(false);
  const timerRef = useRef(0);

  const trial = trials[idx];
  const stage = simplified ? Math.max(1, block.stage - 1) : block.stage;
  const options = simplified && trial ? buildOptions(trial.intervalId, trials.map((t) => t.intervalId), stage) : trial && trial.options;

  const play = () => {
    if (!trial) return;
    unlockAudioContext();
    setPlaying(true);
    playInterval({ rootMidi: trial.rootMidi, semitones: getInterval(trial.intervalId).semitones, direction: DIR_TO_PLAY[trial.dir] })
      .then((dur) => { timerRef.current = setTimeout(() => setPlaying(false), dur * 1000); })
      .catch(() => setPlaying(false));
  };

  // каждая новая попытка проигрывается сама (звук уже разблокирован тапом «Поехали»)
  useEffect(() => {
    if (!trial) return undefined;
    const t = setTimeout(play, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line
  }, [idx]);
  useEffect(() => () => clearTimeout(timerRef.current), []);

  const answer = (id) => {
    if (lockRef.current || !trial) return;
    lockRef.current = true;
    const ok = id === trial.intervalId;
    setPicked(id);
    if (ok) setScore((s) => s + 1);
    streakWrongRef.current = ok ? 0 : streakWrongRef.current + 1;

    if (trial.recorded && !simplified) {
      const it = itemsRef.current[trial.skillId] || (itemsRef.current[trial.skillId] = { skillId: trial.skillId, results: [], confusions: {} });
      it.results.push(ok ? 1 : 0);
      if (!ok) it.confusions[id] = (it.confusions[id] || 0) + 1;
    }
    markActivity();
    const nowSimplify = !simplified && streakWrongRef.current >= 3;
    if (nowSimplify) setSimplified(true);

    setTimeout(() => {
      if (idx + 1 >= trials.length) {
        onDone(Object.values(itemsRef.current), { score: score + (ok ? 1 : 0), total: trials.length });
        return;
      }
      setIdx(idx + 1);
      setPicked(null);
      lockRef.current = false;
    }, ok ? 800 : 1500);
  };

  if (!trial) return null;
  return (
    <div>
      <div className="block-dots">
        {trials.map((t, i) => <span key={i} className={i < idx ? 'done' : i === idx ? 'cur' : ''} />)}
      </div>
      {simplified && <p className="practice-badge">Упростил: вариантов меньше, эти попытки в прогресс не идут</p>}
      <div className="center-col">
        <button className="play-btn" onClick={play} disabled={!canReplay(stage)}>{playing ? '♪' : '▶'}</button>
        <p className="muted">{canReplay(stage) ? 'Нажми, чтобы послушать ещё раз' : 'Слушаешь один раз — без повтора'}</p>
      </div>
      <div className="section-title">Какой это интервал?</div>
      <div className="interval-answer-grid">
        {options.map((id) => {
          let cls = 'interval-answer-btn';
          if (picked != null) {
            if (id === trial.intervalId) cls += ' correct';
            else if (id === picked) cls += ' wrong';
          }
          return <button key={id} className={cls} disabled={picked != null} onClick={() => answer(id)}>{getInterval(id).short}</button>;
        })}
      </div>
    </div>
  );
}
