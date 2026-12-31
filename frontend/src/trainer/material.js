// Генераторы упражнений. Для каждого навыка и стадии:
//   hearTrials(def, stage, ctx)  → попытки «послушай и выбери» (распознавание)
//   singExercise(def, stage, ctx) → упражнение для пения: что играет приложение, что нужно спеть, где «правильные» ноты
// Все ПОЮЩИЕСЯ ноты гарантированно лежат в комфортном диапазоне голоса (range.js); если подходящей тональности
// нет — singExercise возвращает null, и навык пока недоступен для пения.
import {
  IV, DIR_NAME, DEGREES, DEG_LABEL, CTX_NAME, MODES, CHORDS, INV_NAME, ROMAN, A_ORDER, DEGREE_ORDER,
  MODE_ORDER, degName, noteName, pcName, chordTones, chordOnDegree,
} from './theory.js';
import { SKILLS, SKILL_BY_ID, gateOpen } from './skills.js';
import { fitTonics, pickTonic, maxSpan } from './range.js';
import { bpmFor } from './timing.js';

export const HEAR_TRIALS = 6;
export const OPTION_COUNT = [2, 4, 6, 8, 8];
export const optionCount = (stage) => OPTION_COUNT[Math.max(1, Math.min(5, stage)) - 1];
export const canReplay = (stage) => stage < 5;
export const fixedRootStage = (stage) => stage <= 3;

const rint = (rng, a, b) => a + Math.floor(rng() * (b - a + 1));
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
const shuffle = (arr, rng) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
// Навык «открыт» для подбора вариантов ответа — и не закрыт гейтом септаккордов (иначе при старом прогрессе
// септаккорды всплывали бы среди вариантов в упражнениях на трезвучия раньше времени).
const unlocked = (states, id) => !!(states && states[id] && states[id].unlocked)
  && !(SKILL_BY_ID[id] && SKILL_BY_ID[id].gated && !gateOpen(states));

// =====================================================================
// РАСПОЗНАВАНИЕ
// =====================================================================
const IV_SHORT = { m2: 'm2', M2: 'M2', m3: 'm3', M3: 'M3', P4: 'P4', TT: 'TT', P5: 'P5', m6: 'm6', M6: 'M6', m7: 'm7', M7: 'M7', P8: 'P8' };

// Варианты ответа: правильный + рабочий набор + ближайшие по «размеру» из всего множества. dist(a,b) — расстояние между ответами.
function buildChoices({ correct, pool, all, count, dist, rng, only }) {
  if (only) return [...only]; // свободная практика: варианты = выбранное
  const base = shuffle(pool.filter((x) => x !== correct), rng);
  const rest = all.filter((x) => x !== correct && !base.includes(x)).sort((a, b) => dist(a, correct) - dist(b, correct));
  return [correct, ...base, ...rest].slice(0, count);
}

function intervalSounds(root, s, dir) {
  if (dir === 'harm') return [{ midis: [root, root + s], start: 0, dur: 1.8 }];
  const [a, b] = dir === 'up' ? [root, root + s] : [root + s, root];
  return [{ midis: [a], start: 0, dur: 1.0 }, { midis: [b], start: 1.1, dur: 1.2 }];
}

function hearInterval(def, stage, ctx, n) {
  const { iv: target, dir } = def.params;
  const skillOf = (iv) => `A:interval:${iv}:${dir}`;
  let set;
  if (ctx.focus) set = [ctx.focus.a, ctx.focus.b];
  else {
    set = A_ORDER.filter((iv) => iv === target || unlocked(ctx.states, skillOf(iv)));
    for (const iv of A_ORDER) { if (set.length >= 3) break; if (!set.includes(iv)) set.push(iv); } // для разнообразия
  }
  const root0 = ctx.root ?? rint(ctx.rng, 50, 60);
  const others = set.filter((x) => x !== target);
  const at = rint(ctx.rng, 0, n - 1); // где гарантированно прозвучит изучаемое
  return Array.from({ length: n }, (_, i) => {
    const id = i === at || ctx.rng() < 0.5 ? target : pick(ctx.rng, others);
    const root = fixedRootStage(stage) ? root0 : rint(ctx.rng, 48, 62);
    const opts = buildChoices({ only: ctx.only,
      correct: id, pool: set, all: A_ORDER, count: ctx.focus ? Math.max(2, Math.min(4, optionCount(stage))) : optionCount(stage),
      dist: (a, b) => Math.abs(IV[a].s - IV[b].s), rng: ctx.rng,
    }).sort((a, b) => IV[a].s - IV[b].s);
    return { answer: id, options: opts.map((o) => ({ id: o, label: IV_SHORT[o], hint: `${IV[o].s} пт`, sounds: intervalSounds(root, IV[o].s, dir),
      keys: [{ m: root, t: '1' }, { m: root + IV[o].s, t: IV_SHORT[o] }] })), sounds: intervalSounds(root, IV[id].s, dir),
      skillId: skillOf(id), recorded: unlocked(ctx.states, skillOf(id)) };
  });
}

