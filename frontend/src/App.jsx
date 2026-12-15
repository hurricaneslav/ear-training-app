import { useState, useEffect, useRef } from 'react';
import Practice from './components/Practice.jsx';
import Vocal from './components/Vocal.jsx';
import Achievements from './components/Achievements.jsx';
import Trainer from './components/Trainer.jsx';
import { ensureStates, peekStates } from './trainer/store.js';
import { buildPlan } from './trainer/engine.js';
import { localDay, daysWord } from './streak.js';
import { api } from './api.js';
import './index.css';

// screen: 'home' | 'practice' | 'vocal' | 'achievements' | 'trainer'
export default function App() {
  const [screen, setScreen] = useState('home');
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
          <button className="card-btn" onClick={() => setScreen('practice')}>
            <span>🎧 Свободная практика</span>
            <span className="muted">›</span>
          </button>
          <button className="card-btn" onClick={() => setScreen('vocal')}>
            <span>🎤 Вокал — упражнения по уровням</span>
            <span className="muted">›</span>
          </button>
          <button className="card-btn" onClick={() => setScreen('achievements')}>
            <span>🏅 Достижения</span>
            <span className="muted">›</span>
          </button>
        </div>
      )}

      {screen === 'practice' && <Practice onBack={() => setScreen('home')} />}

      {screen === 'vocal' && <Vocal onBack={() => setScreen('home')} />}

      {screen === 'trainer' && <Trainer onBack={() => setScreen('home')} />}

      {screen === 'achievements' && <Achievements streak={streak} onBack={() => setScreen('home')} />}
    </div>
  );
}

// Плашка серии на главном экране
function StreakBanner({ streak }) {
  if (!streak) return null;
  const { current, today_done: done, frozen } = streak;
  if (current === 0) {
    return <div className="streak-banner idle">Позанимайся сегодня — начнётся новая серия</div>;
  }
  return (
    <div className="streak-banner">
      <span>🔥 Вы занимаетесь {current} {daysWord(current)} подряд</span>
      {frozen && <span className="muted">❄ вчерашний пропуск прикрыт заморозкой — позанимайся сегодня</span>}
      {!done && !frozen && <span className="muted">позанимайся сегодня, чтобы не прервать серию</span>}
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
