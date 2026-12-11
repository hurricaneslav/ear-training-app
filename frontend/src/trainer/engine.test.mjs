// Запуск:  node src/trainer/engine.test.mjs   (из папки frontend)
import assert from 'node:assert/strict';
import { SKILLS, SKILL_BY_ID } from './skills.js';
import {
  CFG, addDays, diffDays, newState, initialStates, refreshUnlocks, applyResults, applyBlock,
  buildPlan, replaceBlock, seedStates, isReady, toApi, fromApi,
} from './engine.js';
import { makeIntervalTrials, buildOptions, OPTION_COUNT } from './intervalTrials.js';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const TODAY = '2026-12-11';

test('каталог: 36 интервальных + 18 вокальных навыков, id уникальны, зависимости существуют', () => {
  assert.equal(SKILLS.filter((s) => s.kind === 'interval').length, 36);
  assert.equal(SKILLS.filter((s) => s.kind === 'vocal').length, 18);
  assert.equal(new Set(SKILLS.map((s) => s.id)).size, SKILLS.length);
  SKILLS.forEach((s) => { if (s.requires) assert.ok(SKILL_BY_ID[s.requires], s.requires); });
  assert.deepEqual(SKILLS.filter((s) => s.track === 'C').map((s) => s.levelId).sort(), [14, 15, 16, 17]);
});

