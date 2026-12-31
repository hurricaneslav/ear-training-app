import { useState, useEffect, useRef } from 'react';
import HearRunner from './HearRunner.jsx';
import Track from './Track.jsx';
import SingRunner from './SingRunner.jsx';
import { unlockAudioContext } from '../audio/synth.js';
import { warmUp } from '../api.js';
import { ensureStates, peekStates, getNoMic, voiceRange, updateVoiceRange } from '../trainer/store.js';
import { SKILLS, SKILL_BY_ID } from '../trainer/skills.js';
import { singFeasible, mixTrials } from '../trainer/material.js';
import { A_ORDER, IV, DIR_NAME, DEGREES, DEG_LABEL, CTX_NAME, MODES, CHORDS } from '../trainer/theory.js';
import { STAGE_NAME } from '../trainer/singPlan.js';

// Свободная практика по разделам: выбираешь раздел, по умолчанию берётся всё открытое, дальше бесконечный микс.
// Прогресс навыков не меняется, день идёт в серию.
const SECTIONS = { deg: 'Функциональный слух', prog: 'Прогрессии', bass: 'Бас', dict: 'Диктант', rhythm: 'Ритм', int: 'Интервалы', mode: 'Лады и гаммы', chord: 'Аккорды', D: 'Фразы', E: 'Гармония', F: 'Голос: моторика' };
const VOICE_ONLY = ['D', 'E', 'F'];
const HEAR_ONLY = ['prog', 'bass', 'dict', 'rhythm'];

// элементы раздела: { key, label, ids: [навыки], v: значение варианта ответа }
function itemsOf(sec, f, modality) {
  let list;
  if (sec === 'int') list = A_ORDER.map((iv) => ({ key: iv, label: IV[iv].name, v: iv, ids: f.dirs.map((d) => `A:interval:${iv}:${d}`) }));
  else if (sec === 'deg') list = Object.entries(DEGREES[f.ctx]).map(([d, s]) => ({ key: `${f.ctx}${d}`, label: DEG_LABEL[s], v: s, ids: [`B:degree:${d}:${f.ctx}`] }));
  else if (sec === 'mode') list = Object.keys(MODES).map((m) => ({ key: m, label: MODES[m].name, v: m, ids: [`B:mode:${m}`] }));
  else if (sec === 'chord' && f.kind !== 'deg') list = Object.keys(CHORDS).map((t) => ({ key: `${t}${f.kind}`, label: CHORDS[t].name, v: t, ids: [`C:chord:${t}:${f.kind}`] }));
  else if (HEAR_ONLY.includes(sec)) list = SKILLS.filter((s) => s.family === 'prog' && s.params.kind === sec).map((s) => ({ key: s.id, label: s.title, ids: [s.id] }));
  else list = SKILLS.filter((s) => (sec === 'chord' ? s.family === 'chordDeg' : s.track === sec)).map((s) => ({ key: s.id, label: s.title, ids: [s.id] }));
  return list.map((it) => ({ ...it, ids: it.ids.filter((id) => SKILL_BY_ID[id] && SKILL_BY_ID[id].modalities.includes(modality)) })).filter((it) => it.ids.length);
}

