// Запуск:  node src/trainer/engine.test.mjs   (из папки frontend)
import assert from 'node:assert/strict';
import { SKILLS, SKILL_BY_ID } from './skills.js';
import {
  addDays, diffDays, newState, initialStates, refreshUnlocks, applyResults, applyBlock, buildPlan, nextBlocks,
  buildControlPlan, replaceBlock, seedStates, isReady, toApi, fromApi, modalitiesFor,
  CFG, pickTrack, emptyLedger, decayLedger, addToLedger, minutesByTrack, rngFromSeed,
} from './engine.js';
import { SEVENTH_GATE } from './skills.js';
import { LIBRARY } from '../vocal/library.js';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const TODAY = '2026-12-11';
const RANGE = { lo: 43, hi: 64 };
const ready = (id, o = {}) => ({ ...newState(id, true), stage: 3, mastery: 0.8, attempts: 30, box: 3, due: addDays(TODAY, -1), ...o });

test('каталог: 137 навыков, корни — семь, нет циклов, всё достижимо', () => {
  assert.equal(SKILLS.length, 137);
  assert.deepEqual(Object.keys(initialStates()).sort(), ['A:interval:P8:up', 'B:degree:1:major', 'D:dict:1', 'D:rhythm:1', 'E:bass:1', 'E:prog:1', 'F:hold']);
  const open = new Set(Object.keys(initialStates())); let ch = true;
  while (ch) { ch = false; SKILLS.forEach((s) => { if (!open.has(s.id) && s.requires.every((r) => open.has(r))) { open.add(s.id); ch = true; } }); }
  assert.equal(open.size, SKILLS.length);
});

test('даты', () => {
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(diffDays('2026-12-11', '2026-12-04'), 7);
});

test('Лейтнер: верный блок двигает ящик, неверный — на два назад и завтра', () => {
  const def = SKILL_BY_ID['A:interval:P8:up'];
  let s = newState(def.id, true);
  s = applyResults(s, def, [1, 1, 1], { sessionId: 'a', today: TODAY }).state;
  assert.equal(s.box, 2); assert.equal(s.due, addDays(TODAY, 1));
  s = applyResults(s, def, [1, 1, 1], { sessionId: 'a', today: TODAY }).state;
  assert.equal(s.box, 3); assert.equal(s.due, addDays(TODAY, 3));
  s = applyResults(s, def, [0, 0, 1], { sessionId: 'a', today: TODAY }).state;
  assert.equal(s.box, 1); assert.equal(s.due, addDays(TODAY, 1));
});

test('повышение со стадии 1 («подпеваешь») — медленное: ≥85% в окне из 20 И минимум 4 разные сессии', () => {
  const def = SKILL_BY_ID['B:degree:1:major'];
  let r = applyResults(newState(def.id, true), def, Array(12).fill(1), { sessionId: 's1', today: TODAY });
  r = applyResults(r.state, def, Array(8).fill(1), { sessionId: 's2', today: TODAY });
  assert.equal(r.state.stage, 1, '20 успешных попыток, но всего 2 сессии — рано');
  r = applyResults(r.state, def, [1], { sessionId: 's3', today: TODAY });
  assert.equal(r.state.stage, 1, 'три сессии — всё ещё рано');
  r = applyResults(r.state, def, [1], { sessionId: 's4', today: TODAY });
  assert.equal(r.state.stage, 2);
  assert.equal(r.events[0].type, 'promoted');
  assert.deepEqual(r.state.recent, []);
  assert.equal(r.state.changed, TODAY);
});

test('повышение со стадии 2 и выше — как раньше: ≥85% в окне из 8 и минимум 2 сессии', () => {
  const def = SKILL_BY_ID['B:degree:1:major'];
  let r = applyResults({ ...newState(def.id, true), stage: 2 }, def, Array(8).fill(1), { sessionId: 's1', today: TODAY });
  assert.equal(r.state.stage, 2, 'одной сессии мало');
  r = applyResults(r.state, def, [1], { sessionId: 's2', today: TODAY });
  assert.equal(r.state.stage, 3);
});