test('старт: открыты только корни цепочек', () => {
  const ids = Object.keys(initialStates()).sort();
  assert.deepEqual(ids, ['A:interval:P8:up', 'V:level:0']);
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

test('повышение стадии: нужно ≥85% в окне из 8 И минимум 2 разные сессии', () => {
  const def = SKILL_BY_ID['A:interval:P8:up'];
  let s = newState(def.id, true);
  let r = applyResults(s, def, [1, 1, 1, 1, 1, 1], { sessionId: 's1', today: TODAY });
  r = applyResults(r.state, def, [1, 1], { sessionId: 's1', today: TODAY });
  assert.equal(r.state.stage, 1, 'одной сессии мало');
  assert.equal(r.state.stageSessions, 1);
  r = applyResults(r.state, def, [1], { sessionId: 's2', today: addDays(TODAY, 1) });
  assert.equal(r.state.stage, 2);
  assert.equal(r.events[0].type, 'promoted');
  assert.deepEqual(r.state.recent, []);
  assert.equal(r.state.stageSessions, 0);
  assert.equal(r.state.changed, addDays(TODAY, 1));
});

test('окно 8 из 8 при 6/8 успехов (75%) — не повышает', () => {
  const def = SKILL_BY_ID['A:interval:P8:up'];
  let s = newState(def.id, true); s.stageSessions = 5; s.lastSession = 'x';
  const r = applyResults(s, def, [1, 1, 0, 1, 1, 0, 1, 1], { sessionId: 'y', today: TODAY });
  assert.equal(r.state.stage, 1);
});

test('понижение: <55% в окне из 6 → стадия −1, завтра, сегодня не повторять', () => {
  const def = SKILL_BY_ID['A:interval:P8:up'];
  let s = { ...newState(def.id, true), stage: 3 };
  const r = applyResults(s, def, [1, 0, 0, 1, 0, 0], { sessionId: 's', today: TODAY });
  assert.equal(r.state.stage, 2);
  assert.equal(r.events[0].type, 'demoted');
  assert.equal(r.state.due, addDays(TODAY, 1));
  assert.equal(r.state.changed, TODAY);
});

test('стадия 1 ниже не падает; потолок стадии у вокала = 3', () => {
  const def = SKILL_BY_ID['A:interval:P8:up'];
  const r = applyResults(newState(def.id, true), def, [0, 0, 0, 0, 0, 0], { sessionId: 's', today: TODAY });
  assert.equal(r.state.stage, 1);
  const v = SKILL_BY_ID['V:level:1'];
  assert.equal(v.maxStage, 3);
  let s = { ...newState(v.id, true), stage: 3, stageSessions: 9, lastSession: 'q' };
  s = applyResults(s, v, Array(8).fill(1), { sessionId: 'z', today: TODAY }).state;
  assert.equal(s.stage, 3);
});

test('открытие материала: освоенный P8:up открывает P5:up и P8:down; цепочка вокала', () => {
  let st = initialStates();
  st['A:interval:P8:up'] = { ...st['A:interval:P8:up'], stage: 3, mastery: 0.8 };
  let { states, opened } = refreshUnlocks(st);
  assert.deepEqual(opened.sort(), ['A:interval:P5:up', 'A:interval:P8:down']);
  assert.ok(isReady(states['A:interval:P8:up'], SKILL_BY_ID['A:interval:P8:up']));
  st = { ...states, 'V:level:0': { ...states['V:level:0'], stage: 2, mastery: 0.75 } };
  ({ states, opened } = refreshUnlocks(st));
  assert.deepEqual(opened, ['V:level:1']);
  // mastery ниже порога — не открывает
  st = { ...initialStates() }; st['A:interval:P8:up'].stage = 3; st['A:interval:P8:up'].mastery = 0.6;
  assert.equal(refreshUnlocks(st).opened.length, 0);
});

test('applyBlock: результаты → состояние, открытие и события', () => {
  let st = initialStates();
  st['A:interval:P8:up'] = { ...st['A:interval:P8:up'], stage: 3, mastery: 0.69, attempts: 20, recent: [1, 1, 1, 1], stageSessions: 3, lastSession: 'prev', box: 3 };
  const r = applyBlock(st, [{ skillId: 'A:interval:P8:up', results: [1, 1, 1], confusions: { P5: 1 } }], { sessionId: 'now', today: TODAY });
  assert.ok(r.states['A:interval:P8:up'].mastery >= 0.7);
  assert.equal(r.states['A:interval:P8:up'].confusions.P5, 1);
  assert.ok(r.events.some((e) => e.type === 'unlocked' && e.id === 'A:interval:P5:up'));
  assert.ok(r.touched.includes('A:interval:P5:up'));
});

test('toApi/fromApi — обратимы', () => {
  const s = { ...newState('A:interval:P8:up', true), mastery: 0.5432, recent: [1, 0.9], due: TODAY, confusions: { P5: 2 } };
  assert.deepEqual(fromApi(toApi(s)), { ...s, mastery: 0.5432 });
});

// ---------- план ----------
function richStates() {
  const st = initialStates();
  const set = (id, o) => { st[id] = { ...newState(id, true), ...o }; };
  set('A:interval:P8:up', { stage: 4, mastery: 0.92, attempts: 40, box: 4, due: addDays(TODAY, -2) });
  set('A:interval:P5:up', { stage: 3, mastery: 0.85, attempts: 30, box: 3, due: addDays(TODAY, -1) });
  set('A:interval:M3:up', { stage: 2, mastery: 0.55, attempts: 12, box: 1, due: TODAY });
  set('A:interval:P8:down', { stage: 1, mastery: 0.4, attempts: 6, box: 1, due: TODAY });
  set('A:interval:m3:up', { stage: 1 });
  set('V:level:0', { stage: 2, mastery: 0.8, attempts: 8, box: 2, due: TODAY });
  set('V:level:1', { stage: 1, mastery: 0.5, attempts: 4, box: 1, due: TODAY });
  set('V:level:2', { stage: 1 });
  return st;
}

test('новичок (открыто 2 навыка): план короче, каждый навык не больше двух раз, треки чередуются', () => {
  const p = buildPlan({ states: initialStates(), today: TODAY });
  assert.equal(p.blocks.length, 4);
  assert.deepEqual(p.blocks.map((b) => b.role), ['warmup', 'main', 'weak', 'final']);
  const cnt = {}; p.blocks.forEach((b) => { cnt[b.skillId] = (cnt[b.skillId] || 0) + 1; });
  Object.values(cnt).forEach((c) => assert.ok(c <= 2));
  p.blocks.forEach((b, i) => { if (i) assert.notEqual(b.track, p.blocks[i - 1].track, 'подряд один трек: ' + p.blocks.map((x) => x.track).join('')); });
});

test('опытный: полный план из 6 блоков, ~15 минут', () => {
  const p = buildPlan({ states: richStates(), today: TODAY });
  assert.equal(p.blocks.length, 6);
  assert.ok(p.minutes >= 12 && p.minutes <= 18, 'минут: ' + p.minutes);
});

test('план для опытного: навыки не повторяются, роли и порядок как в концепции', () => {
  const p = buildPlan({ states: richStates(), today: TODAY });
  assert.deepEqual(p.blocks.map((b) => b.role), ['warmup', 'main', 'main', 'main', 'weak', 'final']);
  assert.equal(new Set(p.blocks.map((b) => b.skillId)).size, p.blocks.length, 'повторы навыков');
  p.blocks.forEach((b) => assert.ok(richStates()[b.skillId].unlocked, 'закрытый навык в плане'));
  const tr = p.blocks.map((b) => b.track);
  const adj = tr.filter((t, i) => i > 0 && t === tr[i - 1]).length;
  assert.ok(adj <= 2, 'слишком много подряд из одного трека: ' + tr.join(''));
  const firstMain = p.blocks.find((b) => b.role === 'main');
  assert.ok(richStates()[firstMain.skillId].attempts > 0, 'первый основной блок — уже начатый навык, а не новый');
  console.log('      план:', p.blocks.map((b) => `${b.role}:${b.skillId}@${b.stage}`).join(' | '));
});

test('план детерминирован по дню; минимум = разминка + слабое место', () => {
  const a = buildPlan({ states: richStates(), today: TODAY });
  const b = buildPlan({ states: richStates(), today: TODAY });
  assert.deepEqual(a, b);
  const m = buildPlan({ states: richStates(), today: TODAY, mode: 'minimum' });
  assert.deepEqual(m.blocks.map((x) => x.role), ['warmup', 'weak']);
  assert.ok(m.minutes <= 6);
});

test('освоенное не в срок не берём; навык со сменой стадии сегодня сегодня не повторяем', () => {
  const st = richStates();
  st['A:interval:P8:up'].due = addDays(TODAY, 10); // освоен? stage 4 ≥ 3 и 0.92 → да, ждёт срока
  st['A:interval:M3:up'].changed = TODAY;
  const ids = buildPlan({ states: st, today: TODAY }).blocks.map((b) => b.skillId);
  assert.ok(!ids.includes('A:interval:P8:up'));
  assert.ok(!ids.includes('A:interval:M3:up'));
});

test('замена блока: новый навык не из плана, соседей по треку избегаем', () => {
  const st = richStates();
  const p = buildPlan({ states: st, today: TODAY });
  const q = replaceBlock({ states: st, today: TODAY, plan: p, index: 2 });
  assert.notEqual(q.blocks[2].skillId, p.blocks[2].skillId);
  assert.equal(new Set(q.blocks.map((b) => b.skillId)).size, q.blocks.length);
});

test('первичное заполнение из старого прогресса', () => {
  const s = seedStates({ P8: { bar: 10, mastered: true }, P5: { bar: 4, mastered: false }, M3: { bar: 0, mastered: false } },
    { 0: { best_stars: 3, attempts: 5 }, 1: { best_stars: 1, attempts: 2 } }, TODAY);
  assert.equal(s['A:interval:P8:up'].stage, 2);
  assert.ok(s['A:interval:P5:up'].unlocked);
  assert.ok(!s['A:interval:M3:up'] || !s['A:interval:M3:up'].attempts);
  assert.ok(s['V:level:1'] && s['V:level:1'].unlocked, '3 звезды на уровне 0 открывают уровень 1');
  assert.equal(s['V:level:1'].stage, 1);
  assert.ok(!s['V:level:2'] || !s['V:level:2'].unlocked, 'уровень 1 на одну звезду ещё не открывает уровень 2');
});

// ---------- интервальные попытки ----------
test('попытки: ответ среди вариантов, число вариантов по стадии, корень фиксирован на стадиях 1–3', () => {
  const st = richStates();
  let seed = 1; const rng = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let stage = 1; stage <= 5; stage++) {
    const tr = makeIntervalTrials({ targetSkillId: 'A:interval:M3:up', states: st, stage, rng });
    assert.equal(tr.length, 6);
    tr.forEach((t) => {
      assert.ok(t.options.includes(t.intervalId));
      assert.equal(t.options.length, OPTION_COUNT[stage - 1]);
      assert.equal(new Set(t.options).size, t.options.length);
    });
    if (stage <= 3) assert.equal(new Set(tr.map((t) => t.rootMidi)).size, 1);
    assert.equal(tr[0].intervalId, 'M3');
  }
});

test('попытки: контрастные закрытые интервалы не идут в прогресс', () => {
  const st = initialStates(); // открыт только P8:up
  const tr = makeIntervalTrials({ targetSkillId: 'A:interval:P8:up', states: st, stage: 1, rng: () => 0.9 });
  tr.forEach((t) => assert.equal(t.recorded, t.intervalId === 'P8'));
  assert.ok(buildOptions('P8', ['P8', 'P5', 'M3'], 1).length === 2);
});

console.log(`\n${n} тестов прошло`);