export default function Practice({ onBack }) {
  const [states, setStates] = useState(peekStates());
  const [error, setError] = useState(false);
  const [modality, setModality] = useState('hear');
  const [sec, setSec] = useState(null);
  const [f, setF] = useState({ dirs: ['up'], ctx: 'major', kind: 'root' });
  const [off, setOff] = useState(null);        // null — по умолчанию (открытое), иначе Set снятых
  const [opt, setOpt] = useState({ hints: true, oneKey: false, wide: false, stage: 1, level: 1 });
  const [phase, setPhase] = useState('setup'); // setup | run | done
  const [run, setRun] = useState({ key: 0, skillId: null });
  const [range, setRange] = useState(voiceRange());
  const stats = useRef({ total: 0, ok: 0, miss: {} });
  const root = useRef(null);
  const noMic = getNoMic();

  useEffect(() => { warmUp(); if (!states) ensureStates().then((s) => { setStates(s); setRange(voiceRange()); }).catch(() => setError(true)); /* eslint-disable-next-line */ }, []);

  const back = (to, text = '‹ Назад') => <button className="back-btn" onClick={to}>{text}</button>;
  if (error || !states) return <div className="screen">{back(onBack)}<p className={error ? 'vocal-error' : 'muted'}>{error ? 'Не удалось загрузить данные. Проверь соединение.' : 'Загрузка…'}</p></div>;

  const items = sec && sec !== 'tonic' && sec !== 'track' ? itemsOf(sec, f, modality).filter((it) => modality === 'hear' || it.ids.some((id) => singFeasible(SKILL_BY_ID[id], range))) : [];
  const isOpen = (it) => it.ids.some((id) => states[id] && states[id].unlocked);
  const fewOpen = items.filter(isOpen).length < 2;
  const skipped = off || new Set(items.filter((it) => !fewOpen && !isOpen(it)).map((it) => it.key));
  const chosen = items.filter((it) => !skipped.has(it.key));
  const ids = chosen.flatMap((it) => it.ids).filter((id) => modality === 'hear' || singFeasible(SKILL_BY_ID[id], range));
  const need = modality === 'hear' && sec !== null && !(sec === 'chord' && f.kind === 'inv') && !HEAR_ONLY.includes(sec) ? 2 : 1;

  const pickSkill = (prev) => { const pool = ids.length > 1 ? ids.filter((id) => id !== prev) : ids; return pool[Math.floor(Math.random() * pool.length)]; };
  const nextBlock = () => setRun((r) => ({ key: r.key + 1, skillId: pickSkill(r.skillId) }));
  const start = () => {
    unlockAudioContext();
    stats.current = { total: 0, ok: 0, miss: {} };
    root.current = opt.oneKey ? 48 + Math.floor(Math.random() * 9) : null;
    nextBlock(); setPhase('run');
  };
  const onAnswer = (right, mine, ok) => {
    const s = stats.current;
    s.total += 1;
    if (ok) s.ok += 1; else { const k = `${right} → ${mine}`; s.miss[k] = (s.miss[k] || 0) + 1; }
  };

  if (phase === 'run') {
    return (
      <div className="screen">
        {back(() => setPhase(modality === 'hear' && stats.current.total ? 'done' : 'setup'), '‹ Закончить')}
        <h3 style={{ margin: '0 0 8px' }}>{modality === 'sing' ? `🎤 ${SKILL_BY_ID[run.skillId].title}` : `🎧 ${SECTIONS[sec]}`}</h3>
        {modality === 'hear'
          ? <HearRunner key={run.key} block={{ skillId: 'mix', stage: opt.hints ? 2 : 3 }} states={states} onAnswer={onAnswer} onDone={nextBlock}
              makeTrials={() => mixTrials(ids.map((id) => SKILL_BY_ID[id]), { stage: HEAR_ONLY.includes(sec) ? opt.level : opt.hints ? 2 : 3, only: sec === 'chord' && f.kind === 'inv' ? null : chosen.map((it) => it.v), root: root.current, wide: opt.wide })} />
          : <SingRunner key={run.key} block={{ skillId: run.skillId, stage: opt.stage, modality, role: 'practice' }} states={states} range={range}
              onDone={nextBlock} onSkip={nextBlock}
              onRangeUpdate={(side, v) => { const r = { ...range }; if (side === 'hi') r.hi = Math.min(v, range.hi + 1); else r.lo = Math.max(v, range.lo - 1); setRange(updateVoiceRange(r)); }} />}
      </div>
    );
  }

  if (phase === 'done') {
    const s = stats.current;
    return (
      <div className="screen">
        <h2>{s.ok} из {s.total}</h2>
        <div className="section-title">Что путал (верный → твой ответ)</div>
        {Object.entries(s.miss).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => <div key={k} className="vocal-hist"><span>{k}</span><span className="muted">×{n}</span></div>)}
        {!Object.keys(s.miss).length && <p className="muted">Ошибок нет.</p>}
        <button className="big-btn primary" onClick={start}>Ещё раз</button>
        <button className="big-btn" onClick={() => setPhase('setup')}>К настройке</button>
      </div>
    );
  }

  const chip = (on, label, click, key) => <button key={key || label} className={`pill ${on ? 'on' : ''}`} style={{ margin: '0 6px 6px 0' }} onClick={click}>{label}</button>;
  const filter = (patch) => { setF({ ...f, ...patch }); setOff(null); };
  const toggle = (key) => { const n = new Set(skipped); if (n.has(key)) n.delete(key); else n.add(key); setOff(n); };

  if (sec === 'tonic' || sec === 'track') return <Track key={sec} tonicOnly={sec === 'tonic'} onBack={() => setSec(null)} />;

  if (!sec) {
    return (
      <div className="screen">
        {back(onBack)}
        <h2>Свободная практика</h2>
        <p className="muted" style={{ margin: '4px 0 10px' }}>Целый раздел одним миксом. Прогресс навыков не меняется, день идёт в серию.</p>
        <div>
          {chip(modality === 'hear', '🎧 Слух', () => setModality('hear'))}
          {!noMic && chip(modality === 'sing', '🎤 Голос', () => setModality('sing'))}
        </div>
        {[['tonic', '🎯 Найди тонику'], ['track', '🎛 Трек: тоника, бас, аккорды, мелодия']].map(([k, name]) => (
          <button key={k} className="card-btn" onClick={() => setSec(k)}><span>{name}</span><span className="muted">›</span></button>
        ))}
        {Object.entries(SECTIONS).filter(([k]) => (modality === 'sing' ? !HEAR_ONLY.includes(k) : !VOICE_ONLY.includes(k))).map(([k, name]) => (
          <button key={k} className="card-btn" onClick={() => { setSec(k); setOff(HEAR_ONLY.includes(k) ? new Set(SKILLS.filter((s) => s.params && s.params.kind === k && s.params.level > 1).map((s) => s.id)) : null); setOpt((o) => ({ ...o, oneKey: k === 'deg' })); setF((x) => ({ ...x, kind: 'root' })); }}><span>{name}</span><span className="muted">›</span></button>
        ))}
      </div>
    );
  }

  return (
    <div className="screen">
      {back(() => setSec(null), '‹ Разделы')}
      <h2>{modality === 'sing' ? '🎤' : '🎧'} {SECTIONS[sec]}</h2>
      {sec === 'int' && <div>{(modality === 'hear' ? ['up', 'down', 'harm'] : ['up', 'down']).map((d) => chip(f.dirs.includes(d), DIR_NAME[d],
        () => filter({ dirs: f.dirs.includes(d) ? (f.dirs.length > 1 ? f.dirs.filter((x) => x !== d) : f.dirs) : [...f.dirs, d] }), d))}</div>}
      {sec === 'deg' && <div>{['major', 'minor', 'chrom'].map((c) => chip(f.ctx === c, CTX_NAME[c], () => filter({ ctx: c }), c))}</div>}
      {sec === 'deg' && f.ctx !== 'chrom' && <div>
        {[['1–3', 3], ['1–5', 5], ['вся гамма', 7]].map(([name, top]) => chip(false, name,
          () => setOff(new Set(items.filter((it) => Number(it.key.slice(f.ctx.length)) > top).map((it) => it.key))), name))}
      </div>}
      {sec === 'chord' && <div>
        {chip(f.kind === 'root', 'вид аккорда', () => filter({ kind: 'root' }))}
        {chip(f.kind === 'inv', 'обращения', () => filter({ kind: 'inv' }))}
        {modality === 'sing' && chip(f.kind === 'deg', 'по ступеням', () => filter({ kind: 'deg' }))}
      </div>}
      <div className="section-title">Что берём · {chosen.length} из {items.length}</div>
      <div>
        {chip(false, 'всё', () => setOff(new Set()))}
        {chip(false, 'только открытое', () => setOff(new Set(items.filter((it) => !isOpen(it)).map((it) => it.key))))}
      </div>
      <div style={{ marginTop: 6 }}>{items.map((it) => chip(!skipped.has(it.key), `${isOpen(it) ? '' : '🔒 '}${it.label}`, () => toggle(it.key), it.key))}</div>
      <div className="section-title">Настройки</div>
      {modality === 'hear'
        ? <div>
            {chip(opt.hints, 'состав под вариантами', () => setOpt({ ...opt, hints: !opt.hints }))}
            {chip(opt.oneKey, 'одна тоника', () => setOpt({ ...opt, oneKey: !opt.oneKey }))}
            {HEAR_ONLY.includes(sec) && [[1, 'обычная'], [3, sec === 'rhythm' ? 'быстрее' : 'длиннее'], [5, 'максимум']].map(([v, name]) => chip(opt.level === v, name, () => setOpt({ ...opt, level: v }), name))}
            {sec === 'deg' && chip(opt.wide, 'разные октавы', () => setOpt({ ...opt, wide: !opt.wide }))}
          </div>
        : <div>{[1, 2, 3, 4, 5].map((n) => chip(opt.stage === n, `${n} · ${STAGE_NAME[n - 1]}`, () => setOpt({ ...opt, stage: n }), n))}</div>}
      <button className="big-btn primary" onClick={start} disabled={chosen.length < need || !ids.length}>Начать</button>
      {chosen.length < need && <p className="muted">Выбери хотя бы {need}.</p>}
    </div>
  );
}
