import { useState, useEffect, useSyncExternalStore } from 'react';
import Practice from './components/Practice.jsx';
import InstrumentPractice from './components/InstrumentPractice.jsx';
import Vocal from './components/Vocal.jsx';
import Achievements from './components/Achievements.jsx';
import Trainer from './components/Trainer.jsx';
import { ensureStates, peekStates, voiceRange, getNoMic, getMinutes } from './trainer/store.js';
import { buildPlan } from './trainer/engine.js';
import { localDay, daysWord } from './streak.js';
import { api } from './api.js';
import { subscribe, getData, patchData, isLoading, getError, loadData } from './data.js';
import './index.css';

// screen: 'home' | 'practice' | 'vocal' | 'achievements' | 'trainer'
export default function App() {
  const [screen, setScreen] = useState('home');
  const [trainerWide, setTrainerWide] = useState(false); // на компьютере экраны пения тренера — во всю ширину, как «Вокал»
  // Все данные (серия, тренер, вокал, мелодии) приходят одним запросом при открытии и лежат в общем кэше.
  const data = useSyncExternalStore(subscribe, getData);
  const loading = useSyncExternalStore(subscribe, isLoading);
  const failed = useSyncExternalStore(subscribe, getError);

  const boot = () => { ensureStates().catch(() => {}); };

  useEffect(() => {
    const tg = window.Telegram?.WebApp;
    if (tg) {
      tg.ready();
      tg.expand?.();
      try { tg.disableVerticalSwipes?.(); } catch (e) {}
    }
    boot();
    // серия реально изменилась (позанимались) — обновляем только её и только в кэше
    const onChanged = () => api.getActivity(localDay()).then((a) => patchData((d) => ({ ...d, activity: a }))).catch(() => {});
    window.addEventListener('activity-changed', onChanged);
    return () => window.removeEventListener('activity-changed', onChanged);
    // eslint-disable-next-line
  }, []);

  // приложение пролежало до следующего дня — на главной обновим данные
  useEffect(() => {
    if (screen === 'home' && data && data.day !== localDay()) loadData({ force: true }).catch(() => {});
  }, [screen, data]);

  const streak = data ? data.activity : null;
  const states = data ? peekStates() : null;

  return (
    <div className={`app ${screen === 'vocal' || (screen === 'trainer' && trainerWide) ? 'wide' : ''}`}>
      {screen === 'home' && (
        <div className="screen">
          <h1 style={{ marginBottom: 14 }}>Музыкальные упражнения</h1>
          <StreakBanner streak={streak} loading={loading} failed={failed && !data} onRetry={boot} />
          <button className="card-btn trainer-card" onClick={() => setScreen('trainer')}>
            <span>
              🎯 Тренировка дня
              <span className={`muted ${!states ? 'pulse' : ''}`} style={{ display: 'block', marginTop: 3, fontSize: 13 }}>{trainerSubtitle(states, loading, failed)}</span>
            </span>
            <span className="muted">›</span>
          </button>
          <button className="card-btn" onClick={() => setScreen('practice')}>
            <span>🎧 Свободная практика</span>
            <span className="muted">›</span>
          </button>
          <button className="card-btn" onClick={() => setScreen('instrument')}>
            <span>🎸 Практика на инструменте</span><span className="muted">›</span>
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

      {screen === 'instrument' && <InstrumentPractice onBack={() => setScreen('home')} />}
      {screen === 'practice' && <Practice onBack={() => setScreen('home')} />}

      {screen === 'vocal' && <Vocal onBack={() => setScreen('home')} />}

      {screen === 'trainer' && <Trainer onBack={() => setScreen('home')} onWide={setTrainerWide} />}

      {screen === 'achievements' && <Achievements streak={streak} onBack={() => setScreen('home')} />}
    </div>
  );
}

// Плашка серии на главном экране: пока данных нет — видно, что идёт загрузка, а не что серии нет
function StreakBanner({ streak, loading, failed, onRetry }) {
  if (!streak) {
    if (failed) {
      return (
        <div className="streak-banner idle">
          <span>Нет связи с сервером — серия и прогресс не загружены.</span>
          <button className="link-btn" style={{ textAlign: 'left' }} onClick={onRetry}>повторить</button>
        </div>
      );
    }
    return <div className="streak-banner loading"><span className="pulse">⏳ Загружаю серию и прогресс…</span></div>;
  }
  const { current, today_done: done, frozen } = streak;
  if (current === 0) {
    return <div className="streak-banner idle">Позанимайся сегодня — начнётся новая серия{loading ? <span className="muted pulse"> · обновляю…</span> : null}</div>;
  }
  return (
    <div className="streak-banner">
      <span>🔥 Вы занимаетесь {current} {daysWord(current)} подряд{loading ? <span className="muted pulse"> · обновляю…</span> : null}</span>
      {frozen && <span className="muted">❄ вчерашний пропуск прикрыт заморозкой — позанимайся сегодня</span>}
      {!done && !frozen && <span className="muted">позанимайся сегодня, чтобы не прервать серию</span>}
    </div>
  );
}

// «15 минут · 6 блоков · цель: …» — строка под кнопкой тренировки (с теми же настройками, что и у самой тренировки)
function trainerSubtitle(states, loading, failed) {
  if (!states) return failed ? 'нет связи с сервером' : 'загружаю данные…';
  try {
    const p = buildPlan({ states, today: localDay(), range: voiceRange(), mic: !getNoMic(), length: getMinutes() });
    return `${p.minutes} минут · ${p.blocks.length} блоков · цель: ${p.goal}`;
  } catch (e) {
    return '15 минут · подберу сам';
  }
}