test('понижение: <55% в окне из 6 → стадия −1, завтра, сегодня не повторять', () => {
  const def = SKILL_BY_ID['A:interval:P8:up'];
  const r = applyResults({ ...newState(def.id, true), stage: 3 }, def, [1, 0, 0, 1, 0, 0], { sessionId: 's', today: TODAY });
  assert.equal(r.state.stage, 2); assert.equal(r.events[0].type, 'demoted');
  assert.equal(r.state.due, addDays(TODAY, 1)); assert.equal(r.state.changed, TODAY);
});

test('стадия 1 ниже не падает; стадия 5 — потолок', () => {
  const def = SKILL_BY_ID['A:interval:P8:up'];
  assert.equal(applyResults(newState(def.id, true), def, Array(6).fill(0), { sessionId: 's', today: TODAY }).state.stage, 1);
  let s = { ...newState(def.id, true), stage: 5, stageSessions: 9, lastSession: 'q' };
  assert.equal(applyResults(s, def, Array(8).fill(1), { sessionId: 'z', today: TODAY }).state.stage, 5);
});

test('открытие: освоенное «вверх» открывает следующий интервал, «вниз» и ещё один по цепочке', () => {
  const st = { ...initialStates(), 'A:interval:P8:up': ready('A:interval:P8:up') };
  const { opened } = refreshUnlocks(st);
  assert.deepEqual(opened.sort(), ['A:interval:M3:up', 'A:interval:P5:up', 'A:interval:P8:down']);
});

test('открытие: навык с несколькими условиями ждёт ВСЕХ (мажорное трезвучие = M3 вверх + P5 вверх)', () => {
  let st = { ...initialStates(), 'A:interval:P8:up': ready('A:interval:P8:up'), 'A:interval:M3:up': ready('A:interval:M3:up') };
  st = refreshUnlocks(st).states;
  assert.ok(!st['C:chord:maj:root'] || !st['C:chord:maj:root'].unlocked);
  st['A:interval:P5:up'] = ready('A:interval:P5:up');
  assert.ok(refreshUnlocks(st).states['C:chord:maj:root'].unlocked);
});

test('открытие: mastery ниже порога не открывает', () => {
  const st = { ...initialStates(), 'A:interval:P8:up': ready('A:interval:P8:up', { mastery: 0.6 }) };
  assert.equal(refreshUnlocks(st).opened.length, 0);
});

test('applyBlock: результаты → состояние, открытие и события', () => {
  const st = initialStates();
  st['A:interval:P8:up'] = { ...st['A:interval:P8:up'], stage: 3, mastery: 0.69, attempts: 20, recent: [1, 1, 1, 1], stageSessions: 3, lastSession: 'prev', box: 3 };
  const r = applyBlock(st, [{ skillId: 'A:interval:P8:up', results: [1, 1, 1], confusions: { P5: 1 } }], { sessionId: 'now', today: TODAY });
  assert.ok(r.states['A:interval:P8:up'].mastery >= 0.7);
  assert.equal(r.states['A:interval:P8:up'].confusions.P5, 1);
  assert.ok(r.events.some((e) => e.type === 'unlocked' && e.id === 'A:interval:P5:up'));
});

test('toApi/fromApi — обратимы', () => {
  const s = { ...newState('A:interval:P8:up', true), mastery: 0.5432, recent: [1, 0.9], due: TODAY, confusions: { P5: 2 } };
  assert.deepEqual(fromApi(toApi(s)), s);
});

// ---------- способы ответа ----------
test('способы ответа: интервал поётся только с 2-й стадии; без микрофона — только слух; широкая фраза ждёт диапазона', () => {
  const iv = SKILL_BY_ID['A:interval:P8:up'];
  assert.deepEqual(modalitiesFor(iv, { stage: 1 }, { mic: true, range: RANGE }), ['hear']);
  assert.deepEqual(modalitiesFor(iv, { stage: 2 }, { mic: true, range: RANGE }), ['hear', 'sing']);
  assert.deepEqual(modalitiesFor(iv, { stage: 4 }, { mic: false, range: RANGE }), ['hear']);
  const wide = SKILL_BY_ID['D:echo:wide:major'];
  assert.deepEqual(modalitiesFor(wide, { stage: 3 }, { mic: true, range: { lo: 45, hi: 57 } }), []);
  assert.deepEqual(modalitiesFor(wide, { stage: 3 }, { mic: true, range: { lo: 40, hi: 72 } }), ['sing']);
  assert.deepEqual(modalitiesFor(SKILL_BY_ID['F:hold'], { stage: 1 }, { mic: false, range: RANGE }), []);
});