// ---- функциональный слух: каденция задаёт тональность, после ответа нота разрешается в тонику ----
export function cadence(T, minor) {
  const t = minor ? 3 : 4, s = minor ? 8 : 9;
  const chords = [[-12, 0, t, 7], [-7, 0, 5, s], [-5, -1, 2, 7], [-12, 0, t, 7]]; // I–IV–V–I (в миноре V мажорный)
  return chords.map((c, i) => ({ midis: c.map((x) => T + x), start: i * 0.6, dur: i === 3 ? 0.9 : 0.55 }));
}
// ступени 1–4 идут вниз к тонике, 5–7 — вверх
export function resolution(T, x, minor) {
  const scale = minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const s = ((x % 12) + 12) % 12;
  const path = s <= 5 ? scale.filter((v) => v < s).reverse() : [...scale.filter((v) => v > s), 12];
  return [s, ...path].map((v, i, a) => ({ midis: [T + x - s + v], start: i * 0.4, dur: i === a.length - 1 ? 1.0 : 0.45 }));
}
const degSounds = (T, x, minor) => [...cadence(T, minor), { midis: [T + x], start: 2.9, dur: 1.3 }];
const MISSING = { pent_major: ' (нет 4 и 7)', pent_minor: ' (нет 2 и ♭6)' };
function modeSounds(T, m, down) {
  const sc = [...MODES[m].semis, 12];
  if (down) sc.reverse();
  const sounds = [{ midis: [T - 12], start: 0, dur: 0.45 * sc.length + 0.8 }]; // тоника-бурдон под гаммой
  sc.forEach((x, k) => sounds.push({ midis: [T + x], start: 0.5 + k * 0.45, dur: 0.5 }));
  return sounds;
}

function hearDegree(def, stage, ctx, n) {
  const { ctx: c, d: target } = def.params;
  const sem = DEGREES[c];
  const skillOf = (semi) => { const k = Object.keys(sem).find((x) => sem[x] === semi); return k ? `B:degree:${k}:${c}` : null; };
  const all = Object.values(sem).filter((x) => x !== 0 || c !== 'chrom').sort((a, b) => a - b);
  const tSemi = sem[target];
  let set = all.filter((x) => x === tSemi || unlocked(ctx.states, skillOf(x)));
  for (const x of all) { if (set.length >= 3) break; if (!set.includes(x)) set.push(x); }
  const t0 = ctx.root ?? rint(ctx.rng, 48, 58);
  const at = rint(ctx.rng, 0, n - 1);
  return Array.from({ length: n }, (_, i) => {
    const semi = i === at || ctx.rng() < 0.5 ? tSemi : pick(ctx.rng, set.filter((x) => x !== tSemi));
    const T = t0; // одна тональность на серию
    const oct = 12 * (ctx.wide || stage >= 4 ? rint(ctx.rng, -1, 1) : 0); // ступень та же в любой октаве
    const minor = c === 'minor';
    const opts = buildChoices({ only: ctx.only, correct: semi, pool: set, all: [...new Set([...all, 0])], count: optionCount(stage), dist: (a, b) => Math.abs(a - b), rng: ctx.rng })
      .sort((a, b) => a - b);
    const sid = skillOf(semi);
    return { answer: String(semi), options: opts.map((o) => ({ id: String(o), label: DEG_LABEL[o], keys: [{ m: T, t: '1' }, { m: T + o + oct, t: DEG_LABEL[o % 12] }],
        sounds: resolution(T, o + oct, minor) })),
      sounds: degSounds(T, semi + oct, minor), resolve: resolution(T, semi + oct, minor),
      skillId: sid, recorded: !!sid && unlocked(ctx.states, sid), tonicNote: T };
  });
}

function hearMode(def, stage, ctx, n) {
  const target = def.params.mode;
  const skillOf = (m) => `B:mode:${m}`;
  let set = Object.keys(MODES).filter((m) => m === target || unlocked(ctx.states, skillOf(m)));
  for (const m of MODE_ORDER) { if (set.length >= 3) break; if (!set.includes(m)) set.push(m); }
  const all = Object.keys(MODES);
  const order = (m) => all.indexOf(m);
  const T0 = ctx.root ?? rint(ctx.rng, 48, 56);
  const at = rint(ctx.rng, 0, n - 1);
  return Array.from({ length: n }, (_, i) => {
    const m = i === at || ctx.rng() < 0.5 ? target : pick(ctx.rng, set.filter((x) => x !== target));
    const T = fixedRootStage(stage) ? T0 : rint(ctx.rng, 48, 58);
    const opts = buildChoices({ only: ctx.only, correct: m, pool: set, all, count: Math.min(optionCount(stage), all.length), dist: (a, b) => Math.abs(order(a) - order(b)), rng: ctx.rng })
      .sort((a, b) => order(a) - order(b));
    return { answer: m, options: opts.map((o) => ({ id: o, label: MODES[o].name,
      hint: MODES[o].semis.map((x) => degName(x, o)).join(' ') + (MISSING[o] || ''), sounds: modeSounds(T, o),
      keys: [...MODES[o].semis, 12].map((x) => ({ m: T + x, t: degName(x, o) })) })), sounds: modeSounds(T, m, stage >= 4 && ctx.rng() < 0.5), skillId: skillOf(m), recorded: unlocked(ctx.states, skillOf(m)) };
  });
}

const voicing = (R, type, inv = 0, base = 50) => {
  const rm = base + ((((R - base) % 12) + 12) % 12);
  return chordTones(type, inv).map((x) => rm + x);
};

