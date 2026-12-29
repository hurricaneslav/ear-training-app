// Каталог навыков «Тренировки дня» по методике из концепции (раздел 6).
// Навык = единица прогресса. id вида  трек:материал:вариант.  Все навыки генерируются из таблиц ниже.
// modalities: 'hear' — распознавание (выбор ответа), 'sing' — пение/моторика. singFrom — с какой стадии навыка
// появляется пение (интервалы сначала распознаём, потом поём; ступени поём с первой стадии).
// requires — список навыков, которые должны быть «освоены» (стадия ≥ readyStage и mastery ≥ 0.7).
import {
  A_ORDER, IV, DIR_NAME, DIRS, DEGREE_ORDER, CHROM_ORDER, DEGREES, degLabel, CTX_NAME,
  MODES, MODE_ORDER, EXTRA_SCALES, CHORDS, ROMAN,
} from './theory.js';

// «Освоен» = стадия ≥ readyStage (по умолчанию 3) и mastery ≥ этого порога (общий для engine.js и гейта септаккордов)
export const READY_MASTERY = 0.7;
export const TRACK_NAME = {
  A: 'Интервалы', B: 'Ступени и лады', C: 'Аккорды', D: 'Фразы', E: 'Гармония', F: 'Голос: моторика',
};
export const SKILLS = [];

const add = (d) => SKILLS.push({
  maxStage: 5, readyStage: 3, modalities: ['sing'], singFrom: 1, requires: [], ...d,
});
const arr = (x) => (x ? [].concat(x) : []);

// ---------- A. Интервалы ----------
// «вверх» — цепочка по порядку (по два навыка в работе одновременно), «вниз» — после «вверх», «вместе» — после «вниз»
A_ORDER.forEach((iv, i) => {
  DIRS.forEach((dir) => {
    const req = dir === 'up' ? (i >= 2 ? `A:interval:${A_ORDER[i - 2]}:up` : i === 1 ? `A:interval:${A_ORDER[0]}:up` : null)
      : dir === 'down' ? `A:interval:${iv}:up` : `A:interval:${iv}:down`;
    add({
      id: `A:interval:${iv}:${dir}`, track: 'A', family: 'interval', params: { iv, dir },
      title: `${IV[iv].name} · ${DIR_NAME[dir]}`, requires: arr(req),
      modalities: dir === 'harm' ? ['hear'] : ['hear', 'sing'], singFrom: 2,
    });
  });
});

// ---------- B. Ступени ----------
const degTitle = (ctx, d) => `Ступень ${degLabel(ctx, d)} · ${CTX_NAME[ctx]}`;
const degChain = (ctx, order, firstReq) => order.forEach((d, i) => add({
  id: `B:degree:${d}:${ctx}`, track: 'B', family: 'degree', params: { ctx, d }, title: degTitle(ctx, d),
  requires: arr(i === 0 ? firstReq : i === 1 ? `B:degree:${order[0]}:${ctx}` : `B:degree:${order[i - 2]}:${ctx}`),
  modalities: ['hear', 'sing'], singFrom: 1,
}));
degChain('major', DEGREE_ORDER, null);
degChain('minor', DEGREE_ORDER, 'B:degree:7:major');
degChain('chrom', CHROM_ORDER, 'B:degree:6:major');

// ---------- B. Лады ----------
const modeReq = {
  ionian: ['B:degree:4:major'], aeolian: ['B:mode:ionian', 'B:degree:1:minor'],
  mixolydian: ['B:mode:aeolian', 'B:degree:b7:chrom'], dorian: ['B:mode:mixolydian'],
  lydian: ['B:mode:dorian', 'B:degree:s4:chrom'], phrygian: ['B:mode:lydian', 'B:degree:b2:chrom'],
  locrian: ['B:mode:phrygian'], // тоника нестабильна — открывается последним среди ладов
  pent_major: ['B:mode:ionian'], pent_minor: ['B:mode:aeolian'], blues: ['B:mode:pent_minor', 'B:degree:s4:chrom'],
  harm_minor: ['B:mode:aeolian', 'B:degree:7:major'], mel_minor: ['B:mode:harm_minor'],
};
[...MODE_ORDER, ...EXTRA_SCALES].forEach((m) => add({
  id: `B:mode:${m}`, track: 'B', family: 'mode', params: { mode: m }, title: MODES[m].name,
  requires: modeReq[m], modalities: ['hear', 'sing'], singFrom: 1,
}));

