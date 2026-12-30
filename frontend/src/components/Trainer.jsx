import { useState, useEffect, useRef } from 'react';
import HearRunner from './HearRunner.jsx';
import SingRunner from './SingRunner.jsx';
import MusicRunner from './MusicRunner.jsx';
import EntryTest from './EntryTest.jsx';
import { api, warmUp } from '../api.js';
import { localDay } from '../streak.js';
import { unlockAudioContext } from '../audio/synth.js';
import {
  ensureStates, setStates, peekMeta, patchMeta, getNoMic, setNoMic, getMelodyOnly, setMelodyOnly, voiceRange, hasVoiceRange, updateVoiceRange, getMinutes, setMinutes,
  getLedger, addLedger, getMusicRecent,
} from '../trainer/store.js';
import { getData } from '../data.js';
import {
  CFG, buildPlan, buildControlPlan, nextBlocks, replaceBlock, applyBlock, refreshUnlocks, toApi, newState, isReady,
} from '../trainer/engine.js';
import { SKILLS, SKILL_BY_ID, TRACK_NAME, publicTitle, gateOpen, gateMissing } from '../trainer/skills.js';
import { singFeasible } from '../trainer/material.js';
import { noteName } from '../trainer/theory.js';
import { STAGE_NAME } from '../trainer/singPlan.js';

const ROLE_NAME = { warmup: 'Разминка', main: 'Основной блок', weak: 'Слабое место', final: 'Финал — лёгкий', music: 'Музыкальный блок', extra: 'Продолжение', control: 'Контрольный срез' };
const trackName = (t) => (t === 'M' ? 'Музыка' : TRACK_NAME[t]);
const HEAR_STAGE = ['2 варианта ответа', '4 варианта, корень один', '6 вариантов, корень один', '8 вариантов, корень меняется', '8 вариантов, послушать один раз'];
const isIOS = () => typeof navigator !== 'undefined' && /iPhone|iPad|iPod/.test(navigator.userAgent);
const pct = (x) => `${Math.round(x * 100)}%`;
const titleOf = (id) => (SKILL_BY_ID[id] ? SKILL_BY_ID[id].title : id);
const blockTitle = (b) => `${b.kind === 'music' ? '🎵' : b.modality === 'sing' ? '🎤' : '🎧'} ${b.modality === 'hear' ? publicTitle(SKILL_BY_ID[b.skillId]) : b.title}`;
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const nowMin = () => Date.now() / 60000;

