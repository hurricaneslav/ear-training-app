import { useCallback, useEffect, useState } from 'react';
import VocalSession from './VocalSession.jsx';
import VocalFree from './VocalFree.jsx';
import VocalSettings from './VocalSettings.jsx';
import { LEVELS } from '../vocal/levels.js';
import { loadCfg, saveCfg } from '../vocal/settings.js';
import { setMasterVolume } from '../audio/synth.js';
import { api } from '../api.js';

export default function Vocal({ onBack }) {
  const [levelId, setLevelId] = useState(null);
  const [progress, setProgress] = useState({ levels: {}, total_points: 0 });
  const [history, setHistory] = useState([]);
  const [cfg, setCfg] = useState(loadCfg);

  // патч настроек: сохраняется сразу; функциональное обновление безопасно при вызовах из таймеров
  const onCfg = useCallback((patch) => {
    setCfg((c) => {
      const n = { ...c, ...patch };
      saveCfg(n);
      return n;
    });
  }, []);

  // громкость вокала не должна «протекать» в другие упражнения
  useEffect(() => () => setMasterVolume(1), []);

  const refresh = useCallback(() => {
    api.getVocalProgress().then(setProgress).catch(() => {});
    api.getVocalHistory().then(setHistory).catch(() => {});
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  const stars = (id) => progress.levels[id]?.best_stars || 0;
  const unlocked = (id) => id === 0 || stars(id - 1) >= 1;

  if (levelId === 'free') {
    return <VocalFree cfg={cfg} onCfg={onCfg} onBack={() => setLevelId(null)} />;
  }

  if (levelId != null) {
    const level = LEVELS.find((l) => l.id === levelId);
    return (
      <VocalSession
        key={levelId}
        level={level}
        cfg={cfg}
        onCfg={onCfg}
        hasNext={levelId + 1 < LEVELS.length}
        onBack={() => setLevelId(null)}
        onNext={() => setLevelId(levelId + 1)}
        onSaved={refresh}
      />
    );
  }

  const trend = history.filter((h) => h.avg_abs_cents != null).slice(0, 30).reverse();

  return (
    <div className="screen">
      <button className="back-btn" onClick={onBack}>‹ Назад</button>
      <h2>Вокал — интонирование</h2>
      <p className="muted" style={{ marginTop: 4 }}>
        Всего очков: <b style={{ color: '#fff' }}>{progress.total_points}</b> · пройдено уровней: {LEVELS.filter((l) => stars(l.id) >= 1).length}/{LEVELS.length}
      </p>

      <button className="card-btn" style={{ marginTop: 14 }} onClick={() => setLevelId('free')}>
        <span>
          🎹 Свободный режим
          <span className="muted" style={{ display: 'block', marginTop: 3 }}>Вся клавиатура: пой и смотри, какую ноту берёшь, измерь свой диапазон</span>
        </span>
        <span className="muted">›</span>
      </button>

      <details className="vocal-details" style={{ marginTop: 6 }}>
        <summary>Настройки (тоника, звук, октава, непрерывный режим, микрофон)</summary>
        <VocalSettings cfg={cfg} onCfg={onCfg} />
      </details>

      <div className="section-title">Уровни</div>
      {LEVELS.map((l) => {
        const open = unlocked(l.id);
        const p = progress.levels[l.id];
        return (
          <button key={l.id} className="card-btn" disabled={!open} style={{ opacity: open ? 1 : 0.4 }} onClick={() => setLevelId(l.id)}>
            <span>
              {l.id}. {l.name}
              <span className="muted" style={{ display: 'block', marginTop: 3 }}>{l.desc} · ±{l.tol}¢</span>
            </span>
            <span style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
              {open ? (
                <>
                  <span>{'★'.repeat(stars(l.id))}{'☆'.repeat(3 - stars(l.id))}</span>
                  <span className="muted" style={{ display: 'block', marginTop: 3 }}>{p ? `рекорд ${p.best_score}` : 'не пройден'}</span>
                </>
              ) : '🔒'}
            </span>
          </button>
        );
      })}
      <p className="muted">Следующий уровень открывается после получения хотя бы одной звезды на предыдущем.</p>

      <div className="section-title">Динамика</div>
      {trend.length < 2 ? (
        <p className="muted">Пройди хотя бы два теста — здесь появится график средней ошибки по времени.</p>
      ) : (
        <Trend values={trend.map((h) => h.avg_abs_cents)} />
      )}
      {history.slice(0, 6).map((h) => (
        <div key={h.id} className="vocal-hist">
          <span>{new Date(h.created_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
          <span>ур. {h.level_id} · {'★'.repeat(h.stars)}{'☆'.repeat(3 - h.stars)}</span>
          <span>{h.avg_abs_cents == null ? '—' : Math.round(h.avg_abs_cents) + '¢'} · +{h.score}</span>
        </div>
      ))}
    </div>
  );
}

// Средняя ошибка по тестам (чем ниже линия, тем точнее пение)
function Trend({ values }) {
  const w = 300, h = 70, max = Math.max(50, ...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - (v / max) * (h - 6) - 3}`).join(' ');
  return (
    <div className="card" style={{ padding: 10 }}>
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ width: '100%', height: 70, display: 'block' }}>
        <polyline points={pts} fill="none" stroke="#fff" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <p className="muted" style={{ marginTop: 6 }}>
        Средняя ошибка за тест, последние {values.length}: сейчас {Math.round(values[values.length - 1])}¢ (было {Math.round(values[0])}¢). Ниже — точнее.
      </p>
    </div>
  );
}