// ---------- C. Аккорды ----------
// Септаккорды открываются только после освоения СТУПЕНЕЙ и ФРАЗ (стадия ≥ 3 и mastery ≥ 0.7, то есть isReady):
// все семь ступеней мажора и эхо-фраза из 5 нот в мажоре (она сама требует фразы из 3 и 4 нот). Пока голос не
// держит ступени и короткие фразы, четырёхзвучные аккорды превращаются в зубрёжку, а не в пение.
export const SEVENTH_GATE = [...DEGREE_ORDER.map((d) => `B:degree:${d}:major`), 'D:echo:len5:major'];
const chordReq = {
  'maj:root': ['A:interval:M3:up', 'A:interval:P5:up'],
  'min:root': ['A:interval:m3:up', 'C:chord:maj:root'],
  'maj:inv': ['C:chord:maj:root'],
  'min:inv': ['C:chord:min:root', 'C:chord:maj:inv'],
  'dim:root': ['C:chord:min:inv'],
  'aug:root': ['C:chord:maj:inv', 'A:interval:M3:up'],
  'maj7:root': ['C:chord:maj:inv', ...SEVENTH_GATE],
  'dom7:root': ['C:chord:maj:inv', 'B:degree:b7:chrom', ...SEVENTH_GATE],
  'm7:root': ['C:chord:min:inv', 'C:chord:dom7:root'],
  'm7b5:root': ['C:chord:m7:root', 'C:chord:dim:root'],
  'dim7:root': ['C:chord:m7b5:root'],
};
const chordSkill = (type, kind) => add({
  id: `C:chord:${type}:${kind}`, track: 'C', family: 'chord', params: { type, kind },
  title: kind === 'root' ? CHORDS[type].name : `${CHORDS[type].name} — обращения`,
  requires: chordReq[`${type}:${kind}`] || [`C:chord:${type}:root`],
  modalities: type === 'dim7' && kind === 'inv' ? ['sing'] : ['hear', 'sing'], singFrom: 2,
});
['maj', 'min'].forEach((t) => { chordSkill(t, 'root'); });
['maj', 'min'].forEach((t) => { chordSkill(t, 'inv'); });
['dim', 'aug', 'maj7', 'dom7', 'm7', 'm7b5', 'dim7'].forEach((t) => chordSkill(t, 'root'));
['maj7', 'dom7', 'm7', 'm7b5', 'dim7'].forEach((t) => chordSkill(t, 'inv'));
// аккорды по ступеням: арпеджио на разных ступенях тональности
[['triad', 3, 'major', ['C:chord:maj:inv', 'C:chord:min:inv', 'B:mode:ionian']],
  ['triad', 3, 'minor', ['C:bydeg:triad:major', 'B:mode:aeolian']],
  ['seventh', 4, 'major', ['C:bydeg:triad:major', 'C:chord:maj7:root', 'C:chord:dom7:root', 'C:chord:m7:root']],
  ['seventh', 4, 'minor', ['C:bydeg:seventh:major', 'C:bydeg:triad:minor', 'C:chord:m7b5:root']],
].forEach(([kind, size, ctx, req]) => add({
  id: `C:bydeg:${kind}:${ctx}`, track: 'C', family: 'chordDeg', params: { size, ctx },
  title: `${size === 3 ? 'Трезвучия' : 'Септаккорды'} по ступеням · ${CTX_NAME[ctx]}`, requires: req,
}));

