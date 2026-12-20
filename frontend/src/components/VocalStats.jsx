import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { buildMelody, degreeLabel, levelNumber } from '../vocal/levels.js';
import { melodyToLevel } from '../vocal/melody.js';
import { isLibraryId } from '../vocal/library.js';

const RANGES = [[20, '20'], [50, '50'], [200, 'все']];
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);

// Статистика запрашивается только когда раздел раскрыли и только по одному выбранному упражнению —
// на сервер не уходит ничего лишнего. Данные живут только в памяти открытого экрана.
export default function VocalStats({ levels, libraryLevels = [], melodies, getMelody, initialId }) {
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(initialId ?? 0);
  const [range, setRange] = useState(50);
  const [data, setData] = useState(null);
  const [labels, setLabels] = useState([]);
  const [state, setState] = useState('idle'); // idle | loading | error
  const cache = useRef(new Map());

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    (async () => {
      setState('loading');
      try {
        let d = cache.current.get(sel);
        if (!d) {
          d = await api.getVocalStats(sel);
          // подписи нот-ступеней: из уровня или из своей мелодии
          let level = levels.find((l) => l.id === sel) || libraryLevels.find((l) => l.id === sel);
          if (!level && sel >= 1000 && !isLibraryId(sel)) {
            const m = await getMelody(sel - 1000);
            level = m ? melodyToLevel(m) : null;
          }
          d.labels = level ? buildMelody(level, 0, 100).map((n) => degreeLabel(n.semi)) : [];
          cache.current.set(sel, d);
        }
        if (!cancelled) { setData(d); setLabels(d.labels); setState('idle'); }
      } catch (e) {
        if (!cancelled) setState('error');
      }
    })();
    return () => { cancelled = true; };
  }, [open, sel, levels, libraryLevels, getMelody]);

  const pick = (id) => {
    setSel(id);
    try { localStorage.setItem('vocal_stats_sel', String(id)); } catch (e) { /* не страшно */ }
  };

  const att = data ? data.attempts : [];
  const shown = att.slice(-range);
  const hitAll = mean(att.map((a) => a.hit));
  const accAll = mean(att.filter((a) => a.acc != null).map((a) => a.acc));
  const passed = att.length ? att.filter((a) => a.stars > 0).length / att.length : null;
  const last = att.slice(-10), prev = att.slice(-20, -10);
  const trend = last.length >= 3 && prev.length >= 3 ? mean(last.map((a) => a.hit)) - mean(prev.map((a) => a.hit)) : null;

  return (
    <details className="vocal-details" onToggle={(e) => setOpen(e.target.open)}>
      <summary>📈 Статистика по упражнениям</summary>
      <select className="vocal-select" value={sel} onChange={(e) => pick(Number(e.target.value))}>
        {levels.map((l) => <option key={l.id} value={l.id}>{levelNumber(l)}. {l.name}</option>)}
        {libraryLevels.map((l) => <option key={l.id} value={l.id}>Библиотека: {l.name}</option>)}
        {melodies.map((m) => <option key={m.id} value={1000 + m.id}>Моя: {m.name}</option>)}
      </select>

      {state === 'loading' && <p className="muted" style={{ marginTop: 10 }}>Загружаю…</p>}
      {state === 'error' && <p className="vocal-error" style={{ marginTop: 10 }}>Не удалось загрузить статистику. Проверь связь.</p>}

      {data && state === 'idle' && (att.length === 0 ? (
        <p className="muted" style={{ marginTop: 10 }}>По этому упражнению пока нет попыток. Пройди его в режиме «Тест» — и здесь появится динамика.</p>
      ) : (
        <>
          <div className="vocal-kpis">
            <div><b>{pct(hitAll)}</b><span>попадание<br />доля нот «попал»</span></div>
            <div><b>{pct(accAll)}</b><span>точность<br />средняя оценка нот</span></div>
            <div><b>{pct(passed)}</b><span>выполнение<br />пройденных раундов</span></div>
            <div><b>{att.length}</b><span>попыток<br />в истории</span></div>
          </div>
          {trend != null && (
            <p className="muted" style={{ marginTop: 6 }}>
              Последние 10 попыток против 10 до них: попадание {trend >= 0 ? '▲ +' : '▼ '}{Math.round(trend * 100)} п.п.
            </p>
          )}

          <div className="row" style={{ margin: '12px 0 6px', alignItems: 'center' }}>
            <span className="muted" style={{ flex: '0 0 auto' }}>Динамика, последние:</span>
            {RANGES.map(([v, label]) => (
              <button key={v} className={`pill ${range === v ? 'on' : ''}`} style={{ textAlign: 'center' }} onClick={() => setRange(v)}>{label}</button>
            ))}
          </div>
          <Chart attempts={shown} />

          <div className="section-title">По каждой ноте</div>
          <NoteTable notes={data.notes} labels={labels} />
          <p className="muted" style={{ marginTop: 8 }}>
            Попадание — сколько раз нота была засчитана как «попал». В скобках — среднее отклонение в центах (100¢ = полутон), «смещение» показывает, куда ты чаще уходишь: + выше ноты, − ниже. Тренировка участка в статистику не входит.
          </p>
        </>
      ))}
    </details>
  );
}

