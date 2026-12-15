// План одной попытки пения: что звучит и когда, что оцениваем, что показываем — в зависимости от стадии опоры.
// Чистая функция (без аудио и DOM): её исполняет SingRunner, её же проверяют юнит-тесты.
//
// Стадии опоры (концепция, раздел 5):
//  1 подпеваю: звучит эталон вместе с тобой, всё видно, след голоса виден
//  2 эхо:      сначала приложение играет материал, потом поёшь ты; опора (бурдон/гармония) звучит, след виден
//  3 цель:     звучит только тоника/бурдон; цель на экране, след скрыт до конца попытки
//  4 название: тоника звучит коротко перед попыткой; на экране только текст («малая секста вниз»)
//  5 без опоры: тональность названа, тоника звучит только в начале блока; всё из головы
export const TOL_BY_STAGE = [50, 50, 35, 25, 20];
export const STAGE_NAME = ['подпеваешь', 'эхо', 'только цель', 'только название', 'без опоры'];

export function planAttempt(ex, stage, { firstAttempt = true, tonicChanged = false } = {}) {
  const st = Math.max(1, Math.min(5, stage));
  const beat = 60 / ex.bpm;
  const endBeat = Math.max(0, ...ex.events.map((e) => e.start + e.beats), ...(ex.path || []).map((p) => p.beat));
  const total = endBeat > 0 ? endBeat * beat : 10; // упражнение без нот (диапазон) — 10 секунд на звучание
  const sounds = [];
  const push = (voice, midis, start, dur) => sounds.push({ voice, midis, start, dur });

  let cur = 0.2;
  const cueLen = Math.max(1.2, (ex.cueBeats || 1.5) * beat);
  const playCue = st < 5 || firstAttempt || tonicChanged;
  if (playCue) { push('cue', [ex.tonic], cur, cueLen); cur += cueLen + 0.4; } else cur = 1.2;

  const preview = st === 2 || (ex.preview && st >= 2);
  let previewWin = null;
  if (preview) {
    const ps = cur;
    ex.events.forEach((e) => push('ref', [ex.tonic + e.semi], ps + e.start * beat, e.beats * beat * 0.92));
    (ex.backing || []).forEach((b) => push('backing', b.midis, ps + b.start * beat, b.beats * beat * 0.95));
    previewWin = { start: ps, end: ps + total };
    cur = ps + total + 0.7;
    if (st < 5) { push('cue', [ex.tonic], cur, 0.9); cur += 1.2; } else cur += 0.5; // напоминание тоники перед повтором
  }

  const singStart = cur;
  const singEnd = singStart + total;
  if (st === 1) ex.events.forEach((e) => push('ref', [ex.tonic + e.semi], singStart + e.start * beat, e.beats * beat * 0.92));
  if (ex.drone != null && (st <= 3 || ex.droneAlways)) {
    const from = playCue ? 0.2 : Math.max(0.2, singStart - 0.3);
    push('drone', [ex.tonic + ex.drone], from, singEnd - from + 0.2);
  }
  if ((ex.backing || []).length && (ex.backingAlways || st <= 3)) {
    ex.backing.forEach((b) => push('backing', b.midis, singStart + b.start * beat, b.beats * beat * 0.95));
  }

  const notes = ex.events.map((e) => ({
    midi: ex.tonic + e.semi, semi: e.semi, label: e.label, scored: e.scored !== false,
    start: singStart + e.start * beat, end: singStart + (e.start + e.beats) * beat, dur: e.beats * beat,
  }));
  return {
    sounds, notes, singStart, singEnd, end: singEnd + 0.6, previewWin, playCue, tol: TOL_BY_STAGE[st - 1],
    show: { blocks: st <= 3 && !(ex.preview && st >= 3), liveTrace: st <= 2, sub: st <= 3, path: st <= 3 },
    path: (ex.path || []).map((p) => ({ t: p.beat * beat, midi: ex.tonic + p.semi })),
  };
}
