// Модель диапазона голоса. Упражнения для пения подбирают тональность так, чтобы ВСЕ поющиеся ноты
// лежали в комфортном диапазоне человека. Нет подходящей тональности — упражнение пока недоступно
// (это и есть «расширение диапазона» из концепции: сложность растёт вместе с голосом).
export const DEFAULT_RANGE = { lo: 43, hi: 64 }; // G2–E4: осторожный старт; уточняется входным тестом и настройкой
const KEY = 'voice_range';

export const clampRange = (r) => {
  const lo = Math.max(28, Math.min(70, Math.round(r.lo)));
  const hi = Math.max(lo + 7, Math.min(88, Math.round(r.hi)));
  return { lo, hi };
};
export function loadRange() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    if (raw && Number.isFinite(raw.lo) && Number.isFinite(raw.hi)) return clampRange(raw);
  } catch (e) { /* нет сохранённого */ }
  return { ...DEFAULT_RANGE };
}
export function saveRange(r) {
  const v = clampRange(r);
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) { /* хранилище недоступно */ }
  return v;
}

// span: { min, max } — самая низкая и самая высокая ПОЮЩАЯСЯ нота относительно тоники (в полутонах)
export function fitTonics(span, range) {
  const out = [];
  for (let t = range.lo - span.min; t <= range.hi - span.max; t++) out.push(t);
  return out;
}
export const fits = (span, range) => fitTonics(span, range).length > 0;

// Случайная подходящая тоника; чуть предпочитает середину диапазона (там петь комфортнее всего)
export function pickTonic(span, range, rng = Math.random, { avoid = [] } = {}) {
  let c = fitTonics(span, range);
  if (!c.length) return null;
  const free = c.filter((t) => !avoid.includes(t));
  if (free.length) c = free;
  const mid = (range.lo + range.hi) / 2 - (span.min + span.max) / 2;
  const w = c.map((t) => 1 / (1 + Math.abs(t - mid) / 4));
  let r = rng() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < c.length; i++) { r -= w[i]; if (r <= 0) return c[i]; }
  return c[c.length - 1];
}

// Допустимая ширина фразы в полутонах: не больше, чем комфортно поётся
export const maxSpan = (range) => range.hi - range.lo;
