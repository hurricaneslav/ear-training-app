import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import VocalSession from './VocalSession.jsx';
import VocalFree from './VocalFree.jsx';
import VocalSettings, { TONIC_MIN, TONIC_MAX } from './VocalSettings.jsx';
import VocalStats from './VocalStats.jsx';
import MelodyEditor from './MelodyEditor.jsx';
import VocalLibrary from './VocalLibrary.jsx';
import { ORDERED_LEVELS, levelNumber, levelTitle } from '../vocal/levels.js';
import { LIBRARY, LIBRARY_LEVELS, libraryLevel, libraryTonic } from '../vocal/library.js';
import { voiceRange } from '../trainer/store.js';
import { melodyToLevel } from '../vocal/melody.js';
import { loadCfg, saveCfg } from '../vocal/settings.js';
import { setMasterVolume } from '../audio/synth.js';
import { midiName } from '../audio/pitch.js';
import { api } from '../api.js';
import { subscribe, getData, patchData, loadData, isLoading } from '../data.js';

export default function Vocal({ onBack }) {
  // view: null (список) | 'free' | 'library' | { type: 'choose', level, locked, from?, note? } | { type: 'level', level, practice, from? } | { type: 'editor', melody }
  // from: 'library' — вернуться в библиотеку, а не в общий список
  const [view, setView] = useState(null);
  // Прогресс и список мелодий — из общего кэша (загружается один раз при открытии приложения), экран открывается сразу
  const data = useSyncExternalStore(subscribe, getData);
  const syncing = useSyncExternalStore(subscribe, isLoading);
  const ready = !!data;
  const melodies = (data && data.melodies) || []; // только описания (без нот) — список дешёвый
  const progress = (data && data.vocal) || { levels: {}, total_points: 0 };
  const setProgress = (p) => patchData((d) => ({ ...d, vocal: typeof p === 'function' ? p(d.vocal || { levels: {}, total_points: 0 }) : p }));
  const setMelodies = (m) => patchData((d) => ({ ...d, melodies: m }));
  const [cfg, setCfg] = useState(loadCfg);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const melodyCache = useRef(new Map()); // ноты открытых мелодий — запрашиваем один раз

  // патч настроек: сохраняется локально сразу; функциональное обновление безопасно при вызовах из таймеров
  const onCfg = useCallback((patch) => {
    setCfg((c) => {
      const n = { ...c, ...patch };
      saveCfg(n);
      return n;
    });
  }, []);

  // громкость вокала не должна «протекать» в другие упражнения
  useEffect(() => () => setMasterVolume(1), []);

  // Если копия устарела (или её ещё нет) — один запрос за всем сразу; свежая копия — без сети
  useEffect(() => { loadData().catch(() => {}); }, []);
  const reloadMelodies = () => api.getMelodies().then(setMelodies).catch(() => {});

  // Результат раунда обновляет счёт локально — повторно спрашивать сервер не нужно
  const onAttempt = useCallback((levelId, { points, stars }) => {
    setProgress((p) => {
      const cur = p.levels[levelId] || { best_score: 0, best_stars: 0, attempts: 0 };
      const next = { best_score: Math.max(cur.best_score, points), best_stars: Math.max(cur.best_stars, stars), attempts: cur.attempts + 1 };
      const levels = { ...p.levels, [levelId]: next };
      return { levels, total_points: Object.values(levels).reduce((a, l) => a + l.best_score, 0) };
    });
  }, []);

  const stars = (id) => progress.levels[id]?.best_stars || 0;
  // Уровень открыт, если он первый, пройден предыдущий — или ты уже прошёл что-то дальше
  // (так вклинивание новых уровней в середину не закрывает то, что ты уже открыл).
  const unlocked = (i) => {
    if (i === 0 || stars(ORDERED_LEVELS[i - 1].id) >= 1) return true;
    return ORDERED_LEVELS.slice(i).some((l) => stars(l.id) >= 1);
  };

  const getMelody = useCallback(async (id) => {
    if (melodyCache.current.has(id)) return melodyCache.current.get(id);
    const m = await api.getMelody(id);
    melodyCache.current.set(id, m);
    return m;
  }, []);

  // открыть свою мелодию: тоника = её первая нота, чтобы она звучала как записана (транспонировать можно дальше)
  const openMelody = async (summary) => {
    setBusy(true); setError('');
    try {
      const level = melodyToLevel(await getMelody(summary.id));
      onCfg({ tonic: Math.max(TONIC_MIN, Math.min(TONIC_MAX, level.root)) });
      setView({ type: 'choose', level, locked: false });
    } catch (e) { setError('Не удалось загрузить мелодию. Проверь связь.'); }
    setBusy(false);
  };
  // открыть мелодию из библиотеки: тональность подбирается под диапазон голоса (все ноты внутри него);
  // сменить тонику можно в настройках — как у остальных уровней
  const openLibrary = (entry) => {
    const { tonic, fits } = libraryTonic(entry, voiceRange(), { min: TONIC_MIN, max: TONIC_MAX });
    onCfg({ tonic });
    setView({
      type: 'choose', level: libraryLevel(entry), locked: false, from: 'library', entry,
      note: fits ? null : 'Мелодия шире твоего диапазона голоса — часть нот будет на краю или за ним. Диапазон можно уточнить в свободном режиме.',
    });
  };
  const editMelody = async (summary) => {
    setBusy(true); setError('');
    try { setView({ type: 'editor', melody: await getMelody(summary.id) }); }
    catch (e) { setError('Не удалось загрузить мелодию. Проверь связь.'); }
    setBusy(false);
  };
  const saveMelody = async (payload, existing) => {
    if (existing) { await api.updateMelody(existing.id, payload); melodyCache.current.delete(existing.id); }
    else await api.createMelody(payload);
    await reloadMelodies();
    if (existing) api.getVocalProgress().then(setProgress).catch(() => {}); // если ноты менялись, сервер сбросил прогресс
    setView(null);
  };
  const removeMelody = async (m) => {
    try { await api.deleteMelody(m.id); } catch (e) { /* уже удалена */ }
    melodyCache.current.delete(m.id);
    await reloadMelodies();
    api.getVocalProgress().then(setProgress).catch(() => {});
    setView(null);
  };

  if (view === 'library') {
    return <VocalLibrary progress={progress} ready={ready} onOpen={openLibrary} onBack={() => setView(null)} />;
  }

  if (view === 'free') {
    return <VocalFree cfg={cfg} onCfg={onCfg} onBack={() => setView(null)} />;
  }

  if (view && view.type === 'editor') {
    return (
      <MelodyEditor
        key={view.melody ? view.melody.id : 'new'}
        melody={view.melody}
        cfg={cfg}
        onSave={(payload) => saveMelody(payload, view.melody)}
        onDelete={() => removeMelody(view.melody)}
        onBack={() => setView(null)}
      />
    );
  }

  // Перед входом в упражнение: «Испытание» (очки, звёзды, статистика) или «Практика» (ничего не записывается)
  if (view && view.type === 'choose') {
    const level = view.level;
    const p = progress.levels[level.id];
    const st = stars(level.id);
    return (
      <div className="screen">
        <button className="back-btn" onClick={() => setView(view.from === 'library' ? 'library' : null)}>{view.from === 'library' ? '‹ К библиотеке' : '‹ К уровням'}</button>
        <h2>{levelTitle(level)}</h2>
        <p className="muted" style={{ marginTop: 4 }}>
          {level.desc} · допуск ±{level.tol}¢
          {p ? ` · ${'★'.repeat(st)}${'☆'.repeat(3 - st)} рекорд ${p.best_score}` : ' · ещё не пройден'}
        </p>
        {view.entry && (
          <p className="muted" style={{ marginTop: 6 }}>
            Тональность подобрана под твой диапазон: тоника {midiName(cfg.tonic)}.{' '}
            {view.entry.verified === 'sources' ? 'Нотная запись сверена с публичными источниками.' : 'Нотная запись сделана по памяти (общеизвестная мелодия) и ещё не сверена с нотами — если слышишь неверную ноту, это ошибка записи, а не твоя.'}
            {view.entry.partial ? ' Записана только первая половина песни.' : ''}
          </p>
        )}
        {view.note && <p className="vocal-error" style={{ marginTop: 6 }}>{view.note}</p>}

        <button
          className="card-btn mode-btn"
          style={{ marginTop: 16, opacity: view.locked ? 0.4 : 1 }}
          disabled={view.locked}
          onClick={() => setView({ type: 'level', level, practice: false, from: view.from })}
        >
          <span>
            🏆 Испытание
            <span className="muted" style={{ display: 'block', marginTop: 3 }}>
              {view.locked
                ? 'Откроется после первой звезды на предыдущем уровне'
                : 'Раунды засчитываются: очки, звёзды, рекорд и статистика'}
            </span>
          </span>
          <span className="muted">{view.locked ? '🔒' : '›'}</span>
        </button>
        <button className="card-btn mode-btn" onClick={() => setView({ type: 'level', level, practice: true, from: view.from })}>
          <span>
            🎯 Практика
            <span className="muted" style={{ display: 'block', marginTop: 3 }}>
              Просто тренируешься: все настройки и подсказки те же, но очки, звёзды и статистика не пишутся. Доступна на любом уровне
            </span>
          </span>
          <span className="muted">›</span>
        </button>
      </div>
    );
  }

  if (view && view.type === 'level') {
    const level = view.level;
    const practice = !!view.practice;
    const i = ORDERED_LEVELS.findIndex((l) => l.id === level.id);
    const nxt = !level.custom && !level.library && i >= 0 ? ORDERED_LEVELS[i + 1] || null : null;
    return (
      <VocalSession
        key={`${level.id}${practice ? 'p' : ''}`}
        level={level}
        cfg={cfg}
        onCfg={onCfg}
        practice={practice}
        hasNext={!!nxt}
        onBack={() => setView(view.from === 'library' ? 'library' : null)}
        onNext={() => nxt && setView({ type: 'level', level: nxt, practice: false })}
        onSaved={onAttempt}
      />
    );
  }

  const passedCount = ORDERED_LEVELS.filter((l) => stars(l.id) >= 1).length;
  const initialStats = Number(localStorage.getItem('vocal_stats_sel')) || ORDERED_LEVELS[0].id;

  return (
    <div className="screen">
      <button className="back-btn" onClick={onBack}>‹ Назад</button>
      <h2>Вокал — интонирование</h2>
      <p className="muted" style={{ marginTop: 4 }}>
        {ready
          ? <>Всего очков: <b style={{ color: '#fff' }}>{progress.total_points}</b> · пройдено уровней: {passedCount}/{ORDERED_LEVELS.length} · своих мелодий: {melodies.length}{syncing ? <span className="pulse"> · обновляю…</span> : null}</>
          : <span className="pulse">⏳ Загружаю прогресс и список мелодий…</span>}
      </p>

      <button className="card-btn" style={{ marginTop: 14 }} onClick={() => setView('free')}>
        <span>
          🎹 Свободный режим
          <span className="muted" style={{ display: 'block', marginTop: 3 }}>Вся клавиатура: пой и смотри, какую ноту берёшь, измерь свой диапазон</span>
        </span>
        <span className="muted">›</span>
      </button>

      <button className="card-btn" onClick={() => setView('library')}>
        <span>
          📚 Библиотека мелодий
          <span className="muted" style={{ display: 'block', marginTop: 3 }}>
            Народные и классические мелодии (Happy Birthday, Ode to Joy, Silent Night…) — в тональности под твой голос
          </span>
        </span>
        <span className="muted">{LIBRARY.filter((e) => stars(e.id) >= 1).length}/{LIBRARY.length} ›</span>
      </button>

      <details className="vocal-details" style={{ marginTop: 6 }}>
        <summary>Настройки (тоника, звук, режим теста, октава, непрерывный режим, микрофон)</summary>
        <VocalSettings cfg={cfg} onCfg={onCfg} />
      </details>

      <div className="section-title">Уровни — по нарастанию сложности</div>
      {ORDERED_LEVELS.map((l, i) => {
        const open = unlocked(i);
        const p = progress.levels[l.id];
        return (
          <button key={l.id} className="card-btn" disabled={!ready} style={{ opacity: !ready ? 0.5 : open ? 1 : 0.55 }} onClick={() => setView({ type: 'choose', level: l, locked: !open })}>
            <span>
              {levelNumber(l)}. {l.name}
              <span className="muted" style={{ display: 'block', marginTop: 3 }}>{l.desc}</span>
            </span>
            <span style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
              {!ready ? <span className="muted pulse">…</span> : open ? (
                <>
                  <span>{'★'.repeat(stars(l.id))}{'☆'.repeat(3 - stars(l.id))}</span>
                  <span className="muted" style={{ display: 'block', marginTop: 3 }}>{p ? `рекорд ${p.best_score}` : 'не пройден'}</span>
                </>
              ) : '🔒'}
            </span>
          </button>
        );
      })}
      <p className="muted">Следующий уровень в «Испытании» открывается после первой звезды на предыдущем. Закрытые уровни можно свободно тренировать в режиме «Практика».</p>

      <div className="section-title">Мои мелодии</div>
      {error && <p className="vocal-error">{error}</p>}
      {melodies.map((m) => {
        const lid = 1000 + m.id;
        const p = progress.levels[lid];
        return (
          <div key={m.id} className="row" style={{ marginBottom: 8, alignItems: 'stretch' }}>
            <button className="card-btn" style={{ marginBottom: 0 }} disabled={busy} onClick={() => openMelody(m)}>
              <span>
                {m.name}
                <span className="muted" style={{ display: 'block', marginTop: 3 }}>{m.note_count} нот · {Math.round(m.bpm)} BPM</span>
              </span>
              <span style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                <span>{'★'.repeat(stars(lid))}{'☆'.repeat(3 - stars(lid))}</span>
                <span className="muted" style={{ display: 'block', marginTop: 3 }}>{p ? `рекорд ${p.best_score}` : 'не пройдена'}</span>
              </span>
            </button>
            <button className="pill" style={{ flex: '0 0 90px', textAlign: 'center', margin: 0 }} disabled={busy} onClick={() => editMelody(m)}>✎ Изменить</button>
          </div>
        );
      })}
      <button className="card-btn" onClick={() => setView({ type: 'editor', melody: null })}>
        <span>
          ➕ Новая мелодия
          <span className="muted" style={{ display: 'block', marginTop: 3 }}>Нарисовать в редакторе, загрузить MIDI-файл или записать с MIDI-клавиатуры (распознавание вокала из аудио — экспериментальное)</span>
        </span>
        <span className="muted">›</span>
      </button>

      <div className="section-title">Статистика</div>
      <VocalStats levels={ORDERED_LEVELS} libraryLevels={LIBRARY_LEVELS} melodies={melodies} getMelody={getMelody} initialId={initialStats} />
    </div>
  );
}