// ---------- D. Фразы ----------
const LENS = [3, 4, 5, 6, 8];
const echoMode = {
  major: { mode: 'ionian', req: 'B:degree:3:major' },
  minor: { mode: 'aeolian', req: 'B:mode:aeolian', after: 'D:echo:len4:major' },
  dorian: { mode: 'dorian', req: 'B:mode:dorian', after: 'D:echo:len4:minor' },
  mixolydian: { mode: 'mixolydian', req: 'B:mode:mixolydian', after: 'D:echo:len4:major' },
};
Object.entries(echoMode).forEach(([name, cfg]) => LENS.forEach((len, i) => add({
  id: `D:echo:len${len}:${name}`, track: 'D', family: 'echo', params: { len, mode: cfg.mode, rhythm: 'quarters' },
  title: `Эхо-фраза из ${len} нот · ${MODES[cfg.mode].name.split(' (')[0].toLowerCase()}`,
  requires: i === 0 ? [cfg.req, ...arr(cfg.after)] : [`D:echo:len${LENS[i - 1]}:${name}`],
})));
add({
  id: 'D:echo:wide:major', track: 'D', family: 'echo', params: { len: 6, mode: 'ionian', rhythm: 'quarters', wide: true },
  title: 'Эхо-фраза с широким диапазоном (октава и больше)', requires: ['D:echo:len6:major'],
});
[['eighths', 'восьмые', 'D:echo:len4:major'], ['syncopa', 'синкопа', 'D:rhythm:eighths']].forEach(([r, n, req]) => add({
  id: `D:rhythm:${r}`, track: 'D', family: 'echo', params: { len: 5, mode: 'ionian', rhythm: r },
  title: `Ритм в фразе: ${n}`, requires: [req],
}));

// ---------- E. Гармония ----------
const eReq = {
  'tone:3': ['C:chord:maj:inv', 'C:chord:min:inv'], 'tone:7': ['E:tone:3', 'C:chord:dom7:root'],
  'tone:9': ['E:tone:7'], 'tone:13': ['E:tone:9'],
  'roots:IVviIV': ['E:tone:3', 'B:degree:6:major'], 'roots:iiVI': ['E:roots:IVviIV', 'E:tone:7'],
  'roots:blues': ['E:roots:iiVI', 'B:degree:b7:chrom'], 'guide:iiVI': ['E:tone:7', 'E:roots:iiVI'],
  'voice2:third': ['D:echo:len5:major', 'E:tone:3'], 'voice2:sixth': ['E:voice2:third'],
};
const eAdd = (key, title, params) => {
  const [fam, v] = key.split(':');
  add({ id: `E:${key}`, track: 'E', family: `harm_${fam}`, params: { ...params, v }, title, requires: eReq[key] });
};
eAdd('tone:3', 'Терция аккорда над басом', { tone: 3 });
eAdd('tone:7', 'Септима аккорда над басом', { tone: 7 });
eAdd('tone:9', 'Нона аккорда над басом', { tone: 9 });
eAdd('tone:13', 'Тринадцатая ступень аккорда над басом', { tone: 13 });
eAdd('roots:IVviIV', 'Корни прогрессии I–V–vi–IV', { prog: 'IVviIV' });
eAdd('roots:iiVI', 'Корни прогрессии ii–V–I', { prog: 'iiVI' });
eAdd('roots:blues', 'Корни 12-тактового блюза', { prog: 'blues' });
eAdd('guide:iiVI', 'Гайд-тоны (3→7→3) в ii–V–I', {});
eAdd('voice2:third', 'Второй голос: терция над мелодией', { interval: 'third' });
eAdd('voice2:sixth', 'Второй голос: секста над мелодией', { interval: 'sixth' });