// График: попадание % (белая линия) и точность % (серая пунктирная) по попыткам
function Chart({ attempts }) {
  if (attempts.length < 2) return <p className="muted">Для графика нужно хотя бы две попытки.</p>;
  const w = 600, h = 170, padL = 30, padB = 6, n = attempts.length;
  const x = (i) => padL + (i / (n - 1)) * (w - padL - 8);
  const y = (v) => 8 + (1 - v) * (h - 8 - padB - 14);
  const line = (key) => {
    const segs = [];
    let cur = [];
    attempts.forEach((a, i) => {
      if (a[key] == null) { if (cur.length) segs.push(cur); cur = []; return; }
      cur.push(`${x(i).toFixed(1)},${y(a[key]).toFixed(1)}`);
    });
    if (cur.length) segs.push(cur);
    return segs;
  };
  const fmt = (t) => new Date(t).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
  return (
    <div className="card" style={{ padding: 10 }}>
      <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height: 190, display: 'block' }}>
        {[0, 0.5, 1].map((v) => (
          <g key={v}>
            <line x1={padL} x2={w - 8} y1={y(v)} y2={y(v)} stroke="#222" strokeWidth="1" />
            <text x={padL - 4} y={y(v) + 4} fill="#666" fontSize="11" textAnchor="end">{Math.round(v * 100)}</text>
          </g>
        ))}
        {line('acc').map((pts, i) => <polyline key={`a${i}`} points={pts.join(' ')} fill="none" stroke="#777" strokeWidth="1.5" strokeDasharray="4 3" />)}
        {line('hit').map((pts, i) => <polyline key={`h${i}`} points={pts.join(' ')} fill="none" stroke="#fff" strokeWidth="2" />)}
        {n <= 60 && attempts.map((a, i) => <circle key={i} cx={x(i)} cy={y(a.hit)} r="2.5" fill="#fff" />)}
        <text x={padL} y={h - 2} fill="#666" fontSize="11">{fmt(attempts[0].t)}</text>
        <text x={w - 8} y={h - 2} fill="#666" fontSize="11" textAnchor="end">{fmt(attempts[n - 1].t)}</text>
      </svg>
      <p className="muted" style={{ marginTop: 4 }}>
        <span style={{ color: '#fff' }}>━</span> попадание, % · <span>╌</span> точность, % · ось: попытки по порядку
      </p>
    </div>
  );
}

function NoteTable({ notes, labels }) {
  if (!notes.length) return <p className="muted">Разбор по нотам появится после первых попыток.</p>;
  const rows = notes.map((n) => ({
    idx: n.idx,
    tries: n.tries,
    hit: n.tries ? n.hits / n.tries : 0,
    abs: n.measured ? n.sum_abs / n.measured : null,
    bias: n.measured ? n.sum_err / n.measured : null,
  }));
  const worst = rows.filter((r) => r.tries >= 3).sort((a, b) => a.hit - b.hit)[0];
  return (
    <div className="vocal-notetable">
      {rows.map((r) => (
        <div key={r.idx} className={`vocal-noterow ${worst && worst.idx === r.idx && r.hit < 0.8 ? 'weak' : ''}`}>
          <span className="vocal-noteno">{r.idx + 1}</span>
          <span className="vocal-notedeg">{labels[r.idx] || '·'}</span>
          <span className="vocal-notebar"><i style={{ width: `${Math.round(r.hit * 100)}%` }} /></span>
          <span className="vocal-notepct">
            {Math.round(r.hit * 100)}% ({r.abs == null ? '—' : `${Math.round(r.abs)}¢`})
          </span>
          <span className="vocal-notebias">
            {r.bias == null || r.tries < 3 ? '' : `смещение ${r.bias > 0 ? '+' : ''}${Math.round(r.bias)}¢`}
          </span>
        </div>
      ))}
    </div>
  );
}