function hearChord(def, stage, ctx, n) {
  const { type, kind } = def.params;
  const all = Object.keys(CHORDS);
  const skillOf = (t) => `C:chord:${t}:root`;
  const arp = stage <= 2;
  const mk = (R, t, inv) => {
    const notes = voicing(R, t, inv);
    const sounds = [];
    let t0 = 0;
    if (arp) { notes.forEach((m, k) => sounds.push({ midis: [m], start: k * 0.45, dur: 0.5 })); t0 = notes.length * 0.45 + 0.2; }
    sounds.push({ midis: notes, start: t0, dur: 1.8 });
    return sounds;
  };
  const opt = (R, t, inv, id, label) => {
    const root = voicing(R, t, 0)[0];
    const tones = chordTones(t, inv).map((x) => degName(x, t));
    return { id, label, sounds: mk(R, t, inv), keys: voicing(R, t, inv).map((m) => ({ m, t: degName(m - root, t) })),
      hint: kind === 'root' ? tones.join(' ') : `бас ${tones[0]}: ${tones.join('–')}` };
  };
  if (kind === 'root') {
    let set = all.filter((t) => t === type || unlocked(ctx.states, skillOf(t)));
    for (const t of ['maj', 'min', 'dim', 'aug']) { if (set.length >= 3) break; if (!set.includes(t)) set.push(t); }
    const dist = (a, b) => Math.abs(all.indexOf(a) - all.indexOf(b));
    const at = rint(ctx.rng, 0, n - 1);
    return Array.from({ length: n }, (_, i) => {
      const R = ctx.root ?? rint(ctx.rng, 48, 58);
      const t = i === at || ctx.rng() < 0.5 ? type : pick(ctx.rng, set.filter((x) => x !== type));
      const opts = buildChoices({ only: ctx.only, correct: t, pool: set, all, count: Math.min(optionCount(stage), all.length), dist, rng: ctx.rng })
        .sort((a, b) => all.indexOf(a) - all.indexOf(b));
      const k = stage >= 4 ? rint(ctx.rng, 0, 2) : 0; // разбор показывает то же обращение, что прозвучало
      return { answer: t, options: opts.map((o) => opt(R, o, k, o, CHORDS[o].name)), sounds: mk(R, t, k),
        skillId: skillOf(t), recorded: unlocked(ctx.states, skillOf(t)) };
    });
  }
  const size = CHORDS[type].semis.length;
  const invs = Array.from({ length: size }, (_, k) => k);
  return Array.from({ length: n }, (_, i) => {
    const inv = pick(ctx.rng, invs);
    const R = ctx.root ?? rint(ctx.rng, 48, 58);
    return { answer: String(inv), options: invs.map((k) => opt(R, type, k, String(k), INV_NAME[k])), sounds: mk(R, type, inv),
      skillId: def.id, recorded: true };
  });
}

// ---- прогрессии и линия баса: четыре аккорда, первый — тоника (дан), остальные по порядку ----
const CH = { I: [0, 4, 7], ii: [2, 5, 9], iii: [4, 7, 11], IV: [5, 9, 0], V: [7, 11, 2], vi: [9, 0, 4] };
const PROG_POOL = {
  prog: [['I', 'IV', 'V'], ['I', 'IV', 'V', 'vi'], ['I', 'ii', 'iii', 'IV', 'V', 'vi']],
  bass: [['I', 'IV', 'V', 'vi'], ['I', 'ii', 'iii', 'IV', 'V', 'vi'], ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'I/3', 'IV/6', 'V/7']],
};
const bassPc = (name) => { const [c, inv] = name.split('/'); return CH[c][inv ? 1 : 0]; };
function progChord(T, name) {
  const pcs = CH[name.split('/')[0]], b = bassPc(name);
  const bass = T - 12 + b - (b > 7 ? 12 : 0);
  const notes = pcs.map((pc) => T - 3 + ((pc + 3) % 12)); // все голоса в одной октаве — плавное голосоведение
  return { midis: [bass, ...notes], keys: [{ m: bass, t: DEG_LABEL[b] }, ...notes.map((m) => ({ m, t: DEG_LABEL[(((m - T) % 12) + 12) % 12] }))] };
}
// мелодический диктант: каденция, мелодия от тоники (первая нота дана)
function hearDict(def, ctx, n) {
  const { level } = def.params;
  const seen = new Set(); // без повторов внутри блока
  const [top, leap, base] = [[2, 2, 4], [4, 3, 4], [7, 4, 5]][level - 1];
  const len = base + extra(ctx.stage);
  const steps = [0, 2, 4, 5, 7, 9, 11, 12];
  const lab = (i) => String((i % 7) + 1);
  const options = Array.from({ length: Math.min(top + 1, 7) }, (_, i) => ({ id: lab(i), label: lab(i) }));
  return Array.from({ length: n }, () => {
    const T = ctx.root ?? rint(ctx.rng, 50, 57);
    let line; let tries = 0;
    do {
      line = [0];
      while (line.length < len) {
        const p = line[line.length - 1];
        const twice = line[line.length - 2] === p; // повтор ноты можно, три одинаковых подряд — нет
        line.push(pick(ctx.rng, steps.map((_, i) => i).filter((i) => i <= top && (i !== p || !twice) && Math.abs(i - p) <= leap)));
      }
    } while ((new Set(line).size < 2 || seen.has(line.join())) && ++tries < 30);
    seen.add(line.join());
    const play = (list) => [...cadence(T, false), ...list.map((i, k) => ({ midis: [T + steps[i]], start: 3 + k * 0.7, dur: k === list.length - 1 ? 1.2 : 0.65 }))];
    const keys = [...new Set(line)].map((i) => ({ m: T + steps[i], t: lab(i) }));
    return {
      seq: line.slice(1).map(lab), first: '1', options, sounds: play(line),
      // введённую ступень ставим в октаву, ближайшую к предыдущей ноте
      playIds: (given) => play(given.reduce((acc, id) => {
        const p = acc[acc.length - 1];
        const d = Number(id) - 1;
        return [...acc, d === 0 && top === 7 && p > 3 ? 7 : d];
      }, [0])),
      prompt: 'Мелодия по порядку (первая нота дана)',
      chords: [{ label: line.map(lab).join(' – '), keys, sounds: play(line).slice(4) }],
      skillId: def.id, recorded: true,
    };
  });
}

