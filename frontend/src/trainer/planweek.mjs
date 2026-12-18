// Отчёт: какая доля времени плана уходит на каждый трек.  Запуск:  node src/trainer/planweek.mjs [путь-к-engine.js] [дней-разгона]
// Симулирует человека, который занимается каждый день 15-минутной тренировкой: плановые блоки «проходятся» с
// вероятностью успеха, падающей с ростом стадии; результаты идут в настоящий движок (стадии, открытие навыков, Лейтнер).
// Время блока — его оценка est из плана (слух 2 мин, пение 3, моторика 2, музыкальный блок 2.5), реальных секунд тут нет.
const path = process.argv[2] || './engine.js';
const warm = Number(process.argv[3] || 30);
const E = await import(path.startsWith('.') ? path : 'file://' + path);
const { buildPlan, applyBlock, initialStates, addDays } = E;
const addLedger = E.addToLedger, decay = E.decayLedger, emptyLedger = E.emptyLedger;
const RANGE = { lo: 43, hi: 64 };
const START = '2026-12-01';
const mulberry = (a) => () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const rnd = mulberry(42);
const trial = (stage, hear) => {
  const p = Math.max(0.5, (hear ? 0.93 : 0.9) - 0.05 * (stage - 1));
  return hear ? (rnd() < p ? 1 : 0) : Math.max(0, Math.min(1, p + (rnd() - 0.5) * 0.3));
};

let states = initialStates();
let ledger = emptyLedger ? emptyLedger() : null;
const log = [];
const days = warm + 7;
for (let d = 0; d < days; d++) {
  const today = addDays(START, d);
  if (decay) ledger = d ? decay(ledger, 1) : ledger;
  const p = buildPlan({ states, today, range: RANGE, mic: true, length: 15, ...(decay ? { ledger } : {}) });
  const sid = 's' + d;
  p.blocks.forEach((b) => {
    if (b.track === 'M') return;
    const n = b.modality === 'hear' ? 6 : 5;
    const results = Array.from({ length: n }, () => trial(b.stage, b.modality === 'hear'));
    const r = applyBlock(states, [{ skillId: b.skillId, results }], { sessionId: sid, today });
    states = r.states;
    if (addLedger) ledger = addLedger(ledger, b.track, b.est);
  });
  log.push({ d, blocks: p.blocks });
}

const report = (from, to, title) => {
  const tot = {}; let sum = 0;
  log.filter((x) => x.d >= from && x.d < to).forEach((x) => x.blocks.forEach((b) => { tot[b.track] = (tot[b.track] || 0) + b.est; if (b.track !== 'M') sum += b.est; }));
  const all = Object.values(tot).reduce((a, b) => a + b, 0);
  const Q = { B: 30, D: 25, A: 20, F: 10, C: 10, E: 5 };
  console.log(`\n${title}  (дни ${from + 1}–${to}, всего ${all.toFixed(1)} мин, из них музыка ${(tot.M || 0).toFixed(1)})`);
  console.log('трек        минут   доля   квота   разница');
  for (const t of ['B', 'D', 'A', 'F', 'C', 'E']) {
    const m = tot[t] || 0, sh = (m / sum) * 100;
    console.log(`${t}  ${(m).toFixed(1).padStart(8)}  ${sh.toFixed(1).padStart(5)}%  ${String(Q[t]).padStart(4)}%  ${(sh - Q[t] >= 0 ? '+' : '') + (sh - Q[t]).toFixed(1)}`);
  }
};
report(0, 7, 'Первая неделя с нуля');
report(warm, warm + 7, `Неделя после ${warm} дней занятий`);
const open = {};
Object.values(states).forEach((s) => { if (s.unlocked) { const t = s.id[0]; open[t] = (open[t] || 0) + 1; } });
console.log('\nоткрыто навыков к концу:', JSON.stringify(open));
