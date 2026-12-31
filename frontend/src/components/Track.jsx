import { useState, useEffect } from 'react';
import { ensureAudioRunning, unlockAudioContext, stopAllSounds, playOnBus, playPerc } from '../audio/synth.js';
import { INSTRUMENTS } from '../audio/instruments.js';
import { midiToFreq } from '../audio/intervals.js';
import { markActivity } from '../streak.js';
import { DEG_LABEL } from '../trainer/theory.js';
import { makeLoop, ROMAN, MODE_RU, degLabel } from '../trainer/track.js';

const NOTES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const TITLE = { tonic: 'Где дом? Найди тонику и лад', bass: 'Бас: первая нота каждого такта', chords: 'Аккорды по тактам', melody: 'Мелодия: первая нота каждого такта' };
const LAYER = { bass: 'только бас', chords: 'только аккорды', melody: 'только мелодия' };
const VOL = { bass: 0.8, chords: 0.22, melody: 0.55 };
const readStats = () => { try { return JSON.parse(localStorage.getItem('track_stats')) || {}; } catch (e) { return {}; } };

export default function Track({ tonicOnly, onBack }) {
  const [level, setLevel] = useState(1);
  const [loop, setLoop] = useState(null);
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState([]);
  const [note, setNote] = useState(null);
  const [mode, setMode] = useState(null);
  const [checked, setChecked] = useState(false);
  const [stats, setStats] = useState(readStats);
  useEffect(() => () => stopAllSounds(), []);

  const steps = tonicOnly ? ['tonic'] : level === 1 ? ['tonic', 'bass', 'melody'] : ['tonic', 'bass', 'chords', 'melody'];
  const cur = steps[step];

  const audio = async (fn) => { unlockAudioContext(); const ctx = await ensureAudioRunning(); fn(ctx.currentTime + 0.05); };
  const play = (only, l = loop, drone = false) => audio((t0) => {
    stopAllSounds();
    [0, 1].forEach((rep) => l.events.filter((e) => !only || e.layer === only).forEach((e) => {
      const at = t0 + rep * l.length + e.at;
      if (e.perc) playPerc(e.perc, at);
      else playOnBus(VOL[e.layer], () => INSTRUMENTS[e.inst].play(midiToFreq(e.midi), at, e.dur));
    }));
    // тоника гудит поверх трека: услышать, как всё к ней тянется
    if (drone) playOnBus(0.6, () => [...Array(Math.ceil((2 * l.length) / 2))].forEach((_, i) => INSTRUMENTS.piano.play(midiToFreq(l.T), t0 + i * 2, 2)));
  });
  const reset = () => { setPicked([]); setNote(null); setMode(null); setChecked(false); };
  const fresh = () => { const l = makeLoop(level, Math.random, loop); stopAllSounds(); setLoop(l); setStep(0); reset(); play(null, l); };

  const check = () => {
    const ok = cur === 'tonic' ? [note === loop.T % 12 && mode === loop.mode] : loop.answers[cur].map((d, i) => picked[i] === d);
    const [a, n] = stats[cur] || [0, 0];
    const next = { ...stats, [cur]: [a + ok.filter(Boolean).length, n + ok.length] };
    setStats(next); setChecked(true); markActivity();
    try { localStorage.setItem('track_stats', JSON.stringify(next)); } catch (e) { /* не страшно */ }
  };
  const chip = (on, label, click, key, off) => <button key={key ?? label} className={`pill ${on ? 'on' : ''}`} style={{ margin: '0 6px 6px 0' }} disabled={off} onClick={click}>{label}</button>;
  const name = (d) => (cur === 'chords' ? ROMAN[loop.mode][d] : degLabel(loop.mode, d));

  return (
    <div className="screen">
      <button className="back-btn" onClick={() => { stopAllSounds(); onBack(); }}>‹ Назад</button>
      <h2>{tonicOnly ? '🎯 Найди тонику' : '🎛 Трек'}</h2>
      <div>{[[1, 'уровень 1'], [2, 'уровень 2'], [3, 'уровень 3'], [4, '8 тактов']].map(([v, t]) => chip(level === v, t, () => { stopAllSounds(); setLevel(v); setLoop(null); }, v))}</div>
      {!loop ? (
        <>
          <p className="muted">Играет {level === 4 ? 8 : 4} тактов два раза, тональность не объявляется. {tonicOnly ? '' : 'После тоники идут следующие шаги: бас, аккорды, мелодия.'} {level === 3 ? 'Слои отдельно не слушаются.' : 'Слой можно послушать отдельно.'}</p>
          <button className="big-btn primary" onClick={fresh}>Начать</button>
          {Object.entries(stats).map(([k, [a, n]]) => <div key={k} className="vocal-hist"><span>{TITLE[k].split(':')[0]}</span><span className="muted">{Math.round((100 * a) / n)}% из {n}</span></div>)}
        </>
      ) : (
        <>
          {!tonicOnly && <p className="muted">{steps.map((k, i) => <span key={k}>{i ? ' → ' : ''}{i === step ? <b>{k === 'tonic' ? 'тоника' : k === 'bass' ? 'бас' : k === 'chords' ? 'аккорды' : 'мелодия'}</b> : k === 'tonic' ? 'тоника' : k === 'bass' ? 'бас' : k === 'chords' ? 'аккорды' : 'мелодия'}</span>)}</p>}
          <div className="section-title">{TITLE[cur]}</div>
          {cur !== 'tonic' && <p className="muted">Тоника {NOTES[loop.T % 12]}, {MODE_RU[loop.mode]}</p>}
          <div>
            {chip(false, '▶ весь трек', () => play(null))}
            {level < 3 && LAYER[cur] && chip(false, '▶ ' + LAYER[cur], () => play(cur))}
            {chip(false, '■', stopAllSounds)}
          </div>
          {cur === 'tonic' ? (
            <>
              <div>{NOTES.map((n, i) => chip(note === i, n, () => { setNote(i); audio((t) => INSTRUMENTS.piano.play(midiToFreq(48 + i), t, 1)); }, n))}</div>
              <div style={{ marginTop: 8 }}>{Object.keys(MODE_RU).filter((m) => level >= 3 || m === 'major' || m === 'minor').map((m) => chip(mode === m, MODE_RU[m], () => setMode(m), m))}</div>
              {checked && <p>Верно: <b>{NOTES[loop.T % 12]} {MODE_RU[loop.mode]}</b> {note === loop.T % 12 && mode === loop.mode ? '✓' : ''}{note !== loop.T % 12 ? ` · твоя нота — ступень ${DEG_LABEL[(note - loop.T + 120) % 12]} от тоники` : ''}</p>}
              {checked && <button className="pill" onClick={() => play(null, loop, true)}>▶ трек с тоникой</button>}
            </>
          ) : (
            <>
              <div className="seq-row" style={{ flexWrap: 'wrap' }}>
                {loop.answers[cur].map((_, i) => <span key={i} style={{ flex: '1 0 20%' }} className={checked ? (picked[i] === loop.answers[cur][i] ? 'correct' : 'wrong') : ''}>{picked[i] == null ? '?' : name(picked[i])}</span>)}
                <button className="pill" disabled={checked || !picked.length} onClick={() => setPicked(picked.slice(0, -1))}>⌫</button>
              </div>
              <div>{[0, 1, 2, 3, 4, 5, 6].map((d) => chip(false, name(d), () => setPicked([...picked, d]), d, checked || picked.length >= loop.bars))}</div>
              {checked && <p>Верно: <b>{loop.answers[cur].map(name).join('   ')}</b></p>}
            </>
          )}
          {!checked
            ? <button className="big-btn primary" disabled={cur === 'tonic' ? note == null || !mode : picked.length < loop.bars} onClick={check}>Проверить</button>
            : step + 1 < steps.length
              ? <button className="big-btn primary" onClick={() => { setStep(step + 1); reset(); }}>Дальше ›</button>
              : <button className="big-btn primary" onClick={fresh}>Новый трек ›</button>}
        </>
      )}
    </div>
  );
}