// ритм: такт 4/4, на каждую долю выбираешь рисунок по шестнадцатым (● удар, · тишина)
const CELLS = { '●···': 'четверть', '●·●·': 'две восьмые', '····': 'пауза', '··●·': 'слабая восьмая', '●·●●': 'восьмая + две', '●●●·': 'две + восьмая', '●●●●': 'шестнадцатые', '●··●': 'с точкой', '·●●●': 'пауза + три', '●●·●': 'синкопа' };
function hearRhythm(def, ctx, n) {
  const { level } = def.params;
  const ids = Object.keys(CELLS).slice(0, [3, 6, 10][level - 1]);
  const beat = (level === 1 ? 0.85 : 0.8) * (ctx.stage >= 5 ? 0.75 : ctx.stage >= 3 ? 0.87 : 1);
  const hit = (m, start, dur) => ({ midis: [m], start, dur, perc: m === 84 ? 'count' : m === 48 ? 'pulse' : 'hit' });
  const play = (cells) => [
    ...[0, 1, 2, 3].map((i) => hit(84, i * beat, 0.08)), // счёт
    ...cells.flatMap((c, b) => [hit(48, (4 + b) * beat, 0.1),
      ...[...c].flatMap((x, k) => (x === '●' ? [hit(72, (4 + b) * beat + (k * beat) / 4, 0.12)] : []))]),
    hit(48, 8 * beat, 0.2),
  ];
  return Array.from({ length: n }, () => {
    let cells;
    do { cells = [0, 1, 2, 3].map(() => pick(ctx.rng, ids)); } while (cells.join('').split('●').length < 4);
    return {
      seq: cells, first: null, options: ids.map((id) => ({ id, label: id, hint: CELLS[id] })), sounds: play(cells), playIds: play,
      prompt: 'Четыре доли по порядку (сначала счёт)', chords: [], skillId: def.id, recorded: true,
    };
  });
}

// на 3-й стадии ответ длиннее на один элемент, на 5-й — на два
const extra = (stage) => (stage >= 5 ? 2 : stage >= 3 ? 1 : 0);
// Бас — это мелодия нижнего голоса, а не функции аккордов: 1) один бас, 2) бас под аккордами с обращениями и проходящими,
// 3) грув: синкопы и скачки на октаву под пульс
function hearBass(def, ctx, n) {
  const { level } = def.params;
  const len = 4 + extra(ctx.stage);
  const major = [0, 2, 4, 5, 7, 9, 11];
  const lab = (d) => String(d + 1);
  const options = major.map((_, d) => ({ id: lab(d), label: lab(d) }));
  const seen = new Set();
  return Array.from({ length: n }, () => {
    const T = ctx.root ?? rint(ctx.rng, 50, 57);
    let line; let tries = 0;
    do {
      line = [0];
      while (line.length < len) {
        const p = line[line.length - 1];
        // ходы баса: соседняя ступень (проходящая) чаще, плюс терция, кварта и квинта
        const step = pick(ctx.rng, [1, -1, 1, -1, 2, -2, 3, -3, 4, -4]);
        line.push((((p + step) % 7) + 7) % 7);
      }
    } while (seen.has(line.join()) && ++tries < 20);
    seen.add(line.join());
    // аккорд над каждой нотой выбран по исходной линии и не меняется в «твоём варианте»
    const over = line.map((d, i) => (i === 0 ? 'I' : pick(ctx.rng, { 0: ['I', 'vi'], 1: ['ii', 'V'], 2: ['I/3', 'iii'], 3: ['IV', 'ii'], 4: ['V', 'I'], 5: ['vi', 'IV/6'], 6: ['V/7'] }[d])));
    const jump = line.map((_, i) => (level === 3 && i > 0 && ctx.rng() < 0.3 ? 12 : 0));
    const late = line.map((_, i) => (level === 3 && i > 0 && ctx.rng() < 0.5 ? 0.4 : 0)); // синкопа
    const play = (l) => [
      ...cadence(T, false),
      ...l.flatMap((d, i) => {
        const at = 3 + i * 0.8 + late[i];
        return [
          { midis: [T - 12 + major[d] + jump[i]], start: at, dur: level === 3 ? 0.35 : 0.75, inst: 'bass' },
          ...(level === 2 ? [{ midis: progChord(T, over[i]).midis.slice(1), start: at, dur: 0.75 }] : []),
          ...(level === 3 ? [{ midis: [48], start: 3 + i * 0.8, dur: 0.1, perc: 'pulse' }] : []),
        ];
      }),
    ];
    return {
      seq: line.slice(1).map(lab), first: '1', options, sounds: play(line), playIds: (given) => play([0, ...given.map((x) => Number(x) - 1)]),
      prompt: 'Ступени баса по порядку (первая дана)',
      chords: [{ label: line.map(lab).join(' – '), keys: [...new Set(line)].map((d) => ({ m: T - 12 + major[d], t: lab(d) })), sounds: play(line).filter((s) => s.start >= 3) }],
      skillId: def.id, recorded: true,
    };
  });
}

function hearProg(def, stage, ctx, n) {
  const { kind, level } = def.params;
  if (kind === 'bass') return hearBass(def, { ...ctx, stage }, n);
  if (kind === 'dict') return hearDict(def, { ...ctx, stage }, n);
  if (kind === 'rhythm') return hearRhythm(def, { ...ctx, stage }, n);
  const pool = PROG_POOL[kind][level - 1];
  const idOf = (name) => (kind === 'bass' ? DEG_LABEL[bassPc(name)] : name);
  const byId = {};
  pool.forEach((c) => { if (!byId[idOf(c)]) byId[idOf(c)] = c; });
  const ids = kind === 'bass' ? Object.keys(byId).sort((a, b) => bassPc(byId[a]) - bassPc(byId[b])) : Object.keys(byId);
  const options = ids.map((id) => ({ id, label: id, hint: kind === 'prog' ? CH[id].map((p) => DEG_LABEL[p]).join(' ') : undefined }));
  return Array.from({ length: n }, () => {
    const T = ctx.root ?? rint(ctx.rng, 50, 57);
    const names = ['I'];
    while (names.length < 4 + extra(stage)) names.push(pick(ctx.rng, pool.filter((c) => c !== names[names.length - 1])));
    const sounds = (list) => list.map((c, i) => ({ midis: progChord(T, c).midis, start: i * 1.1, dur: i === list.length - 1 ? 1.6 : 1.05 }));
    return {
      seq: names.slice(1).map(idOf), first: idOf('I'), options, sounds: sounds(names),
      playIds: (given) => sounds(['I', ...given.map((id) => byId[id])]),
      chords: names.map((c) => ({ label: kind === 'bass' ? `${idOf(c)} (${c})` : c, keys: progChord(T, c).keys, sounds: [{ midis: progChord(T, c).midis, start: 0, dur: 1.4 }] })),
      skillId: def.id, recorded: true,
    };
  });
}

