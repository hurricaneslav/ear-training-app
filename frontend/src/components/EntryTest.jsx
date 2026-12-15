import { useState, useRef, useEffect } from 'react';
import HearRunner from './HearRunner.jsx';
import SingRunner from './SingRunner.jsx';
import { MicTracker } from '../audio/mic.js';
import { unlockAudioContext } from '../audio/synth.js';
import { loadCfg } from '../vocal/settings.js';
import { evalRange } from '../trainer/evaluate.js';
import { noteName } from '../trainer/theory.js';
import { clampRange } from '../trainer/range.js';
import { initialStates } from '../trainer/engine.js';
import { markActivity } from '../streak.js';

const PROBE_SEC = 7;

// Замер одного края диапазона: пой самую низкую (высокую) комфортную ноту и держи
function RangeProbe({ side, onResult }) {
  const [phase, setPhase] = useState('ready'); // ready | rec | fail
  const [live, setLive] = useState(null);
  const [err, setErr] = useState('');
  const micRef = useRef(new MicTracker());
  const rafRef = useRef(0);
  useEffect(() => () => { cancelAnimationFrame(rafRef.current); try { micRef.current.detach(); micRef.current.closeStream(); } catch (e) { /* закрыт */ } }, []);

  const start = async () => {
    unlockAudioContext(); setErr('');
    const mic = micRef.current, cfg = loadCfg();
    let ctx;
    try { ctx = await mic.open({ agc: cfg.agc, sens: cfg.sens }); } catch (e) { setErr('Нет доступа к микрофону. Разреши его в настройках и нажми снова.'); return; }
    const t0 = ctx.currentTime, frames = [];
    mic.beginCalibration();
    setPhase('rec');
    let cal = false;
    const loop = () => {
      const T = ctx.currentTime - t0;
      const calibrating = T < 0.6;
      const r = mic.read(calibrating);
      if (!calibrating && !cal) { mic.endCalibration(); cal = true; }
      if (!calibrating) frames.push({ t: T, midi: r.midi, rms: r.rms });
      setLive(r.midi);
      if (T >= PROBE_SEC) {
        const out = evalRange(frames, { start: 0.6, dur: PROBE_SEC }, side, side === 'hi' ? 0 : 200);
        if (out.reached == null) { setPhase('fail'); return; }
        onResult(out.reached); return;
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
  };

  return (
    <div>
      <h3 style={{ margin: '8px 0' }}>{side === 'lo' ? 'Нижняя нота' : 'Верхняя нота'}</h3>
      <p className="muted">
        Спой самую {side === 'lo' ? 'низкую' : 'высокую'}, но <b style={{ color: '#fff' }}>комфортную</b> для себя ноту и держи её, пока идёт запись ({PROBE_SEC} с).
        Не напрягайся и не тяни до предела — нужна нота, которую можешь спеть легко.
      </p>
      {phase === 'rec' && <p style={{ fontSize: 22 }}>{live != null ? noteName(live) : '…'}</p>}
      {phase === 'fail' && <p className="vocal-error">Не расслышал устойчивую ноту. Пой громче и держи ровнее.</p>}
      {err && <p className="vocal-error">{err}</p>}
      {phase !== 'rec' && <button className="big-btn primary" onClick={start}>🎤 {phase === 'fail' ? 'Ещё раз' : 'Начать запись'}</button>}
    </div>
  );
}

const Stepper = ({ label, value, onChange }) => (
  <div className="vocal-hist">
    <span>{label}</span>
    <span style={{ fontSize: 18 }}>{noteName(value)}</span>
    <span>
      <button className="pill" onClick={() => onChange(value - 1)}>−</button>{' '}
      <button className="pill" onClick={() => onChange(value + 1)}>+</button>
    </span>
  </div>
);

export default function EntryTest({ onFinish, onCancel }) {
  const [step, setStep] = useState('intro'); // intro | low | high | confirm | hear | hold | done
  const [lo, setLo] = useState(null);
  const [hi, setHi] = useState(null);
  const [placement, setPlacement] = useState({});
  const [summary, setSummary] = useState([]);

  const probeState = useRef(initialStates()).current;
  // для проверки слуха открываем первые интервалы вверх, чтобы в попытки попал разный материал
  const hearStates = useRef((() => {
    const st = { ...probeState };
    ['P8', 'P5', 'M3', 'm3', 'P4', 'M2'].forEach((iv) => { st[`A:interval:${iv}:up`] = { id: `A:interval:${iv}:up`, unlocked: true, stage: 1, mastery: 0, attempts: 0, recent: [], confusions: {}, box: 1, due: null, stageSessions: 0, lastSession: null, changed: null }; });
    return st;
  })()).current;

  const comfy = clampRange({ lo: lo ?? 43, hi: hi ?? 64 });
  const place = (patch, line) => { setPlacement((p) => ({ ...p, ...patch })); setSummary((s) => [...s, line]); };

  const onHear = (items) => {
    const res = items.flatMap((i) => i.results);
    const acc = res.length ? res.reduce((a, b) => a + b, 0) / res.length : 0;
    const mk = (id, stage, mastery) => ({ [id]: { stage, mastery, attempts: 6, box: 2 } });
    let patch = {}, line;
    if (acc >= 0.8) { patch = { ...mk('A:interval:P8:up', 3, 0.8), ...mk('A:interval:P5:up', 3, 0.8), ...mk('A:interval:M3:up', 2, 0.7) }; line = `Слух на интервалы: ${Math.round(acc * 100)}% — стартуем со 2–3 стадии на первых интервалах`; }
    else if (acc >= 0.5) { patch = mk('A:interval:P8:up', 2, 0.7); line = `Слух на интервалы: ${Math.round(acc * 100)}% — стартуем со 2 стадии`; }
    else line = `Слух на интервалы: ${Math.round(acc * 100)}% — начнём с самого начала, это нормально`;
    place(patch, line); setStep('hold');
  };
  const onHold = (items) => {
    const rs = items[0] ? items[0].results : [];
    const m = rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : 0;
    let patch = {}, line;
    if (m >= 0.85) { patch = { 'F:hold': { stage: 3, mastery: 0.8, attempts: 3, box: 2 } }; line = `Удержание ноты: ${Math.round(m * 100)}% — стартуем с 3 стадии`; }
    else if (m >= 0.6) { patch = { 'F:hold': { stage: 2, mastery: 0.6, attempts: 3, box: 1 } }; line = `Удержание ноты: ${Math.round(m * 100)}% — стартуем со 2 стадии`; }
    else line = `Удержание ноты: ${Math.round(m * 100)}% — начнём с 1 стадии`;
    place(patch, line); setStep('done');
  };

  const finish = () => onFinish({ range: comfy, patch: placement });

  return (
    <div className="screen">
      <button className="back-btn" onClick={onCancel}>‹ Отмена</button>
      <h2>Входной тест</h2>
      {step === 'intro' && (
        <>
          <p className="muted" style={{ marginTop: 4 }}>
            Пять минут, чтобы тренер подстроился под тебя: замерим комфортный диапазон голоса, послушаем слух на интервалы и проверим, как ты держишь ноту.
            Нужны наушники и микрофон. Оценок и очков здесь нет.
          </p>
          <button className="big-btn primary" onClick={() => { unlockAudioContext(); setStep('low'); }}>Начать</button>
        </>
      )}
      {step === 'low' && <RangeProbe key="lo" side="lo" onResult={(m) => { setLo(Math.round(m) + 1); setStep('high'); }} />}
      {step === 'high' && <RangeProbe key="hi" side="hi" onResult={(m) => { setHi(Math.floor(m) - 1); setStep('confirm'); }} />}
      {step === 'confirm' && (
        <>
          <p className="muted">Это твой комфортный диапазон (с небольшим запасом от краёв). Подправь, если нужно: упражнения будут подбираться строго внутри него.</p>
          <Stepper label="Низ" value={comfy.lo} onChange={(v) => setLo(v)} />
          <Stepper label="Верх" value={comfy.hi} onChange={(v) => setHi(v)} />
          <p className="muted">{comfy.hi - comfy.lo} полутонов{comfy.hi - comfy.lo < 12 ? ' — узковато, тренер будет подбирать более компактные упражнения; диапазон расширим в треке «Голос».' : '.'}</p>
          <button className="big-btn primary" onClick={() => { markActivity(); setStep('hear'); }}>Дальше</button>
        </>
      )}
      {step === 'hear' && (
        <>
          <p className="muted">Послушай интервалы и выбери ответ.</p>
          <HearRunner block={{ skillId: 'A:interval:P4:up', stage: 3, title: 'проверка слуха' }} states={hearStates} onDone={onHear} />
        </>
      )}
      {step === 'hold' && (
        <>
          <p className="muted">Теперь удержи ноту.</p>
          <SingRunner block={{ skillId: 'F:hold', stage: 2, title: 'проверка удержания' }} states={probeState} range={comfy} onDone={onHold} onSkip={() => { place({}, 'Удержание ноты: пропущено'); setStep('done'); }} />
        </>
      )}
      {step === 'done' && (
        <>
          <div className="card" style={{ marginTop: 8 }}>
            <div>Диапазон: {noteName(comfy.lo)}–{noteName(comfy.hi)}</div>
            {summary.map((l, i) => <div key={i} style={{ marginTop: 6 }}>{l}</div>)}
          </div>
          <button className="big-btn primary" onClick={finish}>Готово — к тренировке</button>
        </>
      )}
    </div>
  );
}
