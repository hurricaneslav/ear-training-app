import { useState, useRef } from 'react';
import VocalSession from './VocalSession.jsx';
import { ORDERED_LEVELS } from '../vocal/levels.js';
import { loadCfg, saveCfg } from '../vocal/settings.js';

const ROUNDS = 2;
// стадии пения в v1: 1 — подпеваю, 2 — фраза → повтор, 3 — по памяти
const MODE_BY_STAGE = { 1: 'along', 2: 'listenFirst', 3: 'memory' };
const TOL_BY_STAGE = { 1: 50, 2: 50, 3: 35 }; // не строже, чем заложено в уровне

// Блок пения: два раунда выбранного уровня. Раунды идут в «зачёт» (очки и статистика) как обычно.
// Результат раунда для навыка = доля попаданий в раунде.
export default function VocalBlock({ block, onDone }) {
  const level = ORDERED_LEVELS.find((l) => `V:level:${l.id}` === block.skillId);
  const stage = Math.max(1, Math.min(3, block.stage));
  const [cfg, setCfg] = useState(() => {
    const saved = loadCfg();
    const lo = saved.keyLo, hi = saved.keyHi;
    return { ...saved, testMode: MODE_BY_STAGE[stage], continuous: false, autoKey: 'fixed',
      tonic: lo + Math.floor(Math.random() * (hi - lo + 1)) }; // тональность меняется от блока к блоку
  });
  const [done, setDone] = useState(0);
  const resultsRef = useRef([]);
  const lv = { ...level, tol: Math.max(level.tol, TOL_BY_STAGE[stage]) };

  const onCfg = (patch) => {
    setCfg((c) => {
      const next = { ...c, ...patch };
      const { testMode, continuous, autoKey, ...keep } = next; // режим блока задаёт стадия, его не сохраняем
      saveCfg({ ...loadCfg(), ...keep });
      return next;
    });
  };

  const finish = () => onDone([{ skillId: block.skillId, results: resultsRef.current }], { rounds: resultsRef.current.length });

  return (
    <div>
      <div className="vocal-block-bar">
        <span>Раунд {Math.min(done + 1, ROUNDS)} из {ROUNDS}</span>
        {done >= 1 && (
          <button className={`big-btn ${done >= ROUNDS ? 'primary' : ''}`} style={{ margin: 0, width: 'auto', padding: '8px 16px' }} onClick={finish}>
            {done >= ROUNDS ? 'Блок готов ›' : 'Закончить блок ›'}
          </button>
        )}
      </div>
      <VocalSession
        key="block"
        level={lv}
        cfg={cfg}
        onCfg={onCfg}
        embedded
        onRoundDone={(summary) => { resultsRef.current.push(summary.hitRate); setDone(resultsRef.current.length); }}
        onSaved={() => {}}
        onBack={() => {}}
        onNext={() => {}}
        hasNext={false}
      />
    </div>
  );
}