export function hearTrials(def, stage, ctx, n = HEAR_TRIALS) {
  const c = { rng: Math.random, states: {}, ...ctx };
  switch (def.family) {
    case 'interval': return hearInterval(def, stage, c, n);
    case 'degree': return hearDegree(def, stage, c, n);
    case 'mode': return hearMode(def, stage, c, n);
    case 'chord': return hearChord(def, stage, c, n);
    case 'prog': return hearProg(def, stage, c, n);
    default: return [];
  }
}

// Микс для свободной практики: каждый вопрос — случайный навык из выбранных, варианты — всё выбранное
export function mixTrials(defs, { stage, only, root = null, wide = false, n = 10 }) {
  return Array.from({ length: n }, () => hearTrials(defs[Math.floor(Math.random() * defs.length)], stage, { only, root, wide }, 1)[0]);
}

// =====================================================================
// ПЕНИЕ
// =====================================================================
export const mkEx = (def, o) => ({
  type: 'sing', skillId: def ? def.id : null, bpm: 72, exact: true, preview: false, drone: null, droneAlways: false,
  backing: [], backingAlways: false, scoring: { kind: 'notes' }, ...o,
});
export const spanOf = (events) => ({ min: Math.min(...events.map((e) => e.semi)), max: Math.max(...events.map((e) => e.semi)) });
export const tonicFor = (span, ctx) => {
  if (ctx.fixedTonic != null && fitTonics(span, ctx.range).includes(ctx.fixedTonic)) return ctx.fixedTonic;
  return pickTonic(span, ctx.range, ctx.rng, { avoid: ctx.avoid || [] });
};
// Все ноты одной длины. Удлинённая последняя нота — только по явному lastBeats (кадансовая фраза, см. makePhrase).
const seq = (semis, beats = 1, lastBeats = beats) => {
  let t = 0;
  return semis.map((semi, i) => { const b = i === semis.length - 1 ? lastBeats : beats; const e = { semi, start: t, beats: b, scored: true }; t += b; return e; });
};
const ladder = (stage, arr) => arr[Math.max(1, Math.min(5, stage)) - 1];

function singInterval(def, stage, ctx) {
  const { iv, dir } = def.params;
  const target = dir === 'up' ? IV[iv].s : -IV[iv].s;
  const events = seq([0, target], 1).map((e, i) => ({ ...e, label: i ? IV_SHORT[iv] : '1', scored: i > 0 }));
  const tonic = tonicFor({ min: Math.min(0, target), max: Math.max(0, target) }, ctx);
  if (tonic == null) return null;
  return mkEx(def, {
    tonic, events, bpm: bpmFor(stage), span: { min: Math.min(0, target), max: Math.max(0, target) }, cueBeats: 1.5,
    prompt: `${IV[iv].name} ${DIR_NAME[dir]} от ${noteName(tonic)}`, sub: 'Спой обе ноты: опорную и вторую.',
  });
}

function singDegree(def, stage, ctx) {
  const { ctx: c, d } = def.params;
  const base = DEGREES[c][d];
  const cands = base === 0 ? [0] : ctx.rng() < 0.4 ? [base - 12, base] : [base, base - 12];
  for (const t of cands) {
    const label = DEG_LABEL[base];
    // не одна нота, а мотив: тоника → ступень → разрешение в тонику (первая нота не оценивается)
    const line = [0, ...(base === 0 ? [0] : resolution(0, t, c === 'minor').map((x) => x.midis[0]))];
    const span = { min: Math.min(...line), max: Math.max(...line) };
    const home = tonicFor(span, ctx);
    if (home == null) continue;
    return mkEx(def, {
      tonic: home, events: seq(line, 1).map((e, i) => ({ ...e, label: degName(e.semi, c), scored: i > 0 })), bpm: bpmFor(stage), span, cueBeats: 1.5, drone: 0,
      prompt: `${line.map((x) => degName(x, c)).join(' – ')} · ступень ${label} (${CTX_NAME[c]}), тоника ${noteName(home)}`,
      sub: t < 0 ? 'Ступень ниже тоники.' : 'Ступень выше тоники.',
    });
  }
  return null;
}

