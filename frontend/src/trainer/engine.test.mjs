// Запуск:  node src/trainer/engine.test.mjs   (из папки frontend)
import assert from 'node:assert/strict';
import { SKILLS, SKILL_BY_ID } from './skills.js';
import {
  addDays, diffDays, newState, initialStates, refreshUnlocks, applyResults, applyBlock, buildPlan, nextBlocks,
  buildControlPlan, replaceBlock, seedStates, isReady, toApi, fromApi, modalitiesFor,
} from './engine.js';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const TODAY = '2026-12-11';
const RANGE = { lo: 43, hi: 64 };
const ready = (id, o = {}) => ({ ...newState(id, true), stage: 3, mastery: 0.8, attempts: 30, box: 3, due: addDays(TODAY, -1), ...o });

test('каталог: 125 навыков, корни — три, нет циклов, всё достижимо', () => {
  assert.equal(SKILLS.length, 125);
  assert.deepEqual(Object.keys(initialStates()).sort(), ['A:interval:P8:up', 'B:degree:1:major', 'F:hold']);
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

test('повышение стадии: ≥85% в окне из 8 И минимум 2 разные сессии (отрезка тренировки)', () => {
  const def = SKILL_BY_ID['B:degree:1:major'];
  let r = applyResults(newState(def.id, true), def, [1, 1, 1, 1, 1, 1], { sessionId: 's1', today: TODAY });
  r = applyResults(r.state, def, [1, 1], { sessionId: 's1', today: TODAY });
  assert.equal(r.state.stage, 1, 'одной сессии мало');
  r = applyResults(r.state, def, [1], { sessionId: 's2', today: TODAY });
  assert.equal(r.state.stage, 2);
  assert.equal(r.events[0].type, 'promoted');
  assert.deepEqual(r.state.recent, []);
  assert.equal(r.state.changed, TODAY);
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

test('новичок: план из 3 навыков, каждый не больше двух раз; разминка — моторика (F)', () => {
  const p = buildPlan({ states: initialStates(), today: TODAY, range: RANGE });
  const cnt = {}; p.blocks.forEach((b) => { cnt[b.skillId] = (cnt[b.skillId] || 0) + 1; });
  Object.values(cnt).forEach((c) => assert.ok(c <= 2));
  assert.equal(p.blocks[0].skillId, 'F:hold');
  assert.deepEqual(p.blocks.map((b) => b.role).slice(0, 1), ['warmup']);
});

test('опытный: 6 блоков в порядке слотов, навыки не повторяются, ~15 минут', () => {
  const p = plan();
  assert.deepEqual(p.blocks.map((b) => b.role), ['warmup', 'main', 'main', 'main', 'weak', 'final']);
  assert.equal(new Set(p.blocks.map((b) => b.skillId)).size, 6);
  assert.ok(p.minutes >= 12 && p.minutes <= 20, 'минут: ' + p.minutes);
  const firstMain = p.blocks.find((b) => b.role === 'main');
  assert.ok(richStates()[firstMain.skillId].attempts > 0, 'первый основной блок — уже начатый навык');
  console.log('      план:', p.blocks.map((b) => `${b.role}:${b.skillId}/${b.modality}@${b.stage}`).join(' | '));
});

test('способы ответа в плане чередуются, где навык позволяет', () => {
  const p = plan();
  const flips = p.blocks.filter((b, i) => i && b.modality !== p.blocks[i - 1].modality).length;
  assert.ok(flips >= 2, 'слух и пение должны чередоваться: ' + p.blocks.map((b) => b.modality[0]).join(''));
});

test('без микрофона: только слух, моторика и фразы исключены', () => {
  const p = plan({ mic: false });
  assert.ok(p.blocks.length > 0);
  p.blocks.forEach((b) => { assert.equal(b.modality, 'hear'); assert.ok(!['D', 'E', 'F'].includes(b.track)); });
});

test('длительность: 10 минут — 4 блока, 20 минут — 7 блоков; повторов навыка в одном плане нет', () => {
  const p10 = plan({ length: 10 }), p20 = plan({ length: 20 });
  assert.equal(p10.blocks.length, 4); assert.equal(p20.blocks.length, 7);
  assert.ok(p10.minutes <= 12 && p20.minutes >= 15 && p20.minutes > p10.minutes + 5, `${p10.minutes} / ${p20.minutes}`);
  assert.equal(new Set(p20.blocks.map((b) => b.skillId)).size, 7);
});

test('план детерминирован по дню; минимум = разминка + слабое место', () => {
  assert.deepEqual(plan(), plan());
  assert.deepEqual(plan({ mode: 'minimum' }).blocks.map((x) => x.role), ['warmup', 'weak']);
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

console.log(`\n${n} тестов прошло`);
