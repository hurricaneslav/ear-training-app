import { useState, useRef, useEffect } from 'react';
import Keys from './Keys.jsx';
import MicSetup from './MicSetup.jsx';
import { ensureAudioRunning, unlockAudioContext, stopAllSounds, playOnBus, playPerc } from '../audio/synth.js';
import { INSTRUMENTS } from '../audio/instruments.js';
import { midiToFreq } from '../audio/intervals.js';
import { midiName } from '../audio/pitch.js';
import { getMicDevice } from '../audio/mic.js';
import { decodeToMono16k, trackPitch, framesToNotes } from '../audio/transcribe.js';
import { degName } from '../trainer/theory.js';
import { LEVELS, makePhrase, compare } from '../trainer/phrase.js';
import { markActivity } from '../streak.js';

const INST = { bass: '🎸 Бас', piano: '🎹 Пианино', guitar: '🪕 Гитара' };
const MODE = { major: 'мажор', minor: 'минор', dorian: 'дорийский', mixolydian: 'миксолидийский' };
const load = () => { try { return JSON.parse(localStorage.getItem('inst_progress')) || {}; } catch (e) { return {}; } };
const setupStub = { info: () => 'с аудиокартой: список входов появится после первой записи, потом выбери её здесь', closeStream() {} };

export default function InstrumentPractice({ onBack }) {
  const [inst, setInst] = useState('bass');
  const [prog, setProg] = useState(load);
  const [level, setLevel] = useState(null);
  const [ph, setPh] = useState(null);
  const [state, setState] = useState('task'); // task | count | rec | busy | result
  const [listens, setListens] = useState(0);
  const [res, setRes] = useState(null);
  const [hint, setHint] = useState({});
  const [error, setError] = useState('');
  const started = useRef(null);
  const rec = useRef(null);
  const timer = useRef(null);
  const me = prog[inst] || { max: 1, hist: [] };
  const lv = Math.min(level || me.max, me.max);
  const L = LEVELS[lv - 1];
  const drop = () => { clearTimeout(timer.current); const r = rec.current; rec.current = null; if (r) { r.mr.onstop = null; try { r.mr.stop(); } catch (e) { /* уже стоит */ } r.stream.getTracks().forEach((t) => t.stop()); } stopAllSounds(); };
  useEffect(() => drop, []);

  const play = async ({ slow, solo, first } = {}) => {
    unlockAudioContext(); stopAllSounds();
    const ctx = await ensureAudioRunning();
    const t0 = ctx.currentTime + 0.1, beat = 60 / ph.bpm / (slow ? 0.7 : 1);
    const ins = INSTRUMENTS[inst];
    (first ? ph.notes.slice(0, 1) : ph.notes).forEach((n) => ins.play(midiToFreq(n.midi), t0 + n.at * beat, Math.max(0.2, n.beats * beat * 0.95)));
    if (solo || first) return;
    const total = Math.ceil(ph.beats);
    if (L.drums) for (let b = 0; b < total; b += 0.5) { playPerc('hat', t0 + b * beat); if (b % 2 === 0) playPerc('pulse', t0 + b * beat); if (b % 2 === 1) playPerc('hit', t0 + b * beat); }
    if (L.chords) for (let bar = 0; bar * 4 < total; bar++) playOnBus(0.15, () => ph.chords[bar % 4].forEach((m) => INSTRUMENTS.piano.play(midiToFreq(m), t0 + bar * 4 * beat, 4 * beat)));
  };
  const listen = () => { if (!started.current) started.current = Date.now(); setListens(listens + 1); play(); };
  const fresh = (l = lv) => { drop(); setPh(makePhrase(l, inst)); setState('task'); setListens(0); setRes(null); setHint({}); setError(''); started.current = null; };

  const finish = (ok, extra) => {
    const secs = extra.secs;
    if (ph.seen) { setRes({ ...extra, ok }); setState('result'); return; }
    ph.seen = true;
    const hist = [...me.hist, { l: lv, ok, secs }].slice(-60);
    const last = hist.filter((h) => h.l === lv).slice(-4);
    const up = lv === me.max && me.max < LEVELS.length && last.filter((h) => h.ok).length >= 3;
    const next = { ...prog, [inst]: { max: up ? me.max + 1 : me.max, hist } };
    setProg(next); markActivity();
    try { localStorage.setItem('inst_progress', JSON.stringify(next)); } catch (e) { /* не страшно */ }
    setLevel(lv);
    setRes({ ...extra, ok, up, base: me }); setState('result');
  };
  const secsNow = () => (started.current ? Math.round((Date.now() - started.current) / 1000) : 0);

  // счёт четыре удара, дальше тишина и запись (клики в микрофон не попадают)
  const record = async () => {
    drop(); setError('');
    const secs = secsNow();
    try {
      const base = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
      const id = getMicDevice();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: id ? { ...base, deviceId: { ideal: id } } : base });
      unlockAudioContext();
      const ctx = await ensureAudioRunning();
      const beat = 60 / ph.bpm, t0 = ctx.currentTime + 0.3;
      for (let i = 0; i < 4; i++) playPerc('count', t0 + i * beat);
      const mr = new MediaRecorder(stream), chunks = [];
      mr.ondataavailable = (e) => chunks.push(e.data);
      mr.start();
      const began = ctx.currentTime;
      rec.current = { mr, stream };
      setState('count');
      setTimeout(() => setState((s) => (s === 'count' ? 'rec' : s)), (t0 + 3.6 * beat - began) * 1000);
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop()); rec.current = null;
        setState('busy');
        try {
          const all = await decodeToMono16k(await new Blob(chunks, { type: mr.mimeType }).arrayBuffer());
          const samples = all.samples || all;
          const cut = samples.subarray(Math.max(0, Math.round((t0 + 4 * beat - began - 0.15) * 16000)));
          const p = await trackPitch(cut, 16000, { win: 2048, minHz: 35, maxHz: 1100 });
          const played = framesToNotes(p.midi, p.hopSec, { offsetSec: p.offsetSec, rms: p.rms, lo: 24 });
          const c = compare(ph, played);
          finish(c.acc >= 0.8, { ...c, played, secs });
        } catch (e) { setError('Не получилось разобрать запись. Попробуй ещё раз.'); setState('task'); }
      };
      timer.current = setTimeout(() => mr.state === 'recording' && mr.stop(), (t0 + (4 + ph.beats * 1.6 + 1) * beat - began) * 1000);
    } catch (e) { setError('Нет доступа к микрофону.'); setState('task'); }
  };

  const back = <button className="back-btn" onClick={() => { drop(); if (ph) setPh(null); else onBack(); }}>‹ Назад</button>;
  const pill = (on, text, click, off) => <button key={text} className={`pill ${on ? 'on' : ''}`} style={{ margin: '0 6px 6px 0' }} onClick={click} disabled={off}>{text}</button>;

  if (!ph) {
    const times = me.hist.filter((h) => h.ok && h.l === lv && h.secs).map((h) => h.secs).slice(-10);
    return (
      <div className="screen">
        {back}
        <h2>Практика на инструменте</h2>
        <div>{Object.entries(INST).map(([k, t]) => pill(inst === k, t, () => { setInst(k); setLevel(null); }))}</div>
        <div>{LEVELS.map((x, i) => pill(lv === i + 1, i < me.max ? `${i + 1}` : `🔒 ${i + 1}`, () => setLevel(i + 1), i >= me.max))}</div>
        <p className="muted">Уровень {lv}: {L.name}. Следующий открывается после 3 верных из 4 последних.</p>
        {times.length > 0 && <p className="muted">Среднее время подбора на уровне: {Math.round(times.reduce((a, b) => a + b, 0) / times.length)} с</p>}
        <MicSetup mic={setupStub} />
        <button className="big-btn primary" onClick={() => fresh()}>Начать</button>
      </div>
    );
  }

  const label = (m) => `${midiName(m).replace(/-?\d+$/, '')} (${degName(m - ph.T, ph.mode)})`;
  const busy = state === 'count' || state === 'rec' || state === 'busy';
  return (
    <div className="screen">
      {back}
      <h3>{INST[inst]} · уровень {lv}</h3>
      {(L.key || hint.key) && <p className="muted">Тональность: {midiName(ph.T).replace(/-?\d+$/, '')} {MODE[ph.mode]}</p>}
      {state === 'task' && (
        <>
          <button className="big-btn primary" onClick={listen} disabled={listens >= L.listens}>▶ Послушать {L.listens < 99 ? `(осталось ${L.listens - listens})` : ''}</button>
          <p className="muted">Сначала спой про себя или вслух, потом найди на инструменте.</p>
          <div>
            {pill(false, 'первая нота', () => play({ first: true }))}
            {!L.key && pill(!!hint.key, 'тональность', () => setHint({ ...hint, key: true }))}
            {pill(false, 'медленнее', () => play({ slow: true }))}
            {L.drums && pill(false, 'только партия', () => play({ solo: true }))}
          </div>
          <button className="big-btn" onClick={record} disabled={!listens}>Играю: запись после счёта</button>
          <button className="big-btn" onClick={() => { stopAllSounds(); setRes({ self: true, secs: secsNow() }); setState('result'); }} disabled={!listens}>Проверить самому, без микрофона</button>
        </>
      )}
      {state === 'count' && <p>Считаю: раз, два, три, четыре…</p>}
      {state === 'rec' && <><p>● Играй</p><button className="big-btn primary" onClick={() => rec.current && rec.current.mr.stop()}>Сыграл</button></>}
      {state === 'busy' && <p className="muted">Разбираю запись…</p>}
      {state === 'result' && res && (
        <div className="card review">
          {!res.self && <p><b>Ноты {Math.round(res.acc * 100)}%</b>{res.rhythm != null ? ` · ритм ${Math.round(res.rhythm * 100)}%` : ''} · подбор {res.secs} с{res.up ? ' · открыт новый уровень!' : ''}</p>}
          <div>{ph.notes.map((n, i) => <span key={i} style={{ marginRight: 10, color: res.self ? undefined : res.hit.has(i) ? '#22c55e' : '#ef4444' }}>{label(n.midi)}</span>)}</div>
          {!res.self && <p className="muted">Услышано: {res.played.length ? res.played.map((n) => label(n.midi)).join(' ') : 'ничего — проверь вход в «Микрофон и наушники»'}</p>}
          <Keys keys={ph.notes.map((n) => ({ m: n.midi, t: degName(n.midi - ph.T, ph.mode) }))} />
          {pill(false, '▶ партия', () => play())}
          {res.self && res.ok === undefined && <>{pill(false, '✓ сыграл верно', () => finish(true, res))}{pill(false, '✗ ошибся', () => finish(false, res))}</>}
          {!res.self && !res.ok && pill(false, 'я сыграл верно', () => {
            const hist = [...prog[inst].hist]; hist[hist.length - 1] = { ...hist[hist.length - 1], ok: true };
            const next = { ...prog, [inst]: { ...prog[inst], hist } };
            setProg(next); localStorage.setItem('inst_progress', JSON.stringify(next)); setRes({ ...res, ok: true });
          })}
        </div>
      )}
      {error && <p className="vocal-error">{error}</p>}
      {!busy && <><button className="big-btn" onClick={() => { drop(); setState('task'); setRes(null); }}>Ту же ещё раз</button><button className="big-btn" onClick={() => fresh()}>Новая партия ›</button></>}
    </div>
  );
}