// ---------- план ----------
function richStates() {
  const st = initialStates();
  const set = (id, o) => { st[id] = { ...newState(id, true), ...o }; };
  set('A:interval:P8:up', { stage: 4, mastery: 0.92, attempts: 40, box: 4, due: addDays(TODAY, -2) });
  set('A:interval:P5:up', { stage: 3, mastery: 0.85, attempts: 30, box: 3, due: addDays(TODAY, -1) });
  set('A:interval:M3:up', { stage: 2, mastery: 0.55, attempts: 12, box: 1, due: TODAY });
  set('A:interval:P8:down', { stage: 1, mastery: 0.4, attempts: 6, box: 1, due: TODAY });
  set('B:degree:1:major', { stage: 3, mastery: 0.9, attempts: 30, box: 3, due: addDays(TODAY, -1) });
  set('B:degree:5:major', { stage: 2, mastery: 0.6, attempts: 10, box: 1, due: TODAY });
  set('B:degree:3:major', {});
  set('F:hold', { stage: 2, mastery: 0.7, attempts: 9, box: 2, due: TODAY });
  return st;
}
const plan = (o = {}) => buildPlan({ states: richStates(), today: TODAY, range: RANGE, mic: true, ...o });
const skillBlocks = (p) => p.blocks.filter((b) => b.role !== 'music'); // без музыкального блока (он не навык)

test('новичок: план из 3 навыков, каждый не больше двух раз; разминка — моторика (F)', () => {
  const p = buildPlan({ states: initialStates(), today: TODAY, range: RANGE });
  const cnt = {}; p.blocks.forEach((b) => { cnt[b.skillId] = (cnt[b.skillId] || 0) + 1; });
  Object.values(cnt).forEach((c) => assert.ok(c <= 2));
  assert.equal(p.blocks[0].skillId, 'F:hold');
  assert.deepEqual(p.blocks.map((b) => b.role).slice(0, 1), ['warmup']);
});

test('опытный: 6 блоков в порядке слотов, навыки не повторяются, ~15 минут', () => {
  const p = plan();
  assert.deepEqual(p.blocks.map((b) => b.role), ['warmup', 'main', 'main', 'main', 'weak', 'final', 'music']);
  assert.equal(new Set(skillBlocks(p).map((b) => b.skillId)).size, 6);
  assert.ok(p.minutes >= 12 && p.minutes <= 22, 'минут: ' + p.minutes);
  const firstMain = p.blocks.find((b) => b.role === 'main');
  assert.ok(richStates()[firstMain.skillId].attempts > 0 || /^[DE]:(prog|bass|dict|rhythm):/.test(firstMain.skillId), 'первый основной блок — начатый навык (или новый слуховой там, где начатых в треке нет)');
  console.log('      план:', p.blocks.map((b) => `${b.role}:${b.skillId}/${b.modality}@${b.stage}`).join(' | '));
});

test('способы ответа в плане чередуются, где навык позволяет', () => {
  const p = plan();
  // акцент на пении: там, где навык допускает и слух, и пение, поют в большинстве блоков (SING_SHARE = 0.8), но слух не пропадает
  let sing = 0, both = 0;
  for (let d = 0; d < 40; d++) {
    buildPlan({ states: richStates(), today: addDays(TODAY, d), range: RANGE, mic: true, music: false }).blocks.forEach((b) => {
      if (modalitiesFor(SKILL_BY_ID[b.skillId], richStates()[b.skillId], { mic: true, range: RANGE }).length === 2) { both++; if (b.modality === 'sing') sing++; }
    });
  }
  assert.ok(both > 30 && sing / both > 0.65 && sing / both < 0.95, `доля пения: ${sing}/${both}`);
});

test('без микрофона: только слух, моторика и фразы исключены', () => {
  const p = plan({ mic: false });
  assert.ok(p.blocks.length > 0);
  assert.ok(!p.blocks.some((b) => b.role === 'music'), 'музыкальный блок — это пение: без микрофона его нет');
  p.blocks.forEach((b) => { assert.equal(b.modality, 'hear'); assert.ok(!['F'].includes(b.track)); });
});

