// Горизонтальная клавиатура с подписанными ступенями. keys: [{ m: midi, t: подпись }].
// other — клавиши второго варианта: то, чего в нём нет, подсвечивается жёлтым.
import { isBlackKey, midiName } from '../audio/pitch.js';

const W = 24;
export default function Keys({ keys, other, lit }) {
  const label = new Map(keys.map((k) => [k.m, k.t]));
  const theirs = other && new Set(other.map((k) => k.m));
  const lo = Math.floor(Math.min(...label.keys()) / 12) * 12;
  const hi = Math.floor(Math.max(...label.keys()) / 12) * 12 + 11;
  const white = [], black = [];
  let x = 0;
  for (let m = lo; m <= hi; m++) {
    if (isBlackKey(m)) black.push({ m, x: x - 7, w: 14, h: 52 });
    else { white.push({ m, x, w: W - 1, h: 84 }); x += W; }
  }
  const color = (m) => (m === lit ? '#ff4d6d' : !label.has(m) ? (isBlackKey(m) ? '#222' : '#e8e8e8') : theirs && !theirs.has(m) ? '#eab308' : '#2f7bff');
  const notes = [...label.keys()].sort((a, b) => a - b).map((m) => midiName(m).replace(/-?\d+$/, ''));
  return (
    <>
      <svg viewBox={`0 0 ${x} 84`} style={{ width: '100%', maxWidth: x * 1.4, display: 'block', margin: '8px auto 4px' }}>
        {[...white, ...black].map((k) => (
          <g key={k.m}>
            <rect x={k.x} y={0} width={k.w} height={k.h} fill={color(k.m)} stroke="#000" />
            {label.has(k.m) && <text x={k.x + k.w / 2} y={k.h - 7} textAnchor="middle" fontSize="9" fontWeight="bold" fill="#fff">{label.get(k.m)}</text>}
          </g>
        ))}
      </svg>
      <div className="muted" style={{ textAlign: 'center' }}>{notes.join(' – ')}</div>
    </>
  );
}