function singMode(def, stage, ctx) {
  const m = MODES[def.params.mode];
  const S = m.semis;
  const variants = stage <= 2 ? ['scale'] : ['scale', 'char', 'leaps'];
  const v = pick(ctx.rng, variants);
  let semis, text;
  if (v === 'scale') {
    semis = [...S, 12];
    if (stage >= 3) semis = [...semis, ...[...semis].reverse().slice(1)];
    text = stage >= 3 ? 'гамма вверх и вниз' : 'гамма вверх';
  } else if (v === 'char') {
    const c = pick(ctx.rng, m.char);
    semis = [0, c, 0, c, 0]; text = `характерная ступень ${degName(c, def.params.mode)}`;
  } else {
    const pairs = [[0, 5], [2, 6], [0, 4], [1, 5]].map(([a, b]) => [S[a % S.length], S[b % S.length]]);
    const [a, b] = pick(ctx.rng, pairs);
    semis = [a, b, a, b, 0]; text = 'скачки по ступеням лада';
  }
  const events = seq(semis, 1).map((e) => ({ ...e, label: degName(e.semi, def.params.mode) }));
  const span = spanOf(events);
  const tonic = tonicFor(span, ctx);
  if (tonic == null) return null;
  return mkEx(def, {
    tonic, events, bpm: bpmFor(stage), span, cueBeats: 2, drone: 0,
    prompt: `${m.name}: ${text}, тоника ${noteName(tonic)}`, sub: events.map((e) => e.label).join(' '),
  });
}

const CHORD_VERB = { maj: 'мажорное трезвучие', min: 'минорное трезвучие' };
function singChord(def, stage, ctx) {
  const { type, kind } = def.params;
  const size = CHORDS[type].semis.length;
  const inv = kind === 'inv' ? rint(ctx.rng, 1, stage <= 2 ? 1 : size - 1) : 0;
  const tones = chordTones(type, inv);
  const up = [...tones];
  const semis = stage >= 3 ? [...up, ...[...up].reverse().slice(1)] : up;
  const events = seq(semis, 1);
  const span = spanOf(events);
  const tonic = tonicFor(span, ctx);
  if (tonic == null) return null;
  return mkEx(def, {
    tonic, events, bpm: bpmFor(stage), span, cueBeats: 2,
    prompt: inv
      ? `${CHORDS[type].name} ${pcName(tonic)}${CHORDS[type].sym}/${pcName(tonic + tones[0])} — ${INV_NAME[inv]}: начинаешь с ${pcName(tonic + tones[0])}`
      : `${CHORDS[type].name} от ${noteName(tonic)}`,
    sub: `${tones.map((x) => pcName(tonic + x)).join('–')} (${tones.map((x) => degName(x, type)).join('–')}), арпеджио ${stage >= 3 ? 'вверх и вниз' : 'вверх'}`,
  });
}

function singChordDeg(def, stage, ctx) {
  const { size, ctx: c } = def.params;
  const sc = MODES[c === 'major' ? 'ionian' : 'aeolian'].semis;
  const order = shuffle([0, 1, 2, 3, 4, 5, 6], ctx.rng);
  for (const idx of order) {
    const rel = chordOnDegree(sc, idx, size).map((x) => sc[idx] + x);
    const semis = stage >= 3 ? [...rel, ...[...rel].reverse().slice(1)] : rel;
    const events = seq(semis, 1);
    const span = spanOf(events);
    const tonic = tonicFor(span, ctx);
    if (tonic == null) continue;
    return mkEx(def, {
      tonic, events, bpm: bpmFor(stage), span, cueBeats: 2, drone: 0,
      prompt: `${size === 3 ? 'Трезвучие' : 'Септаккорд'} ${ROMAN[idx]} ступени (${noteName(tonic)} ${CTX_NAME[c]})`,
      sub: `арпеджио ${stage >= 3 ? 'вверх и вниз' : 'вверх'}`,
    });
  }
  return null;
}

// ---- фразы ----
const RHYTHMS = { quarters: [1], eighths: [1, 0.5, 0.5, 1, 0.5, 0.5], syncopa: [0.5, 1, 0.5, 1.5, 0.5, 1] };
const WIDTH = { 3: 7, 4: 7, 5: 12, 6: 12, 8: 14 };
// cadence: true — последняя нота удлиняется (кадансовая фраза «приходит домой»). По умолчанию все ноты фразы одной длины.
export function makePhrase({ semis: S, len, rhythm = 'quarters', width, rng, cadence = false }) {
  const ext = [];
  for (let o = -2; o <= 2; o++) S.forEach((x) => ext.push(x + 12 * o));
  ext.sort((a, b) => a - b);
  const lowBound = -Math.floor(width / 3), highBound = lowBound + width;
  const ok = (i) => ext[i] >= lowBound && ext[i] <= highBound;
  const idx0 = ext.indexOf(0);
  const starts = [0, 2, 4].map((k) => idx0 + (k % S.length)).filter(ok);
  let cur = pick(rng, starts.length ? starts : [idx0]);
  const idxs = [cur];
  const steps = [-1, 1, -1, 1, -2, 2, -3, 3, -4, 4];
  const wts = [3, 3, 3, 3, 1.4, 1.4, 0.6, 0.6, 0.3, 0.3];
  while (idxs.length < len) {
    const cand = steps.map((st, k) => ({ i: cur + st, w: wts[k] })).filter((c) => ok(c.i));
    let r = rng() * cand.reduce((a, c) => a + c.w, 0), nxt = cand[0].i;
    for (const c of cand) { r -= c.w; if (r <= 0) { nxt = c.i; break; } }
    cur = nxt; idxs.push(cur);
  }
  if (len >= 4 && ok(idx0)) { // фраза «приходит домой»: заканчивается на тонике
    const L = idxs.length - 1;
    if (idxs[L - 1] === idx0) {
      const nb = [idx0 + 1, idx0 - 1, idx0 + 2, idx0 - 2].find((c) => ok(c) && (L < 2 || c !== idxs[L - 2]));
      if (nb != null) idxs[L - 1] = nb;
    }
    idxs[L] = idx0;
  }
  const durs = RHYTHMS[rhythm];
  let t = 0;
  return idxs.map((i, k) => {
    const d = durs[k % durs.length];
    const b = cadence && k === idxs.length - 1 ? Math.max(1.5, d) : d;
    const e = { semi: ext[i], start: t, beats: b, scored: true };
    t += b;
    return e;
  });
}

