import { MEDALS, daysWord } from '../streak.js';

export default function Achievements({ streak, onBack }) {
  const s = streak || { current: 0, best: 0, total: 0, today_done: false };
  const loadingStreak = !streak;
  const next = MEDALS.find((m) => s.best < m.days);
  // прогресс к следующей медали показываем по текущей серии (лучшая уже учтена в полученных)
  const toNext = next ? Math.min(1, s.current / next.days) : 1;

  return (
    <div className="screen">
      <button className="back-btn" onClick={onBack}>‹ Назад</button>
      <h2>Достижения</h2>
      {loadingStreak && <p className="muted pulse loading-line">⏳ Загружаю серию…</p>}
      <p className="muted" style={{ marginTop: 4 }}>
        Текущая серия: <b style={{ color: '#fff' }}>{s.current} {daysWord(s.current)}</b> · лучшая: {s.best} {daysWord(s.best)} · всего дней с занятиями: {s.total}
      </p>

      <div className="section-title">Медали за занятия подряд</div>
      <div className="medal-grid">
        {MEDALS.map((m) => {
          const got = s.best >= m.days;
          return (
            <div key={m.days} className={`medal ${got ? '' : 'locked'}`}>
              <div className="medal-icon">{m.icon}</div>
              <div className="medal-title">{m.title}</div>
              <div className="muted">{m.days} {daysWord(m.days)} подряд</div>
              <div className="medal-state">{got ? 'получена' : '🔒'}</div>
            </div>
          );
        })}
      </div>

      {next && (
        <div className="card" style={{ marginTop: 14 }}>
          <div>Следующая медаль — «{next.title}»: {s.current} из {next.days} {daysWord(next.days)}</div>
          <div className="progress-bar-track" style={{ margin: '8px 0 0' }}>
            <div className="progress-bar-fill" style={{ width: `${Math.round(toNext * 100)}%` }} />
          </div>
        </div>
      )}
      <p className="muted" style={{ marginTop: 12 }}>
        Днём с занятием считается любой завершённый раунд в вокале (в том числе в практике) или ответ в блоке слуха. Раз в неделю один пропущенный день не обнуляет серию (заморозка срабатывает сама, ❄). Если пропустить больше, серия начинается заново, но полученные медали остаются.
      </p>
    </div>
  );
}
