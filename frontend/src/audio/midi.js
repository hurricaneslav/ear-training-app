import { finalizeBeats } from '../vocal/melody.js';

// ---------- разбор стандартного MIDI-файла (.mid) ----------
// Файл читается в браузере и нигде не сохраняется: из него берутся только ноты.
const u32 = (d, o) => ((d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]) >>> 0;
const u16 = (d, o) => (d[o] << 8) | d[o + 1];

export function parseMidi(arrayBuffer) {
  const d = new Uint8Array(arrayBuffer);
  if (d.length < 14 || String.fromCharCode(d[0], d[1], d[2], d[3]) !== 'MThd') throw new Error('это не MIDI-файл');
  const ntrks = u16(d, 10);
  const division = u16(d, 12);
  if (division & 0x8000) throw new Error('MIDI с SMPTE-таймкодом не поддерживается');
  const ppq = division;
  let pos = 8 + u32(d, 4);
  let tempoUs = null;
  const tracks = [];

  for (let t = 0; t < ntrks && pos + 8 <= d.length; t++) {
    if (String.fromCharCode(d[pos], d[pos + 1], d[pos + 2], d[pos + 3]) !== 'MTrk') break;
    const len = u32(d, pos + 4);
    let p = pos + 8;
    const end = Math.min(d.length, p + len);
    let tick = 0, running = 0, name = '';
    const open = new Map(); // (канал, нота) → стек начал
    const notes = [];
    const readVar = () => { let v = 0, b; do { b = d[p++]; v = (v << 7) | (b & 0x7f); } while (b & 0x80 && p < end); return v; };

    while (p < end) {
      tick += readVar();
      let st = d[p];
      if (st < 0x80) st = running; else p++;
      if (st === 0xff) { // мета-событие
        const type = d[p++]; const mlen = readVar();
        if (type === 0x51 && mlen === 3 && tempoUs == null) tempoUs = (d[p] << 16) | (d[p + 1] << 8) | d[p + 2];
        if (type === 0x03) name = String.fromCharCode(...d.slice(p, p + mlen));
        p += mlen;
      } else if (st === 0xf0 || st === 0xf7) { p += readVar(); } // sysex
      else {
        running = st;
        const kind = st & 0xf0, ch = st & 0x0f;
        const a = d[p++];
        const b = kind === 0xc0 || kind === 0xd0 ? 0 : d[p++];
        if (kind === 0x90 && b > 0) {
          const key = ch * 128 + a;
          if (!open.has(key)) open.set(key, []);
          open.get(key).push(tick);
        } else if (kind === 0x80 || (kind === 0x90 && b === 0)) {
          const stack = open.get(ch * 128 + a);
          if (stack && stack.length) notes.push({ midi: a, ch, start: stack.shift(), end: tick });
        }
      }
    }
    for (const [key, stack] of open) for (const s0 of stack) notes.push({ midi: key % 128, ch: Math.floor(key / 128), start: s0, end: Math.max(tick, s0 + 1) });
    pos = end;
    const melodic = notes.filter((n) => n.ch !== 9 && n.end > n.start); // канал 10 — ударные
    if (melodic.length) tracks.push({ name: name || `Трек ${tracks.length + 1}`, notes: melodic });
  }
  return { ppq, bpm: tempoUs ? Math.round(60000000 / tempoUs) : 120, tracks };
}

// Дорожка → одноголосная мелодия в долях: при аккордах берётся верхний голос,
// а нота, не успевшая закончиться до следующей, обрывается.
export function trackToMelody(track, ppq, grid = 0.25) {
  const raw = track.notes.map((n) => ({ midi: n.midi, start: n.start / ppq, dur: (n.end - n.start) / ppq }));
  raw.sort((a, b) => a.start - b.start || b.midi - a.midi);
  const top = [];
  for (const n of raw) {
    const prev = top[top.length - 1];
    if (prev && Math.abs(prev.start - n.start) < 1e-6) continue; // тот же момент — остаётся самая высокая
    top.push({ ...n });
  }
  return finalizeBeats(top, grid, { sourceCount: raw.length });
}

// ---------- запись с MIDI-клавиатуры (Web MIDI API) ----------
export const midiSupported = () => typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function';

export async function listMidiInputs() {
  const access = await navigator.requestMIDIAccess();
  const inputs = [];
  access.inputs.forEach((inp) => inputs.push({ id: inp.id, name: inp.name || 'MIDI-вход', input: inp }));
  return { access, inputs };
}

// Ловит нажатия и отпускания; время — от t0 (performance.now()) в секундах.
export class MidiRecorder {
  constructor(input, { onNote } = {}) {
    this.input = input;
    this.onNote = onNote;
    this.t0 = null;
    this.open = new Map();
    this.notes = [];
    this.handler = (ev) => this.handle(ev);
    input.onmidimessage = this.handler;
  }

  begin(t0PerfMs) { this.t0 = t0PerfMs; this.open.clear(); this.notes = []; }

  handle(ev) {
    const [status, a, b] = ev.data;
    const kind = status & 0xf0, ch = status & 0x0f;
    if (ch === 9) return; // ударные
    const t = (ev.timeStamp - (this.t0 ?? Infinity)) / 1000;
    if (kind === 0x90 && b > 0) {
      if (this.onNote) this.onNote(a);
      if (this.t0 != null && t >= 0) this.open.set(a, t);
    } else if (kind === 0x80 || (kind === 0x90 && b === 0)) {
      const s0 = this.open.get(a);
      if (s0 != null) { this.notes.push({ midi: a, start: s0, dur: Math.max(0.03, t - s0) }); this.open.delete(a); }
    }
  }

  // закрывает «зависшие» ноты и отдаёт записанное в секундах
  finish(endSec) {
    for (const [midi, s0] of this.open) this.notes.push({ midi, start: s0, dur: Math.max(0.03, endSec - s0) });
    this.open.clear();
    return this.notes;
  }

  close() { this.input.onmidimessage = null; }
}

// секунды → доли при темпе bpm, потом общая чистка
export function recordedToMelody(notesSec, bpm, grid = 0.25) {
  const beat = 60 / bpm;
  const list = notesSec.map((n) => ({ midi: n.midi, start: n.start / beat, dur: n.dur / beat }))
    .sort((a, b) => a.start - b.start || b.midi - a.midi);
  const top = [];
  for (const n of list) {
    const prev = top[top.length - 1];
    if (prev && Math.abs(prev.start - n.start) < 0.06) { // «аккорд» из почти одновременных нот — остаётся верхний голос
      if (n.midi > prev.midi) top[top.length - 1] = n;
      continue;
    }
    top.push(n);
  }
  return finalizeBeats(top, grid, { sourceCount: list.length });
}