function singEcho(def, stage, ctx) {
  const { len, mode, rhythm, wide } = def.params;
  if (wide && maxSpan(ctx.range) < 16) return null; // «широкая» фраза не сжимается под узкий диапазон — она ждёт, пока голос вырастет
  const width = Math.min(wide ? 19 : WIDTH[len], maxSpan(ctx.range));
  if (width < 4) return null;
  for (let attempt = 0; attempt < 8; attempt++) {
    const events = makePhrase({ semis: MODES[mode].semis, len, rhythm, width, rng: ctx.rng, cadence: !!def.params.cadence });
    const span = spanOf(events);
    const tonic = tonicFor(span, ctx);
    if (tonic == null) continue;
    return mkEx(def, {
      tonic, events, bpm: bpmFor(stage), span, cueBeats: 2, drone: 0, preview: true,
      prompt: `Повтори фразу (${len} нот, ${MODES[mode].name.split(' (')[0].toLowerCase()}), тоника ${noteName(tonic)}`,
      sub: events.map((e) => DEG_LABEL[((e.semi % 12) + 12) % 12]).join(' '),
    });
  }
  return null;
}

// ---- гармония ----
const bassOf = (R) => 36 + ((((R - 36) % 12) + 12) % 12);
const TONE_NAME = { 3: 'терцию', 7: 'септиму', 9: 'ноно', 13: 'тринадцатую ступень' };
function singTone(def, stage, ctx) {
  const tone = def.params.tone;
  const types = { 3: ['maj', 'min'], 7: ['maj7', 'm7', 'dom7'], 9: ['maj7', 'm7', 'dom7'], 13: ['dom7'] }[tone];
  const type = pick(ctx.rng, types);
  const semiOf = { 3: type === 'maj' ? 4 : 3, 7: type === 'maj7' ? 11 : 10, 9: 2, 13: 9 }[tone];
  for (const t of semiOf > 0 ? [semiOf - 12, semiOf] : [semiOf]) {
    const R = tonicFor({ min: t, max: t }, ctx);
    if (R == null) continue;
    return mkEx(def, {
      tonic: R, events: seq([t], 1), bpm: bpmFor(stage), span: { min: t, max: t }, cueBeats: 1.5,
      drone: bassOf(R) - R, droneAlways: true,
      backing: [{ midis: voicing(R, type), start: 0, beats: 1 }], // сам аккорд — подсказка стадий 1–2
      prompt: `Над басом ${pcName(R)} спой ${TONE_NAME[tone]} аккорда ${pcName(R)}${CHORDS[type].sym}`,
      sub: 'Бас звучит всё время.',
    });
  }
  return null;
}

const PROGS = {
  IVviIV: { name: 'I–V–vi–IV', roots: [0, 7, 9, 5], types: ['maj', 'maj', 'min', 'maj'], beats: 4 },
  iiVI: { name: 'ii–V–I', roots: [2, 7, 0], types: ['m7', 'dom7', 'maj7'], beats: 4 },
  blues: { name: '12-тактовый блюз', roots: [0, 0, 0, 0, 5, 5, 0, 0, 7, 5, 0, 7], types: Array(12).fill('dom7'), beats: 2 },
};
function singRoots(def, stage, ctx) {
  const P = PROGS[def.params.prog];
  const semis = [];
  P.roots.forEach((r) => {
    const prev = semis.length ? semis[semis.length - 1] : 0;
    const c = [r, r - 12].sort((a, b) => Math.abs(a - prev) - Math.abs(b - prev));
    semis.push(c[0]);
  });
  const events = P.roots.map((_, i) => ({ semi: semis[i], start: i * P.beats, beats: P.beats, scored: true }));
  const span = spanOf(events);
  const tonic = tonicFor(span, ctx);
  if (tonic == null) return null;
  return mkEx(def, {
    tonic, events, bpm: P.beats * bpmFor(stage), span, cueBeats: 2, // каждый аккорд — длиной в одну «ноту» стадии
    backing: P.roots.map((r, i) => ({ midis: voicing(tonic + r, P.types[i], 0, 53), start: i * P.beats, beats: P.beats })),
    prompt: `Спой корни прогрессии ${P.name} в тональности ${pcName(tonic)}`,
    sub: P.roots.map((r) => ROMAN[[0, 2, 4, 5, 7, 9, 11].indexOf(r % 12)] || '').join(' – '),
  });
}

function singGuide(def, stage, ctx) {
  const A = ctx.rng() < 0.5;
  const semis = A ? [5, 5, 4] : [0, -1, -1];
  const events = seq(semis, 1);
  const span = spanOf(events);
  const tonic = tonicFor(span, ctx);
  if (tonic == null) return null;
  const roots = [2, 7, 0], types = ['m7', 'dom7', 'maj7'];
  return mkEx(def, {
    tonic, events, bpm: bpmFor(stage), span, cueBeats: 2,
    backing: roots.map((r, i) => ({ midis: voicing(tonic + r, types[i], 0, 53), start: i, beats: 1 })),
    prompt: `Гайд-тоны в ii–V–I (${pcName(tonic)}): ${A ? 'терция → септима → терция' : 'септима → терция → септима'}`,
    sub: 'Ведёшь голос по самым важным звукам аккордов.',
  });
}