export default function Trainer({ onBack, onWide }) {
  const [phase, setPhase] = useState('loading'); // loading | error | home | intro | run | summary | entry | map
  const [states, setLocal] = useState(null);
  const [plan, setPlan] = useState(null);
  const [idx, setIdx] = useState(0);
  const [doneCount, setDoneCount] = useState(0);
  const [lastBlock, setLastBlock] = useState(null);
  const [summary, setSummary] = useState(null);
  const [endless, setEndless] = useState(false);
  const [noMic, setNoMicState] = useState(getNoMic());
  const [range, setRange] = useState(voiceRange());
  const [minutes, setMinutesState] = useState(getMinutes());
  const [rangeEdit, setRangeEdit] = useState(false);
  const [notice, setNotice] = useState('');
  const [endArm, setEndArm] = useState(false);
  const sr = useRef({ id: '', chunkId: '', startedAt: 0, mode: 'plan', startStates: null, events: [], touched: new Set(), controlRows: [], baseLen: 0, baseDone: null, baseSent: false, extraSent: 0 });
  const today = localDay();

  const load = () => {
    setPhase('loading');
    // вход в настоящую тренировку: копия не старше 20 минут (иначе сверяемся с сервером — на случай занятий с другого устройства)
    ensureStates({ maxAgeMs: 20 * 60 * 1000 }).then((s) => { setLocal(s); setRange(voiceRange()); setPhase('home'); }).catch(() => setPhase('error'));
  };
  useEffect(() => { warmUp(); load(); /* eslint-disable-next-line */ }, []); // копия свежее 15 минут берётся с устройства, старше — с сервера

  const [melody, setMelodyState] = useState(getMelodyOnly());
  const mic = noMic ? false : melody ? 'melody' : true;
  const meta = peekMeta() || {};
  // что нужно плану кроме навыков: сколько времени ушло на каждый трек (квоты) и из каких мелодий выбирать музыкальный блок
  const planCtx = () => ({ ledger: getLedger(today), music: { melodies: (getData() && getData().melodies) || [], recent: getMusicRecent() } });
  const preview = states ? buildPlan({ states, today, range, mic, length: minutes, ...planCtx() }) : null;
  const controlDue = (meta.sessions || 0) >= (meta.last_control_sessions || 0) + CFG.CONTROL_EVERY && (meta.sessions || 0) > 0;

  // ---------- старт ----------
  const start = (mode) => {
    unlockAudioContext(); // синхронно в тапе — нужно iOS
    const p = mode === 'control' ? buildControlPlan({ states, today, range, mic }) : buildPlan({ states, today, mode, range, mic, length: minutes, ...planCtx() });
    if (!p.blocks.length) { setNotice(mode === 'control' ? 'Для контрольного среза пока мало освоенных навыков — позанимайся ещё.' : 'Не нашёл упражнений под твои настройки.'); return; }
    sr.current = { id: newId(), chunkId: newId(), startedAt: Date.now(), mode, startStates: states, events: [], touched: new Set(), controlRows: [], baseLen: p.blocks.length, baseDone: null, baseSent: false, extraSent: 0 };
    setPlan(p); setIdx(0); setDoneCount(0); setLastBlock(null); setSummary(null); setEndless(false); setNotice('');
    setPhase('intro');
  };

  // ---------- результат блока ----------
  const blockDone = (items, info) => {
    const s = sr.current, block = plan.blocks[idx];
    let res = { states, touched: [], events: [] };
    if (block.control) { // контрольный срез: результаты НЕ меняют состояние навыков, только пишутся в журнал среза
      items.forEach((it) => { if (it.results.length) s.controlRows.push({ skill_id: it.skillId, accuracy: it.results.reduce((a, b) => a + b, 0) / it.results.length }); });
    } else {
      res = applyBlock(states, items, { sessionId: s.chunkId, today });
      setLocal(res.states); setStates(res.states);
      res.touched.forEach((id) => s.touched.add(id));
      s.tally = s.tally || {};
      items.forEach((it) => { const t = (s.tally[it.skillId] ||= [0, 0]); it.results.forEach((r) => { t[0] += r; t[1] += 1; }); });
      s.events.push(...res.events);
      if (res.touched.length) api.postBlockResult(res.touched.map((id) => toApi(res.states[id]))).catch(() => {});
    }
    if (!block.control && block.role !== 'music') addLedger(block.track, block.est, today); // квоты по трекам: считаем время по пройденным блокам
    const n = doneCount + 1;
    setDoneCount(n);
    setLastBlock(info && info.text ? info.text : info && info.total != null ? `Прошлый блок: ${info.score} из ${info.total}` : 'Прошлый блок записан');
    if (idx + 1 < plan.blocks.length) { setIdx(idx + 1); setPhase('intro'); return; }
    if (endless && !block.control) { // бесконечный режим: дописываем ещё блоки по той же прогрессии
      const ext = nextBlocks({ states: res.states, today, count: 2, recent: plan.blocks.map((b) => b.skillId), prevModality: block.modality, seed: s.id + plan.blocks.length, range, mic, ledger: getLedger(today) });
      if (ext.length) { s.chunkId = newId(); setPlan({ ...plan, blocks: [...plan.blocks, ...ext] }); setIdx(idx + 1); setPhase('intro'); return; }
    }
    finishSegment(n, res.states);
  };

  // ---------- конец тренировки / отрезка ----------
  const finishSegment = (n, finalStates) => {
    const s = sr.current;
    const done = n == null ? doneCount : n;
    const cur = finalStates || states;
    const minutes = Math.max(0.1, Math.round((nowMin() - s.startedAt / 60000) * 10) / 10);
    const gains = [...s.touched].map((id) => {
      const before = s.startStates[id], after = cur[id];
      return { id, from: before ? before.mastery : 0, to: after ? after.mastery : 0, fresh: !before || before.attempts === 0 };
    }).filter((g) => g.to - g.from >= 0.03 && !g.fresh).sort((a, b) => (b.to - b.from) - (a.to - a.from));
    const ctl = s.controlRows.length ? s.controlRows : null;
    setSummary({
      done, planned: s.baseLen, minutes, best: gains[0] || null,
      rows: Object.entries(s.tally || {}).filter(([, t]) => t[1]).map(([id, t]) => ({ id, acc: t[0] / t[1], stage: cur[id] && cur[id].stage, max: SKILL_BY_ID[id].maxStage })),
      promoted: s.events.filter((e) => e.type === 'promoted'), demoted: s.events.filter((e) => e.type === 'demoted'), unlocked: s.events.filter((e) => e.type === 'unlocked'),
      control: ctl ? { rows: ctl, mean: ctl.reduce((a, r) => a + r.accuracy, 0) / ctl.length } : null,
      extra: Math.max(0, done - s.baseLen),
    });
    if (!s.baseSent && done > 0) {
      s.baseSent = true; s.baseDone = Math.min(done, s.baseLen); s.baseMinutes = minutes;
      api.postSessionEnd({ day: today, planned: s.baseLen, done: s.baseDone, minutes, source: s.mode === 'minimum' ? 'minimum' : 'plan' })
        .then(() => window.dispatchEvent(new Event('activity-changed'))).catch(() => {});
      if (ctl) api.postControl(today, ctl).then(() => patchMeta({ last_control_sessions: (peekMeta() || {}).sessions || 0 })).catch(() => {});
      patchMeta({ sessions: ((peekMeta() || {}).sessions || 0) + (done / s.baseLen >= 0.7 ? 1 : 0) });
    }
    setPhase('summary');
  };

  const leave = () => { // выход: продолжение сверх плана пишем в журнал одной записью (в счёт «сессий» не идёт)
    const s = sr.current;
    const extra = s.baseSent ? Math.max(0, doneCount - (s.baseDone || 0)) - s.extraSent : 0;
    if (extra > 0) { s.extraSent += extra; api.postSessionEnd({ day: today, planned: extra, done: extra, minutes: Math.max(0.1, Math.round((nowMin() - s.startedAt / 60000) * 10) / 10), source: 'extra' }).catch(() => {}); }
    onBack();
  };

  const continueMore = (count, endlessFlag) => {
    unlockAudioContext();
    const s = sr.current;
    const ext = nextBlocks({ states, today, count, recent: plan.blocks.map((b) => b.skillId), prevModality: plan.blocks[plan.blocks.length - 1] && plan.blocks[plan.blocks.length - 1].modality, seed: s.id + plan.blocks.length, range, mic, ledger: getLedger(today) });
    if (!ext.length) { setNotice('Больше нечего предложить под твои настройки.'); return; }
    s.chunkId = newId();
    setPlan({ ...plan, blocks: [...plan.blocks, ...ext] });
    setIdx(plan.blocks.length); setEndless(endlessFlag); setSummary(null); setPhase('intro');
  };

  const skipBlock = () => { setPlan(replaceBlock({ states, today, plan, index: idx, range, mic, music: planCtx().music })); setPhase('intro'); };
  const endClick = () => {
    if (phase === 'run' && !endArm) { setEndArm(true); setTimeout(() => setEndArm(false), 3000); return; }
    setEndArm(false); setEndless(false); finishSegment();
  };

  const pickMinutes = (v) => { setMinutes(v); setMinutesState(v); };
  const pickVoice = (off, mel) => { setNoMic(off); setNoMicState(off); setMelodyOnly(mel); setMelodyState(mel); };
  const changeRange = (r) => setRange(updateVoiceRange(r));
  const onRangeUpdate = (side, value) => {
    const r = { ...range };
    if (side === 'hi') r.hi = Math.min(value, range.hi + 1); else r.lo = Math.max(value, range.lo - 1); // расширяем осторожно: не больше чем на полутон за раз
    setRange(updateVoiceRange(r));
  };

  const finishEntry = ({ range: r, patch }) => {
    setRange(updateVoiceRange(r));
    let st = { ...states };
    Object.entries(patch || {}).forEach(([id, o]) => { st[id] = { ...(st[id] || newState(id, true)), ...o, unlocked: true }; });
    st = refreshUnlocks(st).states;
    setLocal(st); setStates(st);
    const changed = Object.keys(patch || {}).concat(Object.keys(st).filter((id) => !states[id] || (st[id].unlocked && !states[id].unlocked)));
    if (changed.length) api.postBlockResult([...new Set(changed)].map((id) => toApi(st[id]))).catch(() => {});
    setPhase('home');
  };

  // ---------------- экраны ----------------
  // идёт блок пения — просим приложение растянуться на всю ширину (на телефоне это ничего не меняет)
  const singing = phase === 'run' && !!(plan && plan.blocks[idx] && plan.blocks[idx].modality === 'sing');
  useEffect(() => { if (onWide) onWide(singing); return () => { if (onWide) onWide(false); }; }, [singing, onWide]);

  if (phase === 'loading') return <div className="screen"><button className="back-btn" onClick={onBack}>‹ Назад</button><p className="muted">Подбираю тренировку…</p></div>;
  if (phase === 'error') {
    return (
      <div className="screen">
        <button className="back-btn" onClick={onBack}>‹ Назад</button>
        <p className="vocal-error">Не удалось загрузить данные тренировки. Проверь соединение и попробуй ещё раз.</p>
        <button className="big-btn" onClick={load}>Повторить</button>
      </div>
    );
  }
  if (phase === 'entry') return <EntryTest onFinish={finishEntry} onCancel={() => setPhase('home')} />;
  if (phase === 'map') return <SkillMap states={states} range={range} mic={mic} onBack={() => setPhase('home')} />;

  if (phase === 'home') {
    return (
      <div className="screen">
        <button className="back-btn" onClick={onBack}>‹ Назад</button>
        <h2>🎯 Тренировка дня</h2>
        <p className="muted" style={{ marginTop: 4 }}>{Math.round(preview.minutes)} минут · {preview.blocks.length} блоков · цель: {preview.goal}</p>
        {notice && <p className="vocal-error">{notice}</p>}
        {!hasVoiceRange() && !noMic && (
          <div className="card" style={{ marginTop: 10 }}>
            <div>Настрой тренер под свой голос</div>
            <p className="muted" style={{ margin: '4px 0 8px' }}>Входной тест (5 минут) замерит комфортный диапазон — иначе упражнения могут получаться слишком высокими или низкими.</p>
            <button className="big-btn" style={{ margin: 0 }} onClick={() => setPhase('entry')}>Пройти входной тест</button>
          </div>
        )}
        <button className="big-btn primary" style={{ marginTop: 14 }} onClick={() => start('full')} disabled={!preview.blocks.length}>▶ Начать тренировку</button>
        <button className="big-btn" onClick={() => start('minimum')} disabled={!preview.blocks.length}>Только минимум (≈5 минут)</button>
        {controlDue && <button className="big-btn" onClick={() => start('control')}>📏 Контрольный срез — без подсказок (≈8 минут)</button>}
        <p className="muted" style={{ marginTop: 4 }}>«Минимум» — разминка и слабое место. Он тоже сохраняет серию дней.</p>

        <div className="section-title">Настройки тренировки</div>
        <div className="vocal-hist">
          <span>Диапазон голоса</span><span>{noteName(range.lo)}–{noteName(range.hi)}</span>
          <button className="pill" onClick={() => setRangeEdit(!rangeEdit)}>{rangeEdit ? 'готово' : 'изменить'}</button>
        </div>
        {rangeEdit && (
          <div className="card">
            <div className="vocal-hist"><span>Низ</span><span>{noteName(range.lo)}</span><span><button className="pill" onClick={() => changeRange({ ...range, lo: range.lo - 1 })}>−</button> <button className="pill" onClick={() => changeRange({ ...range, lo: range.lo + 1 })}>+</button></span></div>
            <div className="vocal-hist"><span>Верх</span><span>{noteName(range.hi)}</span><span><button className="pill" onClick={() => changeRange({ ...range, hi: range.hi - 1 })}>−</button> <button className="pill" onClick={() => changeRange({ ...range, hi: range.hi + 1 })}>+</button></span></div>
            <button className="link-btn" onClick={() => setPhase('entry')}>измерить заново по голосу</button>
          </div>
        )}
        <div className="vocal-hist">
          <span>Голос</span><span />
          <span>{[['выкл', true, false], ['мелодии', false, true], ['всё', false, false]].map(([name, off, mel]) => (
            <button key={name} className={`pill ${noMic === off && (off || melody === mel) ? 'on' : ''}`} onClick={() => pickVoice(off, mel)}>{name}</button>
          ))}</span>
        </div>
        <div className="vocal-hist">
          <span>Длительность</span><span />
          <span>{[10, 15, 20].map((m) => <button key={m} className={`pill ${minutes === m ? 'on' : ''}`} onClick={() => pickMinutes(m)}>{m}</button>)}</span>
        </div>
        <button className="link-btn" onClick={() => setPhase('map')}>карта навыков</button>

        <div className="section-title">План на сегодня</div>
        {preview.blocks.map((b, i) => (
          <div key={i} className="vocal-hist"><span>{ROLE_NAME[b.role]}</span><span>{blockTitle(b)}</span><span className="muted">{trackName(b.track)}</span></div>
        ))}
      </div>
    );
  }

  if (phase === 'summary' && summary) {
    const full = summary.done / Math.max(1, summary.planned) >= 0.7;
    return (
      <div className="screen">
        <h2>{summary.control ? 'Контрольный срез' : summary.done > 0 ? 'Тренировка завершена' : 'Тренировка прервана'}</h2>
        <p className="muted" style={{ marginTop: 4 }}>{summary.done} блоков{summary.extra > 0 ? ` (из них ${summary.extra} сверх плана)` : ` из ${summary.planned}`} · {summary.minutes} мин</p>
        <div className="card" style={{ marginTop: 14 }}>
          {summary.control && (
            <>
              <div>📏 Без подсказок: {pct(summary.control.mean)}</div>
              {summary.control.rows.map((r) => <div key={r.skill_id} className="muted" style={{ marginTop: 4 }}>{titleOf(r.skill_id)}: {pct(r.accuracy)}</div>)}
              <div className="muted" style={{ marginTop: 6 }}>Срез не меняет стадии навыков — это честная точка отсчёта.</div>
            </>
          )}
          {!summary.control && (summary.best
            ? <div>📈 {titleOf(summary.best.id)}: {pct(summary.best.from)} → {pct(summary.best.to)}</div>
            : <div>{summary.done > 0 ? 'Прогресс копится — результаты записаны в статистику навыков.' : 'Ни один блок не пройден — ничего не записано.'}</div>)}
          {(summary.rows || []).map((r) => <div key={r.id} className="muted" style={{ marginTop: 4 }}>{titleOf(r.id)}: {pct(r.acc)} · стадия {r.stage} из {r.max}</div>)}
          {summary.promoted.map((e) => <div key={e.id} style={{ marginTop: 6 }}>⬆ {titleOf(e.id)}: стадия {e.to} — подсказок стало меньше</div>)}
          {summary.unlocked.map((e) => <div key={e.id} style={{ marginTop: 6 }}>🔓 Открыт новый навык: {titleOf(e.id)}</div>)}
          {summary.demoted.map((e) => <div key={e.id} style={{ marginTop: 6 }} className="muted">↩ {titleOf(e.id)}: вернул подсказки (стадия {e.to}) — завтра повторим</div>)}
        </div>
        {full ? <p className="muted" style={{ marginTop: 10 }}>День засчитан в серию 🔥</p>
          : <p className="muted" style={{ marginTop: 10 }}>Чтобы день засчитался в серию, нужно пройти хотя бы 70% блоков — «Только минимум» тоже подходит.</p>}
        {notice && <p className="vocal-error">{notice}</p>}
        {summary.done > 0 && (
          <>
            <button className="big-btn primary" onClick={() => continueMore(2, false)}>Продолжить ещё 5 минут</button>
            <button className="big-btn" onClick={() => continueMore(2, true)}>Тренироваться без остановки</button>
          </>
        )}
        <button className="big-btn" onClick={leave}>Готово</button>
      </div>
    );
  }

  // intro / run
  const block = plan && plan.blocks[idx];
  if (!block) return null;
  const stageText = block.family === 'prog' ? 'ответ по порядку' : block.modality === 'hear' ? HEAR_STAGE[block.stage - 1] : STAGE_NAME[block.stage - 1];
  const head = (
    <>
      <div className="progress-bar-track" style={{ margin: '0 0 8px' }}>
        <div className="progress-bar-fill" style={{ width: `${Math.min(100, Math.round((doneCount / (endless ? Math.max(plan.blocks.length, doneCount + 1) : plan.blocks.length)) * 100))}%` }} />
      </div>
      <div className="trainer-head">
        <span className="muted">Блок {idx + 1}{endless ? '' : ` из ${plan.blocks.length}`} · {ROLE_NAME[block.role]}{endless ? ' · без остановки' : ''}</span>
        <button className="link-btn" onClick={endClick}>{endArm ? 'точно закончить? пройденное сохранится' : 'закончить'}</button>
      </div>
    </>
  );

  if (phase === 'intro') {
    return (
      <div className="screen">
        {head}
        <h2>{blockTitle(block)}</h2>
        <p className="muted" style={{ marginTop: 4 }}>{block.kind === 'music' ? 'Музыка · в основном подпеваешь' : `${trackName(block.track)} · опора ${block.stage}: ${stageText}`}{block.control ? ' · без подсказок' : ''}</p>
        {block.focus && <p className="muted" style={{ marginTop: 4 }}>Различаешь {block.focus.a} и {block.focus.b} — их ты путал чаще всего.</p>}
        {lastBlock && <p className="muted" style={{ marginTop: 4 }}>{lastBlock}</p>}
        {block.modality === 'hear' && isIOS() && <p className="ios-sound-hint">🔇 Если звука нет — проверь переключатель звонка сбоку iPhone.</p>}
        {block.modality === 'sing' && <p className="muted" style={{ marginTop: 4 }}>Нужны наушники и микрофон. Микрофон включится сразу — можно проверить голос до «Спеть» и пока звучит подсказка.</p>}
        <button className="big-btn primary" style={{ marginTop: 16 }} onClick={() => { unlockAudioContext(); setPhase('run'); }}>Поехали</button>
        <button className="big-btn" onClick={skipBlock}>Другое</button>
      </div>
    );
  }

  return (
    <div className="screen">
      {head}
      <h3 style={{ margin: '0 0 8px' }}>{blockTitle(block)}</h3>
      {block.kind === 'music'
        ? <MusicRunner key={`${idx}:${block.skillId}:${block.music.levelId || block.music.libId || block.music.melodyId}`} block={block} range={range} onDone={blockDone} onSkip={skipBlock} />
        : block.modality === 'hear'
          ? <HearRunner key={`${idx}:${block.skillId}`} block={block} states={states} focus={block.focus} onDone={blockDone} />
          : <SingRunner key={`${idx}:${block.skillId}`} block={block} states={states} range={range} onDone={blockDone} onSkip={skipBlock} onRangeUpdate={onRangeUpdate} />}
    </div>
  );
}

