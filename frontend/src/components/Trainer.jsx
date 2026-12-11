import { useState, useEffect, useRef } from 'react';
import IntervalBlock from './IntervalBlock.jsx';
import VocalBlock from './VocalBlock.jsx';
import { api } from '../api.js';
import { localDay } from '../streak.js';
import { unlockAudioContext } from '../audio/synth.js';
import { ensureStates, peekStates, setStates } from '../trainer/store.js';
import { buildPlan, replaceBlock, applyBlock, toApi } from '../trainer/engine.js';
import { SKILL_BY_ID, TRACK_NAME } from '../trainer/skills.js';

const ROLE_NAME = { warmup: 'Разминка', main: 'Основной блок', weak: 'Слабое место', final: 'Финал — лёгкий' };
const STAGE_TEXT = {
  interval: ['2 варианта ответа', '4 варианта, корень один', '6 вариантов, корень один', '8 вариантов, корень меняется', '8 вариантов, послушать один раз'],
  vocal: ['подпеваешь вместе со звуком', 'сначала фраза, потом повторяешь', 'по памяти — звучит только тоника'],
};
const isIOS = () => typeof navigator !== 'undefined' && /iPhone|iPad|iPod/.test(navigator.userAgent);
const pct = (x) => `${Math.round(x * 100)}%`;
const titleOf = (id) => (SKILL_BY_ID[id] ? SKILL_BY_ID[id].title : id);
const blockTitle = (b) => (b.kind === 'vocal' ? `Пение · ${b.title}` : b.title); // уровень «Разминка» не путаем с ролью блока
const newSessionId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export default function Trainer({ onBack }) {
  const [phase, setPhase] = useState('loading'); // loading | error | home | intro | run | summary
  const [states, setLocal] = useState(null);
  const [plan, setPlan] = useState(null);
  const [idx, setIdx] = useState(0);
  const [doneCount, setDoneCount] = useState(0);
  const [lastBlock, setLastBlock] = useState(null);
  const [summary, setSummary] = useState(null);
  const [endArm, setEndArm] = useState(false); // двойной тап «закончить» вместо confirm() (в webview он ненадёжен)
  const sessionRef = useRef({ id: '', startedAt: 0, mode: 'plan', startStates: null, events: [], touched: new Set() });
  const today = localDay();

  const load = () => {
    setPhase('loading');
    ensureStates().then((s) => { setLocal(s); setPhase('home'); }).catch(() => setPhase('error'));
  };
  useEffect(() => { const c = peekStates(); if (c) { setLocal(c); setPhase('home'); } else load(); /* eslint-disable-next-line */ }, []);

  const preview = states ? buildPlan({ states, today }) : null;

  const start = (mode) => {
    unlockAudioContext(); // синхронно в тапе — нужно iOS
    const p = buildPlan({ states, today, mode });
    sessionRef.current = { id: newSessionId(), startedAt: Date.now(), mode, startStates: states, events: [], touched: new Set() };
    setPlan(p); setIdx(0); setDoneCount(0); setLastBlock(null); setSummary(null);
    setPhase('intro');
  };

  const blockDone = (items, info) => {
    const sr = sessionRef.current;
    const res = applyBlock(states, items, { sessionId: sr.id, today });
    setLocal(res.states); setStates(res.states);
    res.touched.forEach((id) => sr.touched.add(id));
    sr.events.push(...res.events);
    api.postBlockResult(res.touched.map((id) => toApi(res.states[id]))).catch(() => {});
    const n = doneCount + 1;
    setDoneCount(n);
    setLastBlock(info && info.total != null ? `Прошлый блок: ${info.score} из ${info.total}` : 'Прошлый блок записан');
    if (idx + 1 >= plan.blocks.length) finishSession(n, res.states); else { setIdx(idx + 1); setPhase('intro'); }
  };

  const finishSession = (n, finalStates) => {
    const sr = sessionRef.current;
    const done = n == null ? doneCount : n;
    const cur = finalStates || states;
    const minutes = Math.max(0.1, Math.round(((Date.now() - sr.startedAt) / 60000) * 10) / 10);
    // «что стало лучше»: самое заметное приращение mastery за сессию
    const gains = [...sr.touched].map((id) => {
      const before = sr.startStates[id], after = cur[id];
      return { id, from: before ? before.mastery : 0, to: after ? after.mastery : 0, fresh: !before || before.attempts === 0 };
    }).filter((g) => g.to - g.from >= 0.03 && !g.fresh).sort((a, b) => (b.to - b.from) - (a.to - a.from));
    setSummary({
      done, planned: plan ? plan.blocks.length : 0, minutes,
      best: gains[0] || null,
      promoted: sr.events.filter((e) => e.type === 'promoted'),
      demoted: sr.events.filter((e) => e.type === 'demoted'),
      unlocked: sr.events.filter((e) => e.type === 'unlocked'),
    });
    if (done > 0 && plan) {
      api.postSessionEnd({ day: today, planned: plan.blocks.length, done, minutes, source: sr.mode === 'minimum' ? 'minimum' : 'plan' })
        .then(() => window.dispatchEvent(new Event('activity-changed'))).catch(() => {});
    }
    setPhase('summary');
  };

  const endClick = () => {
    if (phase === 'run' && !endArm) { setEndArm(true); setTimeout(() => setEndArm(false), 3000); return; }
    setEndArm(false);
    finishSession();
  };

  const skipBlock = () => { // «другое»: заменяет блок без штрафа
    setPlan(replaceBlock({ states, today, plan, index: idx }));
  };

  // ---------------- экраны ----------------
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

  if (phase === 'home') {
    return (
      <div className="screen">
        <button className="back-btn" onClick={onBack}>‹ Назад</button>
        <h2>🎯 Тренировка дня</h2>
        <p className="muted" style={{ marginTop: 4 }}>{preview.minutes} минут · {preview.blocks.length} блоков · цель: {preview.goal}</p>
        <button className="big-btn primary" style={{ marginTop: 14 }} onClick={() => start('full')}>▶ Начать тренировку</button>
        <button className="big-btn" onClick={() => start('minimum')}>Только минимум (≈5 минут)</button>
        <p className="muted" style={{ marginTop: 4 }}>«Минимум» — разминка и слабое место. Он тоже сохраняет серию дней.</p>

        <div className="section-title">План на сегодня</div>
        {preview.blocks.map((b, i) => (
          <div key={i} className="vocal-hist">
            <span>{ROLE_NAME[b.role]}</span><span>{blockTitle(b)}</span><span className="muted">{TRACK_NAME[b.track]}</span>
          </div>
        ))}
      </div>
    );
  }

  if (phase === 'summary' && summary) {
    return (
      <div className="screen">
        <h2>{summary.done > 0 ? 'Тренировка завершена' : 'Тренировка прервана'}</h2>
        <p className="muted" style={{ marginTop: 4 }}>{summary.done} из {summary.planned} блоков · {summary.minutes} мин</p>
        <div className="card" style={{ marginTop: 14 }}>
          {summary.best
            ? <div>📈 {titleOf(summary.best.id)}: {pct(summary.best.from)} → {pct(summary.best.to)}</div>
            : <div>{summary.done > 0 ? 'Прогресс копится — результаты записаны в статистику навыков.' : 'Ни один блок не пройден — ничего не записано.'}</div>}
          {summary.promoted.map((e) => <div key={e.id} style={{ marginTop: 6 }}>⬆ {titleOf(e.id)}: стадия {e.to} — подсказок стало меньше</div>)}
          {summary.unlocked.map((e) => <div key={e.id} style={{ marginTop: 6 }}>🔓 Открыт новый навык: {titleOf(e.id)}</div>)}
          {summary.demoted.map((e) => <div key={e.id} style={{ marginTop: 6 }} className="muted">↩ {titleOf(e.id)}: вернул подсказки (стадия {e.to}) — завтра повторим</div>)}
        </div>
        {summary.done / Math.max(1, summary.planned) >= 0.7
          ? <p className="muted" style={{ marginTop: 10 }}>День засчитан в серию 🔥</p>
          : <p className="muted" style={{ marginTop: 10 }}>Чтобы день засчитался в серию, нужно пройти хотя бы 70% блоков — «Только минимум» тоже подходит.</p>}
        <button className="big-btn primary" onClick={onBack}>Готово</button>
      </div>
    );
  }

  // intro / run
  const block = plan && plan.blocks[idx];
  if (!block) return null;
  const def = SKILL_BY_ID[block.skillId];
  const stageText = (STAGE_TEXT[block.kind] || [])[Math.min(block.stage, (STAGE_TEXT[block.kind] || []).length) - 1] || '';
  const head = (
    <>
      <div className="progress-bar-track" style={{ margin: '0 0 8px' }}>
        <div className="progress-bar-fill" style={{ width: `${Math.round((doneCount / plan.blocks.length) * 100)}%` }} />
      </div>
      <div className="trainer-head">
        <span className="muted">Блок {idx + 1} из {plan.blocks.length} · {ROLE_NAME[block.role]}</span>
        <button className="link-btn" onClick={endClick}>{endArm ? 'точно закончить? пройденное сохранится' : 'закончить'}</button>
      </div>
    </>
  );

  if (phase === 'intro') {
    return (
      <div className="screen">
        {head}
        <h2>{blockTitle(block)}</h2>
        <p className="muted" style={{ marginTop: 4 }}>{TRACK_NAME[block.track]} · опора {block.stage}: {stageText}</p>
        {lastBlock && <p className="muted" style={{ marginTop: 4 }}>{lastBlock}</p>}
        {block.kind === 'interval' && isIOS() && (
          <p className="ios-sound-hint">🔇 Если звука нет — проверь переключатель звонка сбоку iPhone.</p>
        )}
        {block.kind === 'vocal' && <p className="muted" style={{ marginTop: 4 }}>В блоке два раунда, тест запускается кнопкой «🎤 Тест». Раунды идут в очки и статистику.</p>}
        <button className="big-btn primary" style={{ marginTop: 16 }} onClick={() => { unlockAudioContext(); setPhase('run'); }}>Поехали</button>
        <button className="big-btn" onClick={skipBlock}>Другое</button>
      </div>
    );
  }

  return (
    <div className="screen">
      {head}
      <h3 style={{ margin: '0 0 8px' }}>{blockTitle(block)}</h3>
      {block.kind === 'interval'
        ? <IntervalBlock key={`${idx}:${block.skillId}`} block={block} states={states} onDone={blockDone} />
        : <VocalBlock key={`${idx}:${block.skillId}`} block={block} onDone={blockDone} />}
    </div>
  );
}
