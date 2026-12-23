import { useCallback, useEffect, useRef, useState } from 'react';
import VocalSession from './VocalSession.jsx';
import { SKILL_BY_ID } from '../trainer/skills.js';
import { singExercise } from '../trainer/material.js';
import { exerciseToLevel, modeForStage, isSilentRound } from '../trainer/session.js';
import { STAGE_NAME } from '../trainer/singPlan.js';
import { loadCfg, saveCfg } from '../vocal/settings.js';
import { setMasterVolume, stopAllSounds } from '../audio/synth.js';

const TEMPO_KEY = 'trainer_tempo';
const loadTempo = () => { try { const v = Number(localStorage.getItem(TEMPO_KEY)); return v >= 50 && v <= 150 ? v : 100; } catch (e) { return 100; } };

// МЕЛОДИИ в «Тренировке дня» (музыкальный блок). Это ТОТ ЖЕ экран, что в разделе «Вокал» (VocalSession): клавиатура, блоки нот,
// красная линия голоса, микрофон открыт весь раунд — и пока звучит подсказка, ты уже можешь петь и видеть свой голос.
// Здесь только то, что нужно блоку: число попыток, новое упражнение на каждую попытку, результат в навык.
// Для музыкального блока (MusicRunner) навыка нет: упражнение строит makeExercise(stage, ctx), стадии — stages[i].
export default function TrainerSing({ block, states, range, onDone, onSkip, makeExercise = null, stages = null, attempts = null }) {
  const def = block.skillId ? SKILL_BY_ID[block.skillId] : null;
  const stageAt = (i) => (stages ? stages[Math.min(i, stages.length - 1)] : block.stage);
  // Число попыток: у длинных упражнений (ноты теперь по 3+ секунды) — меньше, чтобы блок не растягивался: до 10 с — 5 попыток, до 18 с — 4, дольше — 3
  const [total, setTotal] = useState(attempts || (def && def.family === 'motor' ? 3 : 5));

  const [cfg, setCfg] = useState(loadCfg);       // настройки вокала: звук, микрофон, октава… — общие с разделом «Вокал»
  const [tempo, setTempo] = useState(loadTempo);
  const [modeOv, setModeOv] = useState(null);    // режим, выбранный вручную в настройках экрана, — на время блока
  const [idx, setIdx] = useState(0);
  const [results, setResults] = useState([]);
  const [cur, setCur] = useState(null);          // { level, tonic, stage }
  const [error, setError] = useState('');
  const [silent, setSilent] = useState(0);       // подряд раундов без голоса
  const prevTonicRef = useRef(null);

  const newExercise = useCallback((i) => {
    const stage = stageAt(i);
    for (let k = 0; k < 6; k++) { // иногда тональность не находится сразу — пробуем ещё
      const ctx = { range, states, rng: Math.random, fixedTonic: null, avoid: prevTonicRef.current != null ? [prevTonicRef.current] : [] };
      const ex = makeExercise ? makeExercise(stage, ctx) : singExercise(def, stage, ctx);
      if (ex) {
        if (i === 0 && !attempts && !(def && def.family === 'motor')) {
          const sec = Math.max(0, ...ex.events.map((e) => e.start + e.beats)) * (60 / ex.bpm);
          setTotal(sec > 18 ? 3 : sec > 10 ? 4 : 5);
        }
        prevTonicRef.current = ex.tonic;
        setCur({ level: exerciseToLevel(ex, stage), tonic: ex.tonic, stage });
        setError('');
        return;
      }
    }
    setError('Не получилось подобрать тональность под твой диапазон голоса. Нажми «Другое» — возьмём другое упражнение.');
    // eslint-disable-next-line
  }, [range, states, def, makeExercise]);

  useEffect(() => { newExercise(0); /* eslint-disable-next-line */ }, []);
  useEffect(() => () => { stopAllSounds(); setMasterVolume(1); }, []); // громкость вокала не «протекает» в другие упражнения

  // настройки экрана: тоника и темп — только на этот блок, режим — тоже; всё остальное (звук, микрофон, октава) сохраняется, как в «Вокале»
  const onCfg = useCallback((patch) => {
    const { tonic, tempo: tp, testMode, continuous, ...rest } = patch; // continuous в блоке не нужен
    if (tonic != null) setCur((c) => (c ? { ...c, tonic } : c));
    if (tp != null) { setTempo(tp); try { localStorage.setItem(TEMPO_KEY, String(tp)); } catch (e) { /* не страшно */ } }
    if (testMode != null) setModeOv(testMode);
    if (Object.keys(rest).length) setCfg((c) => { const n = { ...c, ...rest }; saveCfg(n); return n; });
  }, []);

  const onRound = (summary) => {
    // голоса не было вовсе — это не промах, а «не записалось»: попытку не засчитываем, упражнение остаётся тем же
    if (isSilentRound(summary.notes)) { setSilent((n) => n + 1); return; }
    setSilent(0);
    const next = [...results, summary.hitRate];
    setResults(next);
    if (next.length < total) { setIdx(next.length); newExercise(next.length); }
  };

  const finished = results.length >= total;
  useEffect(() => { if (finished) window.scrollTo({ top: 0, behavior: 'smooth' }); }, [finished]); // «Дальше» — сразу перед глазами
  const finish = () => {
    const mean = results.reduce((a, b) => a + b, 0) / Math.max(1, results.length);
    onDone([{ skillId: block.skillId, results }], { text: `${block.kind === 'music' ? 'Музыкальный блок' : 'Прошлый блок'}: ${Math.round(mean * 100)}%` });
  };

  if (error) {
    return (
      <div>
        <p className="vocal-error">{error}</p>
        <button className="big-btn" onClick={onSkip}>Другое</button>
      </div>
    );
  }
  if (!cur) return <p className="muted">Готовлю упражнение…</p>;

  const sessionCfg = { ...cfg, tonic: cur.tonic, tempo, continuous: false, testMode: modeOv || modeForStage(cur.stage) };
  return (
    <div>
      {/* главное — наверху: переход дальше, счётчик попыток; настройки экрана — на своём месте ниже */}
      {finished && <button className="big-btn primary" style={{ marginTop: 0 }} onClick={finish}>Дальше ›</button>}
      <p className="muted" style={{ margin: '6px 0' }}>
        {finished ? `Все ${total} попыток сделаны` : `Попытка ${idx + 1} из ${total}`} · {STAGE_NAME[cur.stage - 1]}
        {results.length > 0 ? ` · прошлая: ${Math.round(results[results.length - 1] * 100)}%` : ''}
      </p>
      {!finished && (
        <p style={{ margin: '0 0 4px' }}>
          {results.length >= 3 && <button className="link-btn" style={{ marginRight: 16 }} onClick={finish}>закончить блок</button>}
          <button className="link-btn" onClick={onSkip}>другая мелодия / упражнение</button>
        </p>
      )}
      {silent > 0 && !finished && (
        <p className="vocal-error">
          Микрофон не услышал голоса — эта попытка не засчитана.{silent > 1 ? ' Проверь доступ к микрофону и чувствительность в настройках.' : ' Нажми «Тест» ещё раз.'}
        </p>
      )}
      <VocalSession
        level={cur.level} cfg={sessionCfg} onCfg={onCfg} practice embedded trainer
        againLabel="🎤 Следующая попытка ›" hideAgain={finished} onRoundDone={onRound}
      />
    </div>
  );
}