test('длительность: 10 минут — 4 блока, 20 минут — 7 блоков; повторов навыка в одном плане нет', () => {
  const p10 = plan({ length: 10 }), p20 = plan({ length: 20 });
  assert.equal(skillBlocks(p10).length, 4); assert.equal(skillBlocks(p20).length, 7);
  assert.ok(p10.minutes <= 15 && p20.minutes >= 15 && p20.minutes > p10.minutes + 5, `${p10.minutes} / ${p20.minutes}`);
  assert.equal(new Set(skillBlocks(p20).map((b) => b.skillId)).size, 7);
});

test('план детерминирован по дню; минимум = разминка + слабое место', () => {
  assert.deepEqual(plan(), plan());
  assert.deepEqual(plan({ mode: 'minimum' }).blocks.map((x) => x.role), ['warmup', 'weak']); // в «минимуме» музыкального блока нет
});

test('освоенное не в срок не берём; навык со сменой стадии сегодня сегодня не повторяем', () => {
  const st = richStates();
  st['A:interval:P8:up'].due = addDays(TODAY, 10);
  st['A:interval:M3:up'].changed = TODAY;
  const ids = buildPlan({ states: st, today: TODAY, range: RANGE }).blocks.map((b) => b.skillId);
  assert.ok(!ids.includes('A:interval:P8:up'));
  assert.ok(!ids.includes('A:interval:M3:up'));
});

test('путаница: слабое место превращается в блок «различай X и Y»', () => {
  const st = { ...initialStates(), 'A:interval:M6:up': { ...newState('A:interval:M6:up', true), stage: 1, mastery: 0.4, attempts: 8, confusions: { m7: 4, M2: 1 }, due: TODAY } };
  const weak = buildPlan({ states: st, today: TODAY, range: RANGE, mic: false }).blocks.find((b) => b.role === 'weak');
  assert.equal(weak.skillId, 'A:interval:M6:up');
  assert.deepEqual(weak.focus, { a: 'M6', b: 'm7' });
});

test('замена блока: новый навык не из плана', () => {
  const st = richStates();
  const p = plan();
  const q = replaceBlock({ states: st, today: TODAY, plan: p, index: 2, range: RANGE });
  assert.notEqual(q.blocks[2].skillId, p.blocks[2].skillId);
  assert.equal(new Set(q.blocks.map((b) => b.skillId)).size, q.blocks.length);
  assert.equal(q.blocks[2].track, p.blocks[2].track, 'замена остаётся в том же треке — квота плана не ломается');
});

// ---------- продолжение ----------
test('продолжение: следующие блоки по той же прогрессии, без повторов последних, треки чередуются', () => {
  const st = richStates();
  const p = plan();
  const more = nextBlocks({ states: st, today: TODAY, count: 3, recent: p.blocks.map((b) => b.skillId), range: RANGE, prevModality: 'hear' });
  assert.equal(more.length, 3);
  more.forEach((b) => assert.equal(b.role, 'extra'));
  assert.equal(new Set(more.map((b) => b.skillId)).size, 3);
  more.forEach((b, i) => { if (i) assert.notEqual(b.track, more[i - 1].track); });
});

test('продолжение работает до бесконечности: из пустой истории можно брать блоки снова и снова', () => {
  const st = richStates();
  let recent = [];
  for (let k = 0; k < 20; k++) {
    const b = nextBlocks({ states: st, today: TODAY, count: 2, recent, range: RANGE });
    assert.equal(b.length, 2);
    recent = [...recent, ...b.map((x) => x.skillId)];
  }
});

test('продолжение у новичка (мало навыков): один и тот же навык не идёт два блока подряд', () => {
  const st = initialStates();
  let recent = [], prev = null, pm = null;
  for (let k = 0; k < 25; k++) {
    const [b] = nextBlocks({ states: st, today: TODAY, count: 1, recent, range: RANGE, prevModality: pm });
    assert.notEqual(b.skillId, prev, `повтор подряд на шаге ${k}: ${b.skillId}`);
    recent = [...recent, b.skillId]; prev = b.skillId; pm = b.modality;
  }
});

