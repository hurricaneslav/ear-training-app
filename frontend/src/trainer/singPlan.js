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

export function planAttempt(ex, stage, { firstAttempt = true, tonicChanged = false, calibrate = false } = {}) {
  const st = Math.max(1, Math.min(5, stage));
  const beat = 60 / ex.bpm;
  const endBeat = Math.max(0, ...ex.events.map((e) => e.start + e.beats), ...(ex.path || []).map((p) => p.beat));
  const total = endBeat > 0 ? endBeat * beat : 10; // упражнение без нот (диапазон) — 10 секунд на звучание
  const sounds = [];
  const push = (voice, midis, start, dur) => sounds.push({ voice, midis, start, dur });

  // calibrate: первые ~0.6 с — полная тишина, в это время микрофон меряет шум комнаты (до того, как зазвучит опорная нота)
  let cur = calibrate ? 0.75 : 0.2;
  const cueStart = cur;
  const cueLen = Math.max(1.2, (ex.cueBeats || 1.5) * beat);
  const playCue = st < 5 || firstAttempt || tonicChanged;
  if (playCue) { push('cue', [ex.tonic], cur, cueLen); cur += cueLen; } else cur = Math.max(cur, 1.2);
  let listenEnd = cur; // момент, когда приложение закончило звучать и очередь за тобой

  const preview = st === 2 || (ex.preview && st >= 2);
  let previewWin = null;
  if (preview) {
    const ps = cur + 0.4;
    ex.events.forEach((e) => push('ref', [ex.tonic + e.semi], ps + e.start * beat, e.beats * beat * 0.92));
    (ex.backing || []).forEach((b) => push('backing', b.midis, ps + b.start * beat, b.beats * beat * 0.95));
    previewWin = { start: ps, end: ps + total };
    listenEnd = ps + total;
  }

  // Со 2-й стадии перед пением — счёт «раз-два» (два тихих щелчка): понятно, когда начинать, и есть ритм вступления.
  const countIn = st >= 2;
  const singStart = listenEnd + (countIn ? 1.4 : 0.4);
  const clicks = countIn ? [singStart - 1.0, singStart - 0.5] : [];
  const singEnd = singStart + total;

  if (st === 1) ex.events.forEach((e) => push('ref', [ex.tonic + e.semi], singStart + e.start * beat, e.beats * beat * 0.92));
  if (ex.drone != null && (st <= 3 || ex.droneAlways)) {
    const from = playCue ? cueStart : Math.max(0.2, singStart - 0.3);
    // droneAlways — это не украшение, а бас, над которым поётся задание: у него своя громкость (эталон), а не «бурдон»
    push(ex.droneAlways ? 'bass' : 'drone', [ex.tonic + ex.drone], from, singEnd - from + 0.2);
  }
  if ((ex.backing || []).length && (ex.backingAlways || st <= 3)) {
    ex.backing.forEach((b) => push('backing', b.midis, singStart + b.start * beat, b.beats * beat * 0.95));
  }

  const notes = ex.events.map((e) => ({
    midi: ex.tonic + e.semi, semi: e.semi, label: e.label, scored: e.scored !== false,
    start: singStart + e.start * beat, end: singStart + (e.start + e.beats) * beat, dur: e.beats * beat,
  }));
  // Ноты стоят там, где их показывают и проигрывают: начало пения НЕ подгоняется под вступление (такая подгонка сдвигала
  // блоки относительно голоса и искажала оценку). Небольшое опоздание прощает оценка по устойчивому отрезку внутри ноты.
  return {
    sounds, clicks, notes, singStart, singEnd, listenEnd, previewWin, playCue, calibrate, tol: TOL_BY_STAGE[st - 1],
    end: singEnd + 0.6,
    show: { blocks: st <= 3 && !(ex.preview && st >= 3), liveTrace: st <= 2, sub: st <= 3, path: st <= 3 },
    path: (ex.path || []).map((p) => ({ t: p.beat * beat, midi: ex.tonic + p.semi })),
  };
}
