// Мост между упражнениями «Тренировки дня» и ОБЩИМ интерфейсом пения (components/VocalSession.jsx — тот же экран,
// что в разделе «Вокал»: пианино-клавиатура, блоки нот, красная линия голоса, живой микрофон весь раунд).
// Чистые функции: без React, без аудио (проверяются в session.test.mjs).
import { TOL_BY_STAGE } from './singPlan.js';

// Моторные упражнения со своей оценкой (не «попал в ноты»): attack/dynamics/siren/range показывать в общем
// интерфейсе нечем, поэтому они приостановлены, пока для них не будет такого же экрана. hold — это обычная длинная нота.
export const PAUSED_MOTOR_KINDS = ['attack', 'dynamics', 'siren', 'range'];
export const isPausedSkill = (def) => def.family === 'motor' && PAUSED_MOTOR_KINDS.includes(def.params.kind);

// Режим раунда по стадии опоры. Главный режим — «подпеваешь» (стадия 1): он держится долго (см. PROMOTE_* в engine.js).
// «Фраза → повтор» (стадия 2) и «по памяти» (3+) — по минимуму, пока на подпевании нет хорошей статистики.
export const modeForStage = (stage) => (stage <= 1 ? 'along' : stage === 2 ? 'listenFirst' : 'memory');

// Упражнение (из singExercise/musicExercise) → «уровень» для VocalSession.
// Все события оцениваются (в т.ч. длинная нота «hold», в упражнении она помечена как неоцениваемая — оценивалась отдельно).
// Аккомпанемент: ex.backing (абсолютные MIDI) → полутоны от тоники, чтобы тональность можно было менять на лету.
export function exerciseToLevel(ex, stage, extra = {}) {
  const st = Math.max(1, Math.min(5, stage));
  return {
    id: 0, trainer: true, difficulty: 0,
    name: ex.prompt || 'Упражнение',
    desc: ex.sub || '',
    tol: TOL_BY_STAGE[st - 1],
    bpm: ex.bpm,
    root: ex.tonic,
    events: ex.events.map((e) => ({ semi: e.semi, start: e.start, beats: e.beats })),
    accomp: (ex.backing || []).map((b) => ({ midis: b.midis.map((m) => m - ex.tonic), start: b.start, beats: b.beats })),
    accompAlways: !!ex.backingAlways,
    drone: ex.drone != null ? ex.drone : null,
    ...extra,
  };
}

// Раунд без голоса (микрофон ничего не услышал: не включили, далеко, тишина) — это не промах, а «не записалось»
export const isSilentRound = (notes) => notes.length > 0 && notes.every((r) => r.status === 'none');