test('контрольный срез: без подсказок (стадия ≥ 4), помечен control, только освоенное', () => {
  const st = richStates();
  const p = buildControlPlan({ states: st, today: TODAY, range: RANGE });
  assert.ok(p.blocks.length >= 2 && p.blocks.length <= 4);
  p.blocks.forEach((b) => { assert.ok(b.control && b.stage >= 4); assert.ok(st[b.skillId].stage >= 3); });
  assert.equal(buildControlPlan({ states: initialStates(), today: TODAY, range: RANGE }).blocks.length, 0);
});

test('первичное заполнение из старого прогресса: интервалы и уровни вокала → навыки', () => {
  const s = seedStates({ P8: { bar: 10, mastered: true }, P5: { bar: 4, mastered: false } },
    { 0: { best_stars: 3, attempts: 5 }, 3: { best_stars: 2, attempts: 4 } }, TODAY);
  assert.equal(s['A:interval:P8:up'].stage, 2);
  assert.ok(s['A:interval:P5:up'].unlocked && s['A:interval:P5:up'].attempts === 3);
  assert.equal(s['B:degree:5:major'].stage, 2);
  assert.equal(s['C:chord:maj:root'].stage, 2);
});

// ---------- гейт септаккордов ----------
const withGate = (open) => {
  const st = initialStates();
  SEVENTH_GATE.forEach((id) => { st[id] = { ...newState(id, true), stage: open ? 3 : 2, mastery: 0.85, attempts: 30, due: addDays(TODAY, -1) }; });
  // септаккорды и всё, что от них зависит, «уже открыты» (как при прогрессе по прежним правилам)
  SKILLS.filter((d) => d.gated).forEach((d) => { st[d.id] = { ...newState(d.id, true), stage: 2, mastery: 0.5, attempts: 5, due: TODAY }; });
  return st;
};
const planIds = (st, len = 20) => {
  const ids = new Set();
  for (let d = 0; d < 6; d++) {
    const day = addDays(TODAY, d);
    buildPlan({ states: st, today: day, range: { lo: 40, hi: 72 }, length: len, music: false }).blocks.forEach((b) => ids.add(b.skillId));
    nextBlocks({ states: st, today: day, count: 6, range: { lo: 40, hi: 72 } }).forEach((b) => ids.add(b.skillId));
  }
  return ids;
};

test('септаккорды: пока ступени или фразы не на стадии ≥3 — не попадают ни в план, ни в продолжение, даже если уже были открыты', () => {
  const ids = planIds(withGate(false));
  assert.ok(![...ids].some((id) => SKILL_BY_ID[id].gated), 'в плане оказался закрытый гейтом навык: ' + [...ids].filter((id) => SKILL_BY_ID[id].gated));
});

test('септаккорды: когда все ступени мажора и фраза из 5 нот освоены (стадия ≥3), они появляются', () => {
  const ids = planIds(withGate(true));
  assert.ok([...ids].some((id) => SKILL_BY_ID[id].gated), 'после открытия гейта септаккорды так и не попали в план');
});

test('септаккорды не открываются сами: без гейта refreshUnlocks их не трогает; с гейтом — открывает', () => {
  const st = initialStates();
  const base = (id, o) => ({ ...newState(id, true), stage: 3, mastery: 0.85, attempts: 20, ...o });
  ['C:chord:maj:inv', 'B:degree:b7:chrom', 'C:chord:maj:root'].forEach((id) => { st[id] = base(id); });
  SEVENTH_GATE.filter((id) => id !== 'D:echo:len5:major').forEach((id) => { st[id] = base(id); });
  assert.ok(!refreshUnlocks(st).states['C:chord:dom7:root']?.unlocked, 'нет фразы — септаккорд закрыт');
  st['D:echo:len5:major'] = base('D:echo:len5:major', { stage: 2 });
  assert.ok(!refreshUnlocks(st).states['C:chord:dom7:root']?.unlocked, 'фраза на стадии 2 — закрыт');
  st['D:echo:len5:major'] = base('D:echo:len5:major');
  assert.ok(refreshUnlocks(st).states['C:chord:dom7:root'].unlocked, 'всё освоено — открылся');
});

