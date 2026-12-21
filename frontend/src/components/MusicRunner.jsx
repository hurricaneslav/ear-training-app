import { useEffect, useRef, useState } from 'react';
import TrainerSing from './TrainerSing.jsx';
import { api } from '../api.js';
import { LEVELS } from '../vocal/levels.js';
import {
  levelItem, melodyItem, libraryItem, itemFits, pickMusic, musicExercise, musicAttempts, MUSIC_STAGES,
} from '../trainer/music.js';
import { pushMusicRecent } from '../trainer/store.js';
import { libraryEntryById } from '../vocal/library.js';

const melodyCache = new Map(); // ноты уже открытых мелодий — запрашиваем один раз за запуск приложения

// Музыкальный блок: короткая мелодия в тональности под диапазон голоса. Попытки идут с уходом опоры:
// подпеваешь → эхо → по памяти. Прогресс навыков не меняется — это блок «спеть музыку целиком».
export default function MusicRunner({ block, range, onDone, onSkip }) {
  const [state, setState] = useState({ phase: 'loading' }); // loading | ready | error
  const keyRef = useRef(null); // тональность выбираем один раз: все попытки блока — в одной

  useEffect(() => {
    let alive = true;
    (async () => {
      const desc = block.music;
      let item = null, note = '';
      try {
        if (desc.kind === 'level') item = levelItem(LEVELS.find((l) => l.id === desc.levelId));
        else if (desc.kind === 'library') item = libraryItem(libraryEntryById(desc.libId));
        else {
          let m = melodyCache.get(desc.melodyId);
          if (!m) { m = await api.getMelody(desc.melodyId); melodyCache.set(desc.melodyId, m); }
          item = melodyItem(m);
          if (!itemFits(item, range)) { item = null; note = `«${desc.name}» не помещается в твой диапазон голоса — взял другую мелодию.`; }
        }
      } catch (e) { note = 'Не удалось загрузить твою мелодию — взял другую.'; }
      if (!item) { // запасной вариант: мелодия из встроенных уровней, которая влезает в диапазон
        const alt = pickMusic({ range, melodies: [], avoid: desc });
        if (alt && alt.kind === 'level') item = levelItem(LEVELS.find((l) => l.id === alt.levelId));
        else if (alt && alt.kind === 'library') item = libraryItem(libraryEntryById(alt.libId));
      }
      if (!alive) return;
      if (!item) { setState({ phase: 'error' }); return; }
      const { attempts } = musicAttempts(item, range);
      setState({ phase: 'ready', item, attempts, note });
    })();
    return () => { alive = false; };
    // eslint-disable-next-line
  }, []);

  if (state.phase === 'loading') return <p className="muted">Загружаю мелодию…</p>;
  if (state.phase === 'error') {
    return (
      <div>
        <p className="vocal-error">Не нашёл мелодию, которая помещается в твой диапазон голоса. Расширь диапазон в настройках тренировки.</p>
        <button className="big-btn" onClick={onSkip}>Пропустить</button>
      </div>
    );
  }

  const { item, attempts, note } = state;
  const makeExercise = (stage, ctx) => {
    // одна тональность на весь блок: не «уходим» от тоники, которую выбрали на первой попытке
    const e = musicExercise(item, stage, { ...ctx, avoid: [], fixedTonic: keyRef.current });
    if (e && keyRef.current == null) keyRef.current = e.tonic;
    return e;
  };
  const done = (items, info) => { pushMusicRecent(item.key); onDone(items, info); }; // что реально пели — то и «недавнее»
  return (
    <div>
      {note && <p className="muted" style={{ margin: '0 0 8px' }}>{note}</p>}
      <p className="muted" style={{ margin: '0 0 8px' }}>
        Мелодия «{item.name}» · {attempts} {attempts < 5 ? 'попытки' : 'попыток'}: в основном подпеваешь; в конце — один раз «фраза → повтор» и один раз по памяти.
      </p>
      <TrainerSing block={{ ...block, skillId: null, title: item.name }} range={range} onDone={done} onSkip={onSkip}
        makeExercise={makeExercise} stages={MUSIC_STAGES} attempts={attempts} />
    </div>
  );
}
