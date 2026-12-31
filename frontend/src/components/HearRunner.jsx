import { useState, useEffect, useRef, useMemo } from 'react';
import { ensureAudioRunning, unlockAudioContext, stopAllSounds, playOnBus, playPerc } from '../audio/synth.js';
import { INSTRUMENTS } from '../audio/instruments.js';
import { midiToFreq } from '../audio/intervals.js';
import { SKILL_BY_ID } from '../trainer/skills.js';
import { hearTrials, canReplay, optionCount } from '../trainer/material.js';
import Keys from './Keys.jsx';
import { getNoMic } from '../trainer/store.js';
import { markActivity } from '../streak.js';

const INSTR_KEYS = Object.keys(INSTRUMENTS);

// Блок распознавания: 6 попыток «послушай и выбери». Результаты уходят в навыки по каждому элементу отдельно.
// Три ошибки подряд — блок упрощается (меньше вариантов), следующие попытки в прогресс не идут.
export default function HearRunner({ block, states, focus, onDone, makeTrials, onAnswer }) {
  const def = SKILL_BY_ID[block.skillId];
  const trials = useMemo(() => makeTrials ? makeTrials() : hearTrials(def, block.stage, { states, focus }), []); // eslint-disable-line
  const instrument = INSTRUMENTS[INSTR_KEYS[(block.skillId.length + new Date().getMinutes()) % INSTR_KEYS.length]];
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState(null);
  const [score, setScore] = useState(0);
  const [simplified, setSimplified] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [seq, setSeq] = useState([]); // ответ по порядку (прогрессии, бас)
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

  const play = async (list) => {
    const snd = Array.isArray(list) ? list : trial && trial.sounds;
    if (!snd) return;
    unlockAudioContext(); stopAllSounds();
    setPlaying(true);
    clearTimeout(timerRef.current);
    try {
      const ctx = await ensureAudioRunning();
      const t0 = ctx.currentTime + 0.05;
      const inst = trial.resolve || trial.seq ? INSTRUMENTS.piano : instrument; // каденция — всегда пианино
      snd.forEach((s) => {
        if (s.perc) { playPerc(s.perc, t0 + s.start); return; }
        // чем больше нот разом, тем тише каждая — аккорд не громче одиночной ноты в разы
        playOnBus(Math.min(1, 1.2 / s.midis.length), () => s.midis.forEach((m) => (s.inst ? INSTRUMENTS[s.inst] : inst).play(midiToFreq(m), t0 + s.start, s.dur)));
      });
      const end = Math.max(...snd.map((s) => s.start + s.dur));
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
    let given = null;
    if (trial.seq) { given = [...seq, id]; setSeq(given); if (given.length < trial.seq.length) return; }
    lockRef.current = true;
    const right = given ? given.filter((x, i) => x === trial.seq[i]).length : 0;
    const ok = given ? right === given.length : id === trial.answer;
    const value = given ? right / given.length : ok ? 1 : 0;
    setPicked(id);
    if (trial.resolve) play(trial.resolve);
    if (ok) setScore((s) => s + 1);
    wrongRowRef.current = ok ? 0 : wrongRowRef.current + 1;
    if (trial.recorded && !simplified) {
      const it = itemsRef.current[trial.skillId] || (itemsRef.current[trial.skillId] = { skillId: trial.skillId, results: [], confusions: {}, fast: getNoMic() || !(SKILL_BY_ID[trial.skillId] && SKILL_BY_ID[trial.skillId].modalities.includes('sing')) });
      it.results.push(value);
      if (!ok && !given) it.confusions[id] = (it.confusions[id] || 0) + 1;
    }
    markActivity();
    if (onAnswer) onAnswer(given ? trial.seq.join('–') : trial.options.find((o) => o.id === trial.answer).label, given ? given.join('–') : trial.options.find((o) => o.id === id).label, ok);
    if (!trial.seq && !makeTrials && !simplified && wrongRowRef.current >= 3) setSimplified(true);
  };

  // дальше — только по кнопке: сначала разбор
  const next = () => {
    stopAllSounds(); clearTimeout(timerRef.current); setPlaying(false);
    if (idx + 1 >= trials.length) { onDone(Object.values(itemsRef.current), { score, total: trials.length }); return; }
    setIdx(idx + 1); setPicked(null); setSeq([]); lockRef.current = false;
  };

  if (!trial) return null;
  const hints = stage <= 2;
  const long = options.some((o) => o.label.length > 8 || (hints && o.hint && o.hint.length > 8));
  const right = options.find((o) => o.id === trial.answer);
  const mine = picked != null && picked !== trial.answer ? options.find((o) => o.id === picked) : null;
  const review = (o, other, title) => (
    <div className="card review">
      <div className="review-head">
        <span>{title}: <b>{o.label}</b></span>
        <button className="pill" onClick={() => play(o.sounds)}>▶</button>
      </div>
      {o.hint && <div className="muted">{o.hint}</div>}
      <Keys keys={o.keys} other={other && other.keys} />
    </div>
  );
  return (
    <div>
      <div className="block-dots">{trials.map((t, i) => <span key={i} className={i < idx ? 'done' : i === idx ? 'cur' : ''} />)}</div>
      {simplified && <p className="practice-badge">Упростил: вариантов меньше, эти попытки в прогресс не идут</p>}
      <div className="center-col">
        <button className="play-btn" onClick={play} disabled={!canReplay(stage) && !trial.seq}>{playing ? '♪' : '▶'}</button>
        <p className="muted">{canReplay(stage) ? 'Нажми, чтобы послушать ещё раз' : 'Слушаешь один раз — без повтора'}</p>
      </div>
      <div className="section-title">{trial.seq ? (trial.prompt || 'Аккорды по порядку (первый дан)') : 'Что это?'}</div>
      {trial.seq && (
        <div className="seq-row">
          {(trial.first ? [trial.first, ...trial.seq] : trial.seq).map((x, i) => {
            const given = trial.first ? i - 1 : i;
            const v = given < 0 ? trial.first : seq[given];
            const cls = picked != null && given >= 0 ? (v === x ? 'correct' : 'wrong') : '';
            return <span key={i} className={cls}>{v || '?'}</span>;
          })}
          <button className="pill" disabled={!seq.length || picked != null} onClick={() => setSeq(seq.slice(0, -1))}>⌫</button>
        </div>
      )}
      <div className="interval-answer-grid" style={long ? { gridTemplateColumns: '1fr 1fr' } : undefined}>
        {options.map((o) => {
          let cls = 'interval-answer-btn';
          if (picked != null && !trial.seq) { if (o.id === trial.answer) cls += ' correct'; else if (o.id === picked) cls += ' wrong'; }
          return <button key={o.id} className={cls} disabled={picked != null} onClick={() => answer(o.id)}>{o.label}{hints && o.hint && <small>{o.hint}</small>}</button>;
        })}
      </div>
      {picked != null && (
        <>
          <button className="big-btn primary" onClick={next}>{idx + 1 >= trials.length ? 'Завершить блок ›' : 'Дальше ›'}</button>
          {!trial.seq && review(right, mine, mine ? 'Верный ответ' : 'Верно')}
          {!trial.seq && mine && review(mine, right, 'Твой ответ')}
          {trial.seq && (
            <div className="card review">
              <button className="pill" onClick={() => play(trial.sounds)}>▶ как было</button>{' '}
              {seq.some((x, i) => x !== trial.seq[i]) && <button className="pill" onClick={() => play(trial.playIds(seq))}>▶ твой вариант</button>}
              {seq.some((x, i) => x !== trial.seq[i]) && <div style={{ marginTop: 8 }}>Верно: <b>{(trial.first ? [trial.first, ...trial.seq] : trial.seq).join('   ')}</b></div>}
              {trial.chords.map((c, i) => (
                <div key={i} style={{ marginTop: 10 }}>
                  <div className="review-head">
                    <span><b>{c.label}</b>{i > 0 && seq[i - 1] !== trial.seq[i - 1] ? ` · ты: ${seq[i - 1]}` : ''}</span>
                    <button className="pill" onClick={() => play(c.sounds)}>▶</button>
                  </div>
                  {c.keys && <Keys keys={c.keys} />}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
