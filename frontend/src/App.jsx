import { useState, useEffect, useRef } from 'react';
import IntervalsSettings from './components/IntervalsSettings.jsx';
import IntervalsExercise from './components/IntervalsExercise.jsx';
import Vocal from './components/Vocal.jsx';
import Achievements from './components/Achievements.jsx';
import Trainer from './components/Trainer.jsx';
import { ensureStates, peekStates } from './trainer/store.js';
import { buildPlan } from './trainer/engine.js';
import { localDay, daysWord } from './streak.js';
import { createInitialProgress, computeUnlockedIds, DEFAULT_ENABLED, UNLOCK_ORDER } from './audio/exerciseEngine.js';
import { api } from './api.js';
import './index.css';

const DEFAULT_SETTINGS = {
  enabled_intervals: [...DEFAULT_ENABLED],
  fixed_root: null,
  direction_mode: 'both',
  instrument: 'piano',
};

// screen: 'home' | 'ear-tab' | 'interval-settings' | 'interval-exercise' | 'vocal' | 'achievements' | 'trainer'
export default function App() {
  const [screen, setScreen] = useState('home');
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [progress, setProgress] = useState(createInitialProgress(DEFAULT_ENABLED));
  const [loaded, setLoaded] = useState(false);
  const [streak, setStreak] = useState(null); // { current, best, total, today_done }
  const streakDayRef = useRef('');
  const [trainerStates, setTrainerStates] = useState(peekStates()); // для строки превью под кнопкой «Тренировка дня»

  const loadStreak = () => {
    const today = localDay();
    streakDayRef.current = today;
    api.getActivity(today).then(setStreak).catch(() => {});
  };

  useEffect(() => {
    const tg = window.Telegram?.WebApp;
    if (tg) {
      tg.ready();
      tg.expand?.();
      try { tg.disableVerticalSwipes?.(); } catch (e) {}
    }

    Promise.all([api.getSettings().catch(() => DEFAULT_SETTINGS), api.getProgress().catch(() => ({}))])
      .then(([s, p]) => {
        setSettings(s);
        // добираем прогресс дефолтными нулями для интервалов, у которых ещё нет записи
        const merged = createInitialProgress(UNLOCK_ORDER);
        Object.assign(merged, p);
        setProgress(merged);
        setLoaded(true);
      });

    loadStreak();
    ensureStates().then(setTrainerStates).catch(() => {});
    window.addEventListener('activity-changed', loadStreak);
    return () => window.removeEventListener('activity-changed', loadStreak);
  }, []);

  // если приложение открыто давно и наступил новый день — при возврате на главную обновим серию
  useEffect(() => {
    if (screen === 'home' && streakDayRef.current && streakDayRef.current !== localDay()) loadStreak();
    if (screen === 'home' && peekStates()) setTrainerStates(peekStates()); // после тренировки состояние обновилось
  }, [screen]);

  const unlockedIds = computeUnlockedIds(settings.enabled_intervals, progress);

  const saveSettings = (next) => {
    setSettings(next);
    api.putSettings(next).catch(() => {});
  };

  if (!loaded) {
    return <div className="app screen center-col"><p className="muted">Загрузка…</p></div>;
  }

  return (
    <div className={`app ${screen === 'vocal' ? 'wide' : ''}`}>
      {screen === 'home' && (
        <div className="screen">
          <h1 style={{ marginBottom: 14 }}>Музыкальные упражнения</h1>
          <StreakBanner streak={streak} />
          <button className="card-btn trainer-card" onClick={() => setScreen('trainer')}>
            <span>
              🎯 Тренировка дня
              <span className="muted" style={{ display: 'block', marginTop: 3, fontSize: 13 }}>{trainerSubtitle(trainerStates)}</span>
            </span>
            <span className="muted">›</span>
          </button>
          <button className="card-btn" onClick={() => setScreen('ear-tab')}>
            <span>🎧 Развитие слуха</span>
            <span className="muted">›</span>
          </button>
          <button className="card-btn" onClick={() => setScreen('vocal')}>
            <span>🎤 Вокал — интонирование</span>
            <span className="muted">›</span>
          </button>
          <button className="card-btn" onClick={() => setScreen('achievements')}>
            <span>🏅 Достижения</span>
            <span className="muted">›</span>
          </button>
        </div>
      )}

      {screen === 'ear-tab' && (
        <div className="screen">
          <button className="back-btn" onClick={() => setScreen('home')}>‹ Назад</button>
          <h2 style={{ marginBottom: 16 }}>Развитие слуха</h2>
          <button className="card-btn" onClick={() => setScreen('interval-settings')}>
            <span>Интервалы</span>
            <span className="muted">›</span>
          </button>
        </div>
      )}

      {screen === 'interval-settings' && (
        <IntervalsSettings
          settings={settings}
          onChange={saveSettings}
          onStart={() => setScreen('interval-exercise')}
          onBack={() => setScreen('ear-tab')}
        />
      )}

      {screen === 'interval-exercise' && (
        <IntervalsExercise
          settings={settings}
          unlockedIds={unlockedIds}
          progress={progress}
          setProgress={setProgress}
          onBack={() => setScreen('interval-settings')}
        />
      )}

      {screen === 'vocal' && <Vocal onBack={() => setScreen('home')} />}

      {screen === 'trainer' && <Trainer onBack={() => setScreen('home')} />}

      {screen === 'achievements' && <Achievements streak={streak} onBack={() => setScreen('home')} />}
    </div>
  );
}

// Плашка серии на главном экране
function StreakBanner({ streak }) {
  if (!streak) return null;
  const { current, today_done: done } = streak;
  if (current === 0) {
    return <div className="streak-banner idle">Позанимайся сегодня — начнётся новая серия</div>;
  }
  return (
    <div className="streak-banner">
      <span>🔥 Вы занимаетесь {current} {daysWord(current)} подряд</span>
      {!done && <span className="muted">позанимайся сегодня, чтобы не прервать серию</span>}
    </div>
  );
}

// «15 минут · 6 блоков · цель: …» — строка под кнопкой тренировки
function trainerSubtitle(states) {
  if (!states) return '15 минут · подберу сам';
  try {
    const p = buildPlan({ states, today: localDay() });
    return `${p.minutes} минут · ${p.blocks.length} блоков · цель: ${p.goal}`;
  } catch (e) {
    return '15 минут · подберу сам';
  }
}
