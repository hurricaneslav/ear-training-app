import { useState, useEffect } from 'react';
import HearRunner from './HearRunner.jsx';
import SingRunner from './SingRunner.jsx';
import { unlockAudioContext } from '../audio/synth.js';
import { warmUp } from '../api.js';
import { ensureStates, peekStates, getNoMic, voiceRange, updateVoiceRange } from '../trainer/store.js';
import { SKILLS, TRACK_NAME, hasHear, hasSing } from '../trainer/skills.js';
import { singFeasible } from '../trainer/material.js';
import { STAGE_NAME } from '../trainer/singPlan.js';

const HEAR_STAGE = ['2 варианта', '4 варианта', '6 вариантов', '8 вариантов, корень меняется', '8 вариантов, без повтора'];

// Свободная практика: любой навык, любая стадия, сколько угодно блоков подряд. Ничего не записывается в прогресс
// (это «потренировать новое / потренировать что хочется»); день занятий при этом идёт в серию.
export default function Practice({ onBack }) {
  const [states, setStates] = useState(peekStates());
  const [error, setError] = useState(false);
  const [modality, setModality] = useState('hear');
  const [openTrack, setOpenTrack] = useState(null);
  const [pick, setPick] = useState(null);      // { skillId, stage }
  const [runKey, setRunKey] = useState(0);
  const [count, setCount] = useState(0);
  const [range, setRange] = useState(voiceRange());
  const noMic = getNoMic();

  useEffect(() => { warmUp(); if (!states) ensureStates().then((s) => { setStates(s); setRange(voiceRange()); }).catch(() => setError(true)); /* eslint-disable-next-line */ }, []);

  if (error) return <div className="screen"><button className="back-btn" onClick={onBack}>‹ Назад</button><p className="vocal-error">Не удалось загрузить данные. Проверь соединение.</p></div>;
  if (!states) return <div className="screen"><button className="back-btn" onClick={onBack}>‹ Назад</button><p className="muted">Загрузка…</p></div>;

  // ---------- запуск ----------
  if (pick && pick.running) {
    const def = SKILLS.find((s) => s.id === pick.skillId);
    const block = { skillId: pick.skillId, stage: pick.stage, modality, title: def.title, role: 'practice' };
    const setStage = (st) => { setPick({ ...pick, stage: Math.max(1, Math.min(5, st)) }); setRunKey((k) => k + 1); };
    return (
      <div className="screen">
        <button className="back-btn" onClick={() => setPick({ ...pick, running: false })}>‹ К выбору</button>
        <h3 style={{ margin: '0 0 4px' }}>{modality === 'sing' ? '🎤' : '🎧'} {def.title}</h3>
        <div className="trainer-head">
          <span className="muted">Практика · блоков: {count} · опора {pick.stage}: {modality === 'hear' ? HEAR_STAGE[pick.stage - 1] : STAGE_NAME[pick.stage - 1]}</span>
        </div>
        <div style={{ marginBottom: 8 }}>
          <button className="pill" onClick={() => setStage(pick.stage - 1)} disabled={pick.stage <= 1}>− опора</button>{' '}
          <button className="pill" onClick={() => setStage(pick.stage + 1)} disabled={pick.stage >= 5}>+ опора</button>
        </div>
        {modality === 'hear'
          ? <HearRunner key={runKey} block={block} states={states} onDone={() => { setCount((c) => c + 1); setRunKey((k) => k + 1); }} />
          : <SingRunner key={runKey} block={block} states={states} range={range}
              onDone={() => { setCount((c) => c + 1); setRunKey((k) => k + 1); }}
              onSkip={() => setPick({ ...pick, running: false })}
              onRangeUpdate={(side, v) => { const r = { ...range }; if (side === 'hi') r.hi = Math.min(v, range.hi + 1); else r.lo = Math.max(v, range.lo - 1); setRange(updateVoiceRange(r)); }} />}
      </div>
    );
  }

  // ---------- выбор ----------
  const can = (s) => (modality === 'hear' ? hasHear(s) : hasSing(s));
  const tracks = Object.keys(TRACK_NAME).map((t) => ({ t, items: SKILLS.filter((s) => s.track === t && can(s)) })).filter((g) => g.items.length);
  const chosen = pick && SKILLS.find((s) => s.id === pick.skillId);
  const start = () => { unlockAudioContext(); setCount(0); setRunKey((k) => k + 1); setPick({ ...pick, running: true }); };

  return (
    <div className="screen">
      <button className="back-btn" onClick={onBack}>‹ Назад</button>
      <h2>Свободная практика</h2>
      <p className="muted" style={{ marginTop: 4 }}>Любой навык и любая опора, сколько хочешь блоков подряд. Прогресс навыков не меняется, но день идёт в серию.</p>
      <div style={{ margin: '10px 0' }}>
        <button className={`pill ${modality === 'hear' ? 'on' : ''}`} onClick={() => { setModality('hear'); setPick(null); }}>🎧 Слух</button>{' '}
        <button className={`pill ${modality === 'sing' ? 'on' : ''}`} onClick={() => { setModality('sing'); setPick(null); }} disabled={noMic}>🎤 Голос</button>
        {noMic && <span className="muted"> — включён режим «без микрофона»</span>}
      </div>
      {tracks.map((g) => (
        <div key={g.t}>
          <button className="card-btn" onClick={() => setOpenTrack(openTrack === g.t ? null : g.t)}>
            <span>{TRACK_NAME[g.t]} <span className="muted">· {g.items.filter((s) => states[s.id] && states[s.id].unlocked).length}/{g.items.length} открыто</span></span>
            <span className="muted">{openTrack === g.t ? '▾' : '›'}</span>
          </button>
          {openTrack === g.t && g.items.map((s) => {
            const sk = states[s.id];
            const unlocked = sk && sk.unlocked;
            const off = modality === 'sing' && !singFeasible(s, range);
            const sel = pick && pick.skillId === s.id;
            return (
              <button key={s.id} className={`skill-pick ${sel ? 'sel' : ''}`} disabled={off}
                onClick={() => setPick({ skillId: s.id, stage: unlocked ? sk.stage : 1 })}>
                <span>{unlocked ? '' : '🔒 '}{s.title}</span>
                <span className="muted">{off ? 'нужен диапазон шире' : unlocked ? `ст.${sk.stage}` : 'не открыт'}</span>
              </button>
            );
          })}
        </div>
      ))}
      {chosen && (
        <div className="card" style={{ marginTop: 12 }}>
          <div>{chosen.title}</div>
          <div className="section-title" style={{ marginTop: 8 }}>Опора</div>
          <div>
            {[1, 2, 3, 4, 5].map((n) => <button key={n} className={`pill ${pick.stage === n ? 'on' : ''}`} onClick={() => setPick({ ...pick, stage: n })}>{n}</button>)}
          </div>
          <p className="muted" style={{ margin: '6px 0' }}>{modality === 'hear' ? HEAR_STAGE[pick.stage - 1] : STAGE_NAME[pick.stage - 1]}</p>
          <button className="big-btn primary" style={{ marginBottom: 0 }} onClick={start}>Начать</button>
        </div>
      )}
    </div>
  );
}