// прогрессии и бас — только на слух; первый уровень открыт сразу
[['prog', 'Прогрессии', ['I–IV–V', '+ vi', '+ ii и iii']], ['bass', 'Линия баса', ['I IV V vi', '+ 2 и 3', '+ обращения']]]
  .forEach(([kind, name, levels]) => levels.forEach((l, i) => add({
    id: `E:${kind}:${i + 1}`, track: 'E', family: 'prog', params: { kind, level: i + 1 }, title: `${name}: ${l}`,
    requires: i ? [`E:${kind}:${i}`] : [], modalities: ['hear'],
  })));

// диктант и ритм на слух — трек фраз, тот же ввод «по порядку»
[['dict', 'Диктант', ['1–2–3', '1–5, скачки', 'вся октава']], ['rhythm', 'Ритм', ['четверти и восьмые', '+ синкопы', '+ шестнадцатые']]]
  .forEach(([kind, name, levels]) => levels.forEach((l, i) => add({
    id: `D:${kind}:${i + 1}`, track: 'D', family: 'prog', params: { kind, level: i + 1 }, title: `${name}: ${l}`,
    requires: i ? [`D:${kind}:${i}`] : [], modalities: ['hear'],
  })));

// ---------- F. Голосовая моторика ----------
[['hold', 'Удержание ноты', []], ['siren', 'Сирена вверх и вниз', ['F:hold']], ['attack', 'Точное попадание с первого раза', ['F:hold']],
  ['dynamics', 'Динамика: крещендо на одной ноте', ['F:attack']], ['range', 'Расширение диапазона', ['F:siren', 'F:attack']],
].forEach(([k, title, req]) => add({
  id: `F:${k}`, track: 'F', family: 'motor', params: { kind: k }, title, requires: req,
}));

// ---------- гейт септаккордов ----------
// «Закрыто гейтом» = сам септаккорд (в т.ч. обращения и аккорды по ступеням) и всё, что от него зависит
// (септима/нона/13 над басом, ii–V–I, гайд-тоны, блюз). Такие навыки не попадают в план, пока гейт не открыт —
// даже если они уже были открыты по прежним правилам (прогресс при этом сохраняется).
const SEVENTH_TYPES = ['maj7', 'dom7', 'm7', 'm7b5', 'dim7'];
const isSeventh = (d) => (d.family === 'chord' && SEVENTH_TYPES.includes(d.params.type)) || (d.family === 'chordDeg' && d.params.size === 4);
{
  const gated = new Set();
  for (let changed = true; changed;) {
    changed = false;
    for (const d of SKILLS) {
      if (!gated.has(d.id) && (isSeventh(d) || d.requires.some((r) => gated.has(r)))) { gated.add(d.id); changed = true; }
    }
  }
  SKILLS.forEach((d) => { d.gated = gated.has(d.id); });
}

// ---------- служебное ----------
// Заголовок блока на слух не должен называть ответ
export const publicTitle = (d) => {
  if (d.family === 'interval') return `Интервалы · ${DIR_NAME[d.params.dir]}`;
  if (d.family === 'degree') return `Функциональный слух · ${CTX_NAME[d.params.ctx]}`;
  if (d.family === 'mode') return 'Лады и гаммы';
  if (d.family === 'chord' && d.params.kind === 'root') return 'Аккорды';
  return d.title;
};
export const SKILL_BY_ID = Object.fromEntries(SKILLS.map((s) => [s.id, s]));
// Гейт открыт, когда ВСЕ навыки SEVENTH_GATE освоены (стадия ≥ 3 и mastery ≥ READY_MASTERY)
export const isMastered = (sk, def) => !!sk && sk.unlocked && sk.stage >= def.readyStage && sk.mastery >= READY_MASTERY;
export const gateOpen = (states) => SEVENTH_GATE.every((id) => isMastered(states && states[id], SKILL_BY_ID[id]));
export const gateMissing = (states) => SEVENTH_GATE.map((id) => SKILL_BY_ID[id]).filter((d) => !isMastered(states && states[d.id], d));
export const hasHear = (def) => def.modalities.includes('hear');
export const hasSing = (def) => def.modalities.includes('sing');
export { ROMAN, DEGREES };
