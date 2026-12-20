import { useState } from 'react';
import { LIBRARY, difficultyName, meterText } from '../vocal/library.js';

const ALL = 'all';

// Библиотека мелодий: список по возрастанию сложности. Данные статические (vocal/library.js) — сети не нужно,
// звёзды и рекорды берутся из общего прогресса вокала (progress.levels[level_id]).
export default function VocalLibrary({ progress, ready, onOpen, onBack }) {
  const [diff, setDiff] = useState(ALL);
  const stars = (id) => (progress.levels[id] && progress.levels[id].best_stars) || 0;
  const diffs = [...new Set(LIBRARY.map((e) => e.difficulty))].sort();
  const list = LIBRARY.filter((e) => diff === ALL || e.difficulty === diff)
    .sort((a, b) => a.difficulty - b.difficulty);
  const passed = LIBRARY.filter((e) => stars(e.id) >= 1).length;

  return (
    <div className="screen">
      <button className="back-btn" onClick={onBack}>‹ К вокалу</button>
      <h2>Библиотека мелодий</h2>
      <p className="muted" style={{ marginTop: 4 }}>
        Пройдено: {passed}/{LIBRARY.length}. Тональность каждый раз подбирается под твой диапазон голоса. Все мелодии открыты сразу: «Испытание» даёт очки и звёзды, «Практика» ничего не записывает.
      </p>

      <div style={{ margin: "10px 0" }}>
        <button className={`pill ${diff === ALL ? 'on' : ''}`} onClick={() => setDiff(ALL)}>Все</button>
        {diffs.map((d) => (
          <button key={d} className={`pill ${diff === d ? 'on' : ''}`} onClick={() => setDiff(d)}>{'●'.repeat(d)}</button>
        ))}
      </div>

      {list.map((e) => {
        const p = progress.levels[e.id];
        return (
          <button key={e.id} className="card-btn" disabled={!ready} style={{ opacity: ready ? 1 : 0.5 }} onClick={() => onOpen(e)}>
            <span>
              {e.name}
              <span className="muted" style={{ display: 'block', marginTop: 3 }}>
                {meterText(e.meter)} · {difficultyName(e.difficulty)} · диапазон {e.range} полутонов
              </span>
              <span className="muted" style={{ display: 'block', marginTop: 3 }}>{e.learn}</span>
            </span>
            <span style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
              <span>{'★'.repeat(stars(e.id))}{'☆'.repeat(3 - stars(e.id))}</span>
              <span className="muted" style={{ display: 'block', marginTop: 3 }}>{p ? `рекорд ${p.best_score}` : 'не пройдена'}</span>
            </span>
          </button>
        );
      })}
      <p className="muted">
        Мелодии записаны ступенями от тоники и транспонируются под голос. Если на слух в какой-то мелодии неверная нота — это ошибка нотной записи, напиши, поправим.
      </p>
    </div>
  );
}