function singVoice2(def, stage, ctx) {
  const steps = def.params.interval === 'third' ? 2 : 5;
  const S = MODES.ionian.semis;
  const ext = [];
  for (let o = -2; o <= 3; o++) S.forEach((x) => ext.push(x + 12 * o));
  ext.sort((a, b) => a - b);
  for (let attempt = 0; attempt < 8; attempt++) {
    const mel = makePhrase({ semis: S, len: 4, rhythm: 'quarters', width: 7, rng: ctx.rng });
    const harm = mel.map((e) => ({ ...e, semi: ext[ext.indexOf(e.semi) + steps] }));
    const span = spanOf(harm);
    const tonic = tonicFor(span, ctx);
    if (tonic == null) continue;
    return mkEx(def, {
      tonic, events: harm, bpm: bpmFor(stage), span, cueBeats: 2,
      backing: mel.map((e) => ({ midis: [tonic + e.semi], start: e.start, beats: e.beats })), backingAlways: true,
      prompt: `Спой ${steps === 2 ? 'терцию' : 'сексту'} над мелодией, тоника ${noteName(tonic)}`,
      sub: 'Мелодия звучит — ты поёшь второй голос выше.',
    });
  }
  return null;
}

// ---- моторика ----
function midRange(range, ctx, margin = 2) {
  const lo = range.lo + margin, hi = Math.max(lo, range.hi - margin);
  const all = Array.from({ length: hi - lo + 1 }, (_, k) => lo + k);
  const free = all.filter((x) => !(ctx.avoid || []).includes(x)); // не повторяем ноту предыдущей попытки
  return pick(ctx.rng, free.length ? free : all);
}
function singMotor(def, stage, ctx) {
  const k = def.params.kind;
  const r = ctx.range;
  if (k === 'hold') {
    const tonic = ctx.fixedTonic != null ? ctx.fixedTonic : midRange(r, ctx);
    return mkEx(def, { tonic, events: [{ semi: 0, start: 0, beats: 5, scored: false }], bpm: 60, span: { min: 0, max: 0 }, cueBeats: 1.5,
      scoring: { kind: 'hold', tol: ladder(stage, [30, 25, 20, 15, 10]) },
      prompt: `Держи ноту ${noteName(tonic)} ровно 5 секунд`, sub: 'Без вибрато и дрейфа.' });
  }
  if (k === 'attack') {
    const tonic = midRange(r, ctx);
    return mkEx(def, { tonic, events: [{ semi: 0, start: 0, beats: 2, scored: false }], bpm: 60, span: { min: 0, max: 0 }, cueBeats: 1.5,
      scoring: { kind: 'attack', tol: ladder(stage, [50, 40, 30, 25, 20]) },
      prompt: `Возьми ноту ${noteName(tonic)} с первого раза`, sub: 'Не «подъезжай» к ноте снизу.' });
  }
  if (k === 'dynamics') {
    const tonic = midRange(r, ctx, 3);
    return mkEx(def, { tonic, events: [{ semi: 0, start: 0, beats: 6, scored: false }], bpm: 60, span: { min: 0, max: 0 }, cueBeats: 1.5,
      scoring: { kind: 'dynamics', tol: ladder(stage, [50, 40, 35, 30, 25]) },
      prompt: `Крещендо на ноте ${noteName(tonic)}: от тихого к громкому`, sub: 'Высота остаётся на месте.' });
  }
  if (k === 'siren') {
    const w = Math.max(5, Math.min(12, maxSpan(r) - 1));
    const tonic = tonicFor({ min: 0, max: w }, ctx);
    if (tonic == null) return null;
    return mkEx(def, { tonic, events: [], bpm: 60, span: { min: 0, max: w }, cueBeats: 1.5,
      path: [{ beat: 0, semi: 0 }, { beat: 4, semi: w }, { beat: 8, semi: 0 }],
      scoring: { kind: 'siren', tol: ladder(stage, [300, 250, 200, 170, 140]) },
      prompt: `Сирена: плавно от ${noteName(tonic)} вверх до ${noteName(tonic + w)} и обратно`, sub: 'Без скачков — голос скользит.' });
  }
  if (k === 'range') {
    const side = ctx.rng() < 0.5 ? 'hi' : 'lo';
    const edge = side === 'hi' ? r.hi : r.lo;
    return mkEx(def, { tonic: edge, events: [], bpm: 60, span: { min: 0, max: 0 }, cueBeats: 1.5,
      scoring: { kind: 'range', side, edge },
      prompt: side === 'hi' ? 'Спой выше, чем твоя верхняя комфортная нота — осторожно' : 'Спой ниже, чем твоя нижняя комфортная нота — осторожно',
      sub: 'Услышишь свою граничную ноту. Без напряжения: если неприятно — остановись.' });
  }
  return null;
}

export function singExercise(def, stage, ctx) {
  const c = { rng: Math.random, states: {}, range: { lo: 43, hi: 64 }, ...ctx };
  switch (def.family) {
    case 'interval': return singInterval(def, stage, c);
    case 'degree': return singDegree(def, stage, c);
    case 'mode': return singMode(def, stage, c);
    case 'chord': return singChord(def, stage, c);
    case 'chordDeg': return singChordDeg(def, stage, c);
    case 'echo': return singEcho(def, stage, c);
    case 'harm_tone': return singTone(def, stage, c);
    case 'harm_roots': return singRoots(def, stage, c);
    case 'harm_guide': return singGuide(def, stage, c);
    case 'harm_voice2': return singVoice2(def, stage, c);
    case 'motor': return singMotor(def, stage, c);
    default: return null;
  }
}

// Доступно ли пение по этому навыку при данном диапазоне (проверяем несколькими пробными генерациями)
const feasCache = new Map();
export function singFeasible(def, range) {
  const key = `${def.id}|${range.lo}|${range.hi}`;
  if (feasCache.has(key)) return feasCache.get(key);
  let ok = false;
  for (let i = 0; i < 12 && !ok; i++) {
    let s = i + 1;
    const rng = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    ok = !!singExercise(def, 3, { range, rng });
  }
  feasCache.set(key, ok);
  return ok;
}

export { SKILLS, SKILL_BY_ID, DEGREE_ORDER };