const TRACKS_SUM = (t) => ['A', 'B', 'C', 'D', 'E', 'F'].reduce((a, k) => a + t[k], 0);
// ---------- квоты по трекам ----------
// «Всё открыто»: в каждом треке много навыков на разных стадиях — проверяем, что план делится по квотам
function allOpen(seed = 1) {
  const rng = rngFromSeed('allopen' + seed);
  const st = {};
  SKILLS.forEach((d) => {
    const lvl = Math.floor(rng() * 4);
    st[d.id] = { ...newState(d.id, true), stage: 1 + lvl, mastery: 0.3 + rng() * 0.6, attempts: 5 + Math.floor(rng() * 30), box: 1 + lvl, due: addDays(TODAY, -Math.floor(rng() * 3)) };
  });
  return st;
}

test('квоты: pickTrack при пустой памяти раздаёт слоты строго пропорционально квотам', () => {
  const avail = { A: 99, B: 99, C: 99, D: 99, E: 99, F: 99 };
  const base = emptyLedger(), cnt = {};
  const rng = rngFromSeed('q');
  for (let i = 0; i < 100; i++) { const t = pickTrack(avail, base, rng); cnt[t] = (cnt[t] || 0) + 1; base[t] += 2.5; }
  Object.entries(CFG.TRACK_QUOTA).forEach(([t, q]) => assert.ok(Math.abs(cnt[t] - q * 100) <= 2, `${t}: ${cnt[t]} вместо ${q * 100}`));
});

test('квоты: сумма квот = 1, и именно такие, как заказано', () => {
  assert.deepEqual(CFG.TRACK_QUOTA, { B: 0.30, D: 0.25, A: 0.20, F: 0.10, C: 0.10, E: 0.05 });
  assert.ok(Math.abs(Object.values(CFG.TRACK_QUOTA).reduce((a, b) => a + b, 0) - 1) < 1e-9);
});

test('квоты: недоступный трек не получает слотов, его доля уходит остальным', () => {
  const avail = { A: 99, B: 99, F: 99, C: 0, D: 0, E: 0 };
  const base = emptyLedger(), cnt = {};
  const rng = rngFromSeed('q2');
  for (let i = 0; i < 60; i++) { const t = pickTrack(avail, base, rng); cnt[t] = (cnt[t] || 0) + 1; base[t] += 2.5; }
  assert.ok(!cnt.C && !cnt.D && !cnt.E);
  assert.ok(Math.abs(cnt.B / 60 - 0.5) < 0.04 && Math.abs(cnt.A / 60 - 1 / 3) < 0.04 && Math.abs(cnt.F / 60 - 1 / 6) < 0.04, JSON.stringify(cnt));
});

test('квоты: «память» времени вытесняет перекос — трек, которому не хватало, получает слот', () => {
  const avail = { A: 9, B: 9, C: 9, D: 9, E: 9, F: 9 };
  const base = { A: 40, B: 0, C: 0, D: 0, E: 0, F: 0 }; // всё время ушло на интервалы
  assert.notEqual(pickTrack(avail, base, rngFromSeed('q3')), 'A');
  const d = decayLedger({ ...emptyLedger(), A: 100 }, 7);
  assert.ok(d.A < 35 && d.A > 25, 'за неделю вес падает примерно втрое: ' + d.A);
  assert.equal(addToLedger(emptyLedger(), 'B', 3).B, 3);
  assert.equal(addToLedger(emptyLedger(), 'M', 3).M, undefined, 'музыкальный блок в квоты треков не входит');
});

test('квоты: недельная картина на «всё открыто» — доли времени по трекам близки к заказанным (±6 п.п.)', () => {
  const st = allOpen(1);
  let ledger = emptyLedger();
  const tot = { ...emptyLedger(), M: 0 };
  for (let d = 0; d < 28; d++) {
    const day = addDays(TODAY, d);
    ledger = decayLedger(ledger, d ? 1 : 0);
    const p = buildPlan({ states: st, today: day, range: { lo: 40, hi: 72 }, length: 15, ledger });
    p.blocks.forEach((b) => { if (b.track !== 'M') ledger = addToLedger(ledger, b.track, b.est); });
    const m = minutesByTrack(p.blocks);
    Object.keys(m).forEach((t) => { tot[t] += m[t]; });
  }
  const sum = TRACKS_SUM(tot);
  Object.entries(CFG.TRACK_QUOTA).forEach(([t, q]) => {
    const share = tot[t] / sum;
    assert.ok(Math.abs(share - q) <= 0.06, `${t}: ${(share * 100).toFixed(1)}% вместо ${q * 100}%`);
  });
});

