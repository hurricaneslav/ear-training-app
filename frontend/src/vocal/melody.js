// Модель своих мелодий. Ноты хранятся в долях (beats): { id, midi, start, dur }.
// Мелодия одноголосная (для пения): ноты не перекрываются.
export const MAX_NOTES = 1000;
const EPS = 1e-6;

export const newId = () => Math.random().toString(36).slice(2, 10);

export function sortNotes(notes) {
  return [...notes].sort((a, b) => a.start - b.start || a.midi - b.midi);
}

// Приводит мелодию к одноголосной. keepId — нота, которую только что двигали/растягивали:
// она «побеждает», а перекрытые ею соседи обрезаются или удаляются.
export function normalizeMono(notes, keepId = null) {
  let list = notes.filter((n) => n.dur > EPS).map((n) => ({ ...n }));
  const keep = keepId != null ? list.find((n) => n.id === keepId) : null;
  if (keep) {
    const ks = keep.start, ke = keep.start + keep.dur;
    const out = [];
    for (const n of list) {
      if (n === keep) { out.push(n); continue; }
      const ns = n.start, ne = n.start + n.dur;
      if (ne <= ks + EPS || ns >= ke - EPS) { out.push(n); continue; } // не пересекается
      if (ns < ks - EPS) { out.push({ ...n, dur: ks - ns }); continue; } // обрезаем хвост
      if (ne <= ke + EPS) continue;                                       // целиком внутри — убираем
      out.push({ ...n, start: ke, dur: ne - ke });                        // обрезаем начало
    }
    list = out;
  }
  list = sortNotes(list);
  const res = [];
  for (let i = 0; i < list.length; i++) {
    const n = { ...list[i] };
    const next = list[i + 1];
    if (next && n.start + n.dur > next.start + EPS) n.dur = next.start - n.start;
    if (n.dur > EPS) res.push(n);
  }
  return res;
}

export const snapTo = (v, grid) => (grid > 0 ? Math.round(v / grid) * grid : v);
export const melodyEnd = (notes) => notes.reduce((m, n) => Math.max(m, n.start + n.dur), 0);

// Своя мелодия → «уровень» для тренажёра: высоты относительно первой ноты (она же «тоника»),
// тайминги как есть. Так работают все режимы: транспонирование, темп, непрерывный режим, участок.
export function melodyToLevel(m) {
  const notes = sortNotes(m.notes);
  const root = notes.length ? notes[0].midi : 60;
  return {
    id: 1000 + m.id,
    custom: true,
    group: 'mine',
    melodyId: m.id,
    name: m.name,
    desc: 'Своя мелодия',
    tol: m.tol || 40,
    difficulty: Math.max(0, Math.round((50 - (m.tol || 40)) / 3)), // строже допуск — выше множитель очков
    bpm: m.bpm,
    root,
    events: notes.map((n) => ({ semi: n.midi - root, start: n.start, beats: n.dur })),
  };
}

// Звуки для предпрослушивания в редакторе: время в секундах
export function notesToSeconds(notes, bpm) {
  const beat = 60 / bpm;
  return sortNotes(notes).map((n) => ({ midi: n.midi, start: n.start * beat, dur: n.dur * beat }));
}

// Общая «чистка» нот в долях: квантизация к сетке, одноголосность, длина кратна 4 долям.
// trimLead — срезать тишину в начале (для записей голоса; для MIDI не нужно).
export function finalizeBeats(list, grid, { trimLead = false, sourceCount = list.length } = {}) {
  const minDur = grid > 0 ? grid : 0.05;
  let out = list.map((n) => {
    let s = n.start, e = n.start + n.dur;
    if (grid > 0) { s = Math.round(s / grid) * grid; e = Math.round(e / grid) * grid; }
    if (e - s < minDur) e = s + minDur;
    return { id: newId(), midi: n.midi, start: s, dur: e - s };
  });
  if (!out.length) return { notes: [], beats: 16, sourceCount };
  if (trimLead) {
    const lead = Math.floor(Math.min(...out.map((n) => n.start)));
    out = out.map((n) => ({ ...n, start: n.start - lead }));
  }
  out = normalizeMono(out);
  return { notes: out, beats: Math.max(4, Math.ceil(melodyEnd(out) / 4) * 4), sourceCount };
}