// Карта навыков: что открыто, на какой стадии, что ждёт и чего не хватает для открытия
function SkillMap({ states, range, mic, onBack }) {
  const groups = Object.keys(TRACK_NAME).map((t) => ({ t, items: SKILLS.filter((s) => s.track === t) }));
  const open = groups.reduce((a, g) => a + g.items.filter((s) => states[s.id] && states[s.id].unlocked).length, 0);
  return (
    <div className="screen">
      <button className="back-btn" onClick={onBack}>‹ Назад</button>
      <h2>Карта навыков</h2>
      <p className="muted" style={{ marginTop: 4 }}>Открыто {open} из {SKILLS.length}. Навык открывается, когда освоены все предыдущие (стадия 3 и точность от 70%).</p>
      {groups.map((g) => (
        <div key={g.t}>
          <div className="section-title">{TRACK_NAME[g.t]} · {g.items.filter((s) => states[s.id] && states[s.id].unlocked).length}/{g.items.length}</div>
          {g.items.map((s) => {
            const sk = states[s.id];
            const unlocked = sk && sk.unlocked;
            const missing = unlocked ? null : s.requires.map((r) => SKILL_BY_ID[r]).find((d) => !isReady(states[d.id], d));
            const noRange = unlocked && s.modalities.length === 1 && s.modalities[0] === 'sing' && !singFeasible(s, range);
            const gated = s.gated && !gateOpen(states);
            return (
              <div key={s.id} className="skill-row" style={{ opacity: unlocked && !gated ? 1 : 0.45 }}>
                <span className="skill-title">{unlocked && !gated ? '' : '🔒 '}{s.title}</span>
                <span className="muted skill-meta">
                  {gated ? `ждёт: ${gateMissing(states).length ? gateMissing(states)[0].title : '—'} (септаккорды — после ступеней и фраз)`
                    : unlocked ? `ст.${sk.stage} · ${pct(sk.mastery)}${isReady(sk, s) ? ' ✓' : ''}${noRange ? ' · нужен диапазон шире' : ''}` : `нужно: ${missing ? missing.title : '—'}`}
                </span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