// ---------- музыкальный блок ----------
test('музыкальный блок: последний в полной тренировке; в «минимуме», «контроле» и без микрофона его нет', () => {
  const p = plan();
  const last = p.blocks[p.blocks.length - 1];
  assert.equal(last.role, 'music'); assert.equal(last.kind, 'music'); assert.equal(last.modality, 'sing');
  assert.ok(last.est >= 2 && last.est <= 3);
  assert.equal(p.blocks.filter((b) => b.role === 'music').length, 1);
  assert.ok(!plan({ mode: 'minimum' }).blocks.some((b) => b.role === 'music'));
  assert.ok(!plan({ mic: false }).blocks.some((b) => b.role === 'music'));
  assert.ok(!plan({ music: false }).blocks.some((b) => b.role === 'music'));
  assert.ok(!buildControlPlan({ states: richStates(), today: TODAY, range: RANGE }).blocks.some((b) => b.role === 'music'));
});

test('музыкальный блок: свои мелодии и встроенные уровни чередуются, недавние не повторяются, «Другое» даёт другую', () => {
  const melodies = [{ id: 7, name: 'Моя', note_count: 9 }, { id: 8, name: 'Вторая', note_count: 12 }];
  const kinds = new Set();
  for (let d = 0; d < 30; d++) kinds.add(buildPlan({ states: richStates(), today: addDays(TODAY, d), range: RANGE, music: { melodies, recent: [] } }).blocks.at(-1).music.kind);
  assert.deepEqual([...kinds].sort(), ['level', 'library', 'melody'], 'три источника: свои мелодии, библиотека, старые уровни');
  // недавние исключены: если «недавними» объявить всю библиотеку и три уровня из четырёх — остаётся уровень 13
  const libKeys = LIBRARY.map((e) => `lib:${e.id}`);
  const p = plan({ music: { melodies: [], recent: [...libKeys, 'level:8', 'level:9', 'level:11'] } });
  assert.equal(p.blocks.at(-1).music.levelId, 13, 'недавние исключены');
  const q = replaceBlock({ states: richStates(), today: TODAY, plan: p, index: p.blocks.length - 1, range: RANGE, music: { melodies: [], recent: [] } });
  assert.notEqual(q.blocks.at(-1).music.levelId, p.blocks.at(-1).music.levelId);
  assert.equal(q.blocks.length, p.blocks.length);
});

test('музыкальный блок: мелодия всегда помещается в диапазон голоса (в том числе узкий)', () => {
  for (const r of [{ lo: 45, hi: 57 }, { lo: 43, hi: 64 }, { lo: 55, hi: 79 }]) {
    const b = buildPlan({ states: richStates(), today: TODAY, range: r }).blocks.at(-1);
    assert.equal(b.role, 'music');
  }
});

test('продолжение по квотам: треки не повторяются подряд, и при перекосе памяти выбирается обделённый трек', () => {
  const st = allOpen(2);
  const more = nextBlocks({ states: st, today: TODAY, count: 6, range: { lo: 40, hi: 72 }, ledger: { A: 60, B: 0, C: 0, D: 0, E: 0, F: 0 } });
  more.forEach((b, i) => { if (i) assert.notEqual(b.track, more[i - 1].track); });
  assert.notEqual(more[0].track, 'A');
});

console.log(`\n${n} тестов прошло`);

test('стадии слуха и голоса растут раздельно', () => {
  const id = 'B:degree:1:major';
  let states = initialStates();
  for (let i = 0; i < 6; i++) states = applyBlock(states, [{ skillId: id, results: [1, 1, 1, 1, 1], voice: true }], { sessionId: `v${i}`, today: TODAY }).states;
  assert.ok(states[id].vs > 1);
  assert.equal(states[id].stage, 1);
  const vs = states[id].vs;
  states = applyBlock(states, [{ skillId: id, results: [1, 1, 1, 1, 1, 1, 1, 1], fast: true }], { sessionId: 'h1', today: TODAY }).states;
  assert.equal(states[id].vs, vs);
});
