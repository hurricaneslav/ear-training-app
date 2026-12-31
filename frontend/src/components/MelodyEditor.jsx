import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ensureAudioRunning, stopAllSounds, unlockAudioContext, setMasterVolume, getMasterOut } from '../audio/synth.js';
import { INSTRUMENTS } from '../audio/instruments.js';
import { midiToFreq } from '../audio/intervals.js';
import { midiName, isBlackKey } from '../audio/pitch.js';
import { decodeToMono16k, transcribeSamples, notesToBeats, TARGET_SR } from '../audio/transcribe.js';
import { parseMidi, trackToMelody, midiSupported, listMidiInputs, MidiRecorder, recordedToMelody } from '../audio/midi.js';
import { MAX_NOTES, newId, normalizeMono, snapTo, sortNotes, melodyEnd } from '../vocal/melody.js';
import { volToGain } from '../vocal/settings.js';

const ROW_H = 16;
const KEYS_W = 56;
const RULER_H = 26;   // линейка с долями над сеткой
const MINI_H = 46;    // обзорная лента всей мелодии
const GREEN = '61,220,132';
const GRIDS = [[1, '1 доля'], [0.5, '1/2'], [0.25, '1/4'], [0.125, '1/8'], [0, 'Свободно']];
const clampMidi = (m) => Math.max(0, Math.min(127, m));
const round4 = (x) => Math.round(x * 10000) / 10000;

export default function MelodyEditor({ melody, cfg, onSave, onDelete, onBack }) {
  const [name, setName] = useState(melody?.name || 'Новая мелодия');
  const [bpm, setBpm] = useState(melody?.bpm || 100);
  const [beats, setBeats] = useState(melody?.beats || 16);
  const [tol, setTol] = useState(melody?.tol || 40);
  const [notes, setNotesState] = useState(() => (melody?.notes || []).map((n) => ({ ...n, id: n.id || newId() })));
  const [sel, setSel] = useState(null);
  const [grid, setGrid] = useState(0.25);
  const [zoom, setZoom] = useState(56);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [cw, setCw] = useState(800);
  const [, setHistTick] = useState(0);
  const [mark, setMarkState] = useState({ start: 0, sect: null }); // откуда играть / выделенный участок (в долях)
  const [loop, setLoop] = useState(false);
  const [impOpen, setImpOpen] = useState(!(melody && melody.notes && melody.notes.length));

  // импорт из аудио
  // Исходный файл нигде не хранится: samples живут только до конца распознавания, дальше остаются лишь ноты (raw).
  const [imp, setImp] = useState({ name: '', samples: null, raw: null, duration: 0, busy: false, progress: 0, msg: '' });
  const [midiImp, setMidiImp] = useState(null); // { name, parsed, sel } — разобранный .mid, пока не импортировали
  const [midiGrid, setMidiGrid] = useState(0.25);
  const [rec, setRec] = useState({ state: 'idle', msg: '' }); // idle | count | rec
  const [recGrid, setRecGrid] = useState(0.25);
  const [midiIn, setMidiIn] = useState({ inputs: [], sel: '', asked: false });
  const [impBpm, setImpBpm] = useState(100);
  const [impGrid, setImpGrid] = useState(0); // без квантизации: ноты стоят ровно там, где спеты

  const notesRef = useRef(notes);
  const histRef = useRef({ past: [], future: [] });
  const dragRef = useRef(null);
  const playRef = useRef(null);
  const rafRef = useRef(0);
  const playheadRef = useRef(null);
  const gridCv = useRef(null);
  const keysCv = useRef(null);
  const scrollRef = useRef(null);
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  const recRef = useRef(null);
  const recLoopRef = useRef(0);
  const markRef = useRef({ start: 0, sect: null });
  const loopRef = useRef(false);
  loopRef.current = loop;
  const rulerCv = useRef(null);
  const miniCv = useRef(null);
  const rulerDragRef = useRef(null);
  const miniDragRef = useRef(false);
  const setMark = (m) => { markRef.current = m; setMarkState(m); };

  const setNotes = (n) => { notesRef.current = n; setNotesState(n); };
  const pushHist = () => {
    const h = histRef.current;
    h.past.push(notesRef.current);
    if (h.past.length > 60) h.past.shift();
    h.future = [];
    setHistTick((t) => t + 1);
  };
  const pushSnapshot = (snap) => { // положить в историю состояние «до правки» (когда правка реально случилась)
    const h = histRef.current;
    h.past.push(snap);
    if (h.past.length > 60) h.past.shift();
    h.future = [];
    setHistTick((t) => t + 1);
  };
  const undo = () => {
    const h = histRef.current;
    if (!h.past.length) return;
    h.future.push(notesRef.current);
    setNotes(h.past.pop());
    setSel(null);
    setHistTick((t) => t + 1);
  };
  const redo = () => {
    const h = histRef.current;
    if (!h.future.length) return;
    h.past.push(notesRef.current);
    setNotes(h.future.pop());
    setSel(null);
    setHistTick((t) => t + 1);
  };

  // видимый диапазон высот: C2..C6, шире — если мелодия выходит за него
  const range = useMemo(() => {
    const ms = notes.map((n) => n.midi);
    return { lo: Math.min(36, ...ms) - 1, hi: Math.max(84, ...ms) + 1 };
  }, [notes]);
  const rows = range.hi - range.lo + 1;
  // браузер не рисует холст шире ~32 000 физических пикселей — длинную мелодию не даём растянуть сильнее
  const maxZoom = Math.max(20, Math.floor(30000 / ((window.devicePixelRatio || 1) * Math.max(beats, 1))));
  const zoomEff = Math.min(zoom, maxZoom);
  const gridW = Math.max(cw - KEYS_W, Math.ceil(beats * zoomEff));
  const gridH = rows * ROW_H;

  const view = { notes, sel, beats, zoom: zoomEff, range, rows, gridW, gridH, grid, mark };
  const viewRef = useRef(view);
  viewRef.current = view;

  // ---------- рисование ----------
  const draw = useCallback((playhead) => {
    const v = viewRef.current;
    const dpr = window.devicePixelRatio || 1;
    const setup = (cv, w, h) => {
      if (!cv) return null;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
        cv.style.width = `${w}px`; cv.style.height = `${h}px`;
      }
      const g = cv.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      return g;
    };
    const yOf = (m) => (v.range.hi - m) * ROW_H;

    const g = setup(gridCv.current, v.gridW, v.gridH);
    if (g) {
      for (let m = v.range.lo; m <= v.range.hi; m++) {
        g.fillStyle = isBlackKey(m) ? '#0b0b0b' : '#141414';
        g.fillRect(0, yOf(m), v.gridW, ROW_H);
        if (((m % 12) + 12) % 12 === 0) { g.fillStyle = '#2a2a2a'; g.fillRect(0, yOf(m) + ROW_H - 1, v.gridW, 1); }
      }
      const totalBeats = Math.ceil(v.gridW / v.zoom);
      for (let b = 0; b <= totalBeats; b++) {
        g.fillStyle = b % 4 === 0 ? '#3a3a3a' : '#222';
        g.fillRect(b * v.zoom, 0, 1, v.gridH);
        if (v.grid > 0 && v.grid < 1 && v.zoom * v.grid >= 8) {
          g.fillStyle = '#191919';
          for (let k = 1; k < 1 / v.grid; k++) g.fillRect(b * v.zoom + k * v.grid * v.zoom, 0, 1, v.gridH);
        }
      }
      // конец мелодии
      g.fillStyle = '#555'; g.fillRect(v.beats * v.zoom - 1, 0, 2, v.gridH);

      if (v.mark.sect) {
        g.fillStyle = `rgba(${GREEN},0.10)`;
        g.fillRect(v.mark.sect.from * v.zoom, 0, (v.mark.sect.to - v.mark.sect.from) * v.zoom, v.gridH);
      }

      v.notes.forEach((n) => {
        const x = n.start * v.zoom, w = Math.max(3, n.dur * v.zoom - 1), y = yOf(n.midi) + 1;
        g.fillStyle = n.id === v.sel ? '#7db0ff' : '#2f7bff';
        g.fillRect(x, y, w, ROW_H - 2);
        if (n.id === v.sel) { g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.strokeRect(x + 0.5, y + 0.5, w - 1, ROW_H - 3); }
        if (w > 30) {
          g.fillStyle = '#fff'; g.font = '10px sans-serif'; g.textAlign = 'left';
          g.fillText(midiName(n.midi), x + 4, y + ROW_H - 5);
        }
      });
      // позиция «играть отсюда» / границы выделенного участка
      g.fillStyle = `rgba(${GREEN},0.8)`;
      if (v.mark.sect) {
        g.fillRect(v.mark.sect.from * v.zoom - 1, 0, 2, v.gridH);
        g.fillRect(v.mark.sect.to * v.zoom - 1, 0, 2, v.gridH);
      } else {
        g.fillRect(v.mark.start * v.zoom - 1, 0, 2, v.gridH);
      }
      if (playhead != null) { g.fillStyle = '#ff4d6d'; g.fillRect(playhead * v.zoom - 1, 0, 2, v.gridH); }
    }

    // линейка: доли и такты, выделение, позиция старта, бегунок
    const rg = setup(rulerCv.current, v.gridW, RULER_H);
    if (rg) {
      rg.fillStyle = '#0a0a0a'; rg.fillRect(0, 0, v.gridW, RULER_H);
      rg.font = '10px sans-serif'; rg.textAlign = 'left';
      const totalB = Math.ceil(v.gridW / v.zoom);
      for (let b = 0; b <= totalB; b++) {
        const x = b * v.zoom, bar = b % 4 === 0;
        rg.fillStyle = bar ? '#666' : '#333';
        rg.fillRect(x, bar ? 8 : 17, 1, bar ? RULER_H - 8 : RULER_H - 17);
        if (bar) { rg.fillStyle = '#999'; rg.fillText(String(b / 4 + 1), x + 4, 13); }
      }
      if (v.mark.sect) {
        rg.fillStyle = `rgba(${GREEN},0.30)`;
        rg.fillRect(v.mark.sect.from * v.zoom, 0, (v.mark.sect.to - v.mark.sect.from) * v.zoom, RULER_H);
      }
      const mx = (v.mark.sect ? v.mark.sect.from : v.mark.start) * v.zoom;
      rg.fillStyle = `rgb(${GREEN})`;
      rg.beginPath(); rg.moveTo(mx - 6, 0); rg.lineTo(mx + 6, 0); rg.lineTo(mx, 10); rg.closePath(); rg.fill();
      if (playhead != null) { rg.fillStyle = '#ff4d6d'; rg.fillRect(playhead * v.zoom - 1, 0, 2, RULER_H); }
      rg.fillStyle = '#222'; rg.fillRect(0, RULER_H - 1, v.gridW, 1);
    }

    // обзорная лента: вся мелодия целиком, рамка = что сейчас видно в редакторе
    const mc = miniCv.current;
    if (mc) {
      const mw = mc.clientWidth;
      if (mc.width !== Math.round(mw * dpr) || mc.height !== Math.round(MINI_H * dpr)) {
        mc.width = Math.round(mw * dpr); mc.height = Math.round(MINI_H * dpr);
      }
      const mg = mc.getContext('2d');
      mg.setTransform(dpr, 0, 0, dpr, 0, 0);
      mg.fillStyle = '#080808'; mg.fillRect(0, 0, mw, MINI_H);
      const bx = (beat) => (beat * v.zoom / v.gridW) * mw; // доля → пиксель ленты
      if (v.mark.sect) {
        mg.fillStyle = `rgba(${GREEN},0.25)`;
        mg.fillRect(bx(v.mark.sect.from), 0, Math.max(2, bx(v.mark.sect.to) - bx(v.mark.sect.from)), MINI_H);
      }
      if (v.notes.length) {
        const ms = v.notes.map((n) => n.midi);
        const lo = Math.min(...ms), hi = Math.max(...ms);
        const rowH = Math.max(2, Math.min(5, (MINI_H - 8) / (hi - lo + 1)));
        mg.fillStyle = '#2f7bff';
        v.notes.forEach((n) => mg.fillRect(bx(n.start), 4 + (hi - n.midi) * rowH, Math.max(1.5, bx(n.start + n.dur) - bx(n.start) - 0.5), Math.max(1.5, rowH - 0.5)));
      }
      if (!v.mark.sect) { mg.fillStyle = `rgba(${GREEN},0.9)`; mg.fillRect(bx(v.mark.start) - 1, 0, 2, MINI_H); }
      if (playhead != null) { mg.fillStyle = '#ff4d6d'; mg.fillRect(bx(playhead) - 1, 0, 2, MINI_H); }
      const el = scrollRef.current;
      if (el) {
        const visW = Math.max(10, el.clientWidth - KEYS_W);
        const x0 = (el.scrollLeft / v.gridW) * mw, x1 = ((el.scrollLeft + visW) / v.gridW) * mw;
        mg.strokeStyle = '#fff'; mg.lineWidth = 1.5;
        mg.strokeRect(x0 + 0.5, 1, Math.max(6, Math.min(mw, x1) - x0) - 1, MINI_H - 2);
      }
    }

    const k = setup(keysCv.current, KEYS_W, v.gridH);
    if (k) {
      for (let m = v.range.lo; m <= v.range.hi; m++) {
        k.fillStyle = isBlackKey(m) ? '#3a3a3a' : '#e8e8e8';
        k.fillRect(0, yOf(m), KEYS_W - 1, ROW_H - 1);
        if (!isBlackKey(m) && ((m % 12) + 12) % 12 === 0) {
          k.fillStyle = '#000'; k.font = '10px sans-serif'; k.textAlign = 'right';
          k.fillText(midiName(m), KEYS_W - 6, yOf(m) + ROW_H - 5);
        }
      }
    }
  }, []);

  useEffect(() => { draw(playheadRef.current); }, [notes, sel, beats, zoom, range, grid, cw, mark, draw]);

  // ширина контейнера
  useEffect(() => {
    const upd = () => scrollRef.current && setCw(scrollRef.current.clientWidth);
    upd();
    window.addEventListener('resize', upd);
    return () => window.removeEventListener('resize', upd);
  }, []);

  // прокрутка к нотам при открытии
  const scrollToNotes = useCallback((list) => {
    const el = scrollRef.current;
    if (!el) return;
    const ms = (list.length ? list : [{ midi: 64 }]).map((n) => n.midi).sort((a, b) => a - b);
    const mid = ms[ms.length >> 1];
    const r = viewRef.current.range;
    el.scrollTop = Math.max(0, RULER_H + (r.hi - mid) * ROW_H - el.clientHeight / 2);
  }, []);
  useEffect(() => { scrollToNotes(notesRef.current); /* eslint-disable-next-line */ }, []);

  // ---------- звук ----------
  const instrument = () => INSTRUMENTS[cfgRef.current.instrument] || INSTRUMENTS.piano;
  const audition = async (midi) => {
    unlockAudioContext();
    const ctx = await ensureAudioRunning();
    setMasterVolume(volToGain(cfgRef.current.volume));
    instrument().play(midiToFreq(midi), ctx.currentTime + 0.02, 0.6);
  };

  const stopPlay = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    stopAllSounds();
    playheadRef.current = null;
    setPlaying(false);
    draw(null);
  }, [draw]);

  // Чтобы бегунок не уходил за край экрана, прокручиваем редактор за ним
  const follow = (beat) => {
    const el = scrollRef.current;
    if (!el) return;
    const x = beat * viewRef.current.zoom, visW = el.clientWidth - KEYS_W;
    if (x < el.scrollLeft + 10 || x > el.scrollLeft + visW - 50) el.scrollLeft = Math.max(0, x - 60);
  };

  // Играет выделенный участок, а если его нет — с отмеченной позиции до конца. С включённым «Цикл» участок повторяется.
  const play = async () => {
    cancelAnimationFrame(rafRef.current);
    unlockAudioContext();
    stopAllSounds();
    const all = sortNotes(notesRef.current);
    if (!all.length) return;
    const { start, sect } = markRef.current;
    const a = sect ? sect.from : start;
    const b = sect ? sect.to : melodyEnd(all) + 0.5;
    if (!all.some((n) => n.start + n.dur > a && n.start < b)) return; // с этой позиции нот нет
    const ctx = await ensureAudioRunning();
    setMasterVolume(volToGain(cfgRef.current.volume));
    const beatSec = 60 / bpm;
    const inst = instrument();
    let t0 = ctx.currentTime + 0.1;
    const len = b - a;
    let queue = [];
    const fill = () => {
      while (queue.length && queue[0].at < ctx.currentTime + 1.5) {
        const q = queue.shift();
        if (q.at > ctx.currentTime - 0.1) inst.play(q.freq, Math.max(q.at, ctx.currentTime), q.dur);
      }
    };
    const schedule = () => { all.forEach((n) => {
      const s0 = Math.max(n.start, a), e0 = Math.min(n.start + n.dur, b);
      if (e0 - s0 <= 0.001) return;
      queue.push({ freq: midiToFreq(n.midi), at: t0 + (s0 - a) * beatSec, dur: Math.max(0.12, (e0 - s0) * beatSec * 0.95) });
    }); fill(); };
    schedule();
    playRef.current = { t0, beatSec, end: b };
    setPlaying(true);
    const loopFn = () => {
      let pos = (ctx.currentTime - t0) / beatSec;
      if (pos >= len) {
        if (loopRef.current && sect) { t0 += len * beatSec; pos -= len; schedule(); }
        else { stopPlay(); return; }
      }
      fill();
      playheadRef.current = a + Math.max(0, pos);
      draw(playheadRef.current);
      follow(playheadRef.current);
      rafRef.current = requestAnimationFrame(loopFn);
    };
    rafRef.current = requestAnimationFrame(loopFn);
  };

  useEffect(() => () => { cancelAnimationFrame(rafRef.current); stopAllSounds(); }, []);

  // ---------- линейка и обзорная лента ----------
  // Клик по линейке — «играть отсюда» (если играло — перескочит). Перетаскивание — выделить участок.
  const rulerBeat = (e) => {
    const r = rulerCv.current.getBoundingClientRect();
    const v = viewRef.current;
    const step = grid > 0 ? grid : 0.25;
    return Math.max(0, Math.min(v.beats, Math.round(((e.clientX - r.left) / v.zoom) / step) * step));
  };
  const rulerDown = (e) => {
    if (e.button !== 0) return;
    rulerCv.current.setPointerCapture(e.pointerId);
    const wasPlaying = playing;
    if (playing) stopPlay();
    rulerDragRef.current = { a: rulerBeat(e), moved: false, wasPlaying };
  };
  const rulerMove = (e) => {
    const d = rulerDragRef.current;
    if (!d) return;
    const b = rulerBeat(e);
    if (!d.moved && Math.abs(b - d.a) * viewRef.current.zoom < 5) return;
    d.moved = true;
    const from = Math.min(d.a, b), to = Math.max(d.a, b);
    if (to - from > 0) setMark({ start: from, sect: { from, to } });
  };
  const rulerUp = () => {
    const d = rulerDragRef.current;
    rulerDragRef.current = null;
    if (!d) return;
    if (!d.moved) setMark({ start: d.a, sect: null });
    if (d.wasPlaying) play();
  };
  const miniGo = (e) => {
    const r = miniCv.current.getBoundingClientRect(), el = scrollRef.current;
    if (!el) return;
    const visW = el.clientWidth - KEYS_W;
    el.scrollLeft = Math.max(0, ((e.clientX - r.left) / r.width) * viewRef.current.gridW - visW / 2);
  };
  const miniDown = (e) => { miniCv.current.setPointerCapture(e.pointerId); miniDragRef.current = true; miniGo(e); };
  const miniMove = (e) => { if (miniDragRef.current) miniGo(e); };
  const miniUp = () => { miniDragRef.current = false; };
  const toStart = () => {
    if (playing) stopPlay();
    setMark({ start: 0, sect: null });
    if (scrollRef.current) scrollRef.current.scrollLeft = 0;
  };

  // Ctrl + колесо — масштаб вокруг курсора (Shift + колесо — вбок, как обычно)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const z0 = viewRef.current.zoom;
      const mz = Math.max(20, Math.floor(30000 / ((window.devicePixelRatio || 1) * Math.max(viewRef.current.beats, 1))));
      const z1 = Math.max(20, Math.min(140, mz, Math.round(z0 * (e.deltaY < 0 ? 1.15 : 1 / 1.15))));
      if (z1 === z0) return;
      const cx = e.clientX - el.getBoundingClientRect().left - KEYS_W;
      const beatAt = (el.scrollLeft + cx) / z0;
      setZoom(z1);
      requestAnimationFrame(() => { el.scrollLeft = Math.max(0, beatAt * z1 - cx); });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // ---------- мышь ----------
  const posOf = (e) => {
    const r = gridCv.current.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const hitTest = (x, y) => {
    const v = viewRef.current;
    const midi = v.range.hi - Math.floor(y / ROW_H);
    const beat = x / v.zoom;
    const n = notesRef.current.find((q) => q.midi === midi && beat >= q.start && beat < q.start + q.dur);
    if (!n) return { midi, beat, note: null };
    return { midi, beat, note: n, edge: x >= (n.start + n.dur) * v.zoom - 7 };
  };
  const patchNote = (id, patch) => setNotes(notesRef.current.map((n) => (n.id === id ? { ...n, ...patch } : n)));
  const growBeats = (list) => {
    const need = Math.ceil(melodyEnd(list) / 4) * 4;
    setBeats((b) => Math.max(b, need));
  };

  const onDown = (e) => {
    if (playing) stopPlay();
    const { x, y } = posOf(e);
    const h = hitTest(x, y);
    if (e.button === 2) { // правая кнопка — удалить ноту
      if (h.note) { pushHist(); setNotes(notesRef.current.filter((n) => n.id !== h.note.id)); setSel(null); }
      return;
    }
    if (e.button !== 0) return;
    gridCv.current.setPointerCapture(e.pointerId);
    if (h.note) {
      setSel(h.note.id);
      // история пишется только если нота реально сдвинулась/растянулась — простой клик «Отменить» не засоряет
      dragRef.current = { mode: h.edge ? 'resize' : 'move', id: h.note.id, x0: x, y0: y, orig: { ...h.note }, lastMidi: h.note.midi, snap: notesRef.current, changed: false };
      if (!h.edge) audition(h.note.midi);
      return;
    }
    if (notesRef.current.length >= MAX_NOTES) { setError(`Максимум ${MAX_NOTES} нот в мелодии.`); return; }
    pushHist();
    const start = Math.max(0, grid > 0 ? Math.floor(h.beat / grid) * grid : h.beat);
    const n = { id: newId(), midi: clampMidi(h.midi), start, dur: grid > 0 ? grid : 0.25 };
    setNotes([...notesRef.current, n]);
    setSel(n.id);
    dragRef.current = { mode: 'resize', id: n.id, x0: x, y0: y, orig: { ...n }, lastMidi: n.midi, created: true };
    audition(n.midi);
  };

  const onMove = (e) => {
    const d = dragRef.current;
    if (!d) return;
    const { x, y } = posOf(e);
    const v = viewRef.current;
    const cur = notesRef.current.find((q) => q.id === d.id);
    if (!cur) return;
    let patch;
    if (d.mode === 'move') {
      patch = {
        start: Math.max(0, snapTo(d.orig.start + (x - d.x0) / v.zoom, grid)),
        midi: clampMidi(d.orig.midi - Math.round((y - d.y0) / ROW_H)),
      };
    } else {
      const end = snapTo(x / v.zoom, grid);
      patch = { dur: Math.max(grid > 0 ? grid : 0.05, end - d.orig.start) };
    }
    if (Object.keys(patch).every((k) => patch[k] === cur[k])) return; // ничего не изменилось
    if (!d.changed && !d.created) { d.changed = true; pushSnapshot(d.snap); }
    patchNote(d.id, patch);
    if (d.mode === 'move' && patch.midi !== d.lastMidi) { d.lastMidi = patch.midi; audition(patch.midi); }
  };

  const onUp = () => {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    const fixed = normalizeMono(notesRef.current, d.id).map((n) => ({ ...n, start: round4(n.start), dur: round4(n.dur) }));
    setNotes(fixed);
    growBeats(fixed);
  };

  // ---------- клавиатура ----------
  useEffect(() => {
    const onKey = (e) => {
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
        e.preventDefault();
        pushHist();
        setNotes(notesRef.current.filter((n) => n.id !== sel));
        setSel(null);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault(); redo();
      } else if (e.key === ' ') {
        e.preventDefault();
        if (playing) stopPlay(); else play();
      } else if (e.key === 'Home') {
        e.preventDefault();
        toStart();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line
  }, [sel, playing, bpm]);

  // ---------- правки целиком ----------
  const shiftAll = (d) => {
    if (!notes.length) return;
    pushHist();
    setNotes(notes.map((n) => ({ ...n, midi: clampMidi(n.midi + d) })));
  };
  const clearAll = () => { if (notes.length) { pushHist(); setNotes([]); setSel(null); } };

  // ---------- импорт из аудио ----------
  // Ноты из «сырых» секунд → доли с выбранным темпом и квантизацией. Аудио для этого уже не нужно.
  const applyRaw = (raw, bpmV, gridV) => {
    const res = notesToBeats(raw, bpmV, gridV);
    pushHist();
    setNotes(res.notes);
    setSel(null);
    setBpm(bpmV);
    setBeats(res.beats);
    setTimeout(() => scrollToNotes(res.notes), 50);
    return res;
  };

  const onFile = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setImp({ name: file.name, samples: null, raw: null, duration: 0, busy: true, progress: 0, msg: 'Читаю файл…' });
    try {
      const { samples, duration } = await decodeToMono16k(await file.arrayBuffer());
      if (duration > 300) throw new Error('запись длиннее 5 минут — вырежи нужный фрагмент');
      setImp({ name: file.name, samples, raw: null, duration, busy: false, progress: 0, msg: duration > 120 ? 'Длинная запись: распознавание может занять около минуты — лучше вырезать нужный фрагмент.' : '' });
    } catch (err) {
      setImp({ name: '', samples: null, raw: null, duration: 0, busy: false, progress: 0, msg: `Не удалось прочитать файл: ${err.message || 'неподдерживаемый формат'}. Подойдут wav, mp3, m4a, ogg, flac.` });
    }
  };

  const runImport = async () => {
    if (!imp.samples) return;
    const samples = imp.samples;
    setImp((st) => ({ ...st, busy: true, progress: 0, msg: 'Распознаю высоту голоса…' }));
    try {
      const res = await transcribeSamples(samples, TARGET_SR, { grid: impGrid, onProgress: (p) => setImp((st) => ({ ...st, progress: p })) });
      if (!res.raw.length) {
        setImp((st) => ({ ...st, samples: null, busy: false, msg: 'Голос не найден: в записи нет чётко различимой мелодии. Нужен изолированный вокал без музыки.' }));
        return;
      }
      pushHist();
      setNotes(res.notes);
      setSel(null);
      setImpBpm(res.bpm);
      setBpm(res.bpm);
      setBeats(res.beats);
      if (!melody && name === 'Новая мелодия' && imp.name) setName(imp.name.replace(/\.[^.]+$/, '').slice(0, 80));
      // запись из памяти убираем: оставляем только найденные ноты (несколько килобайт)
      setImp((st) => ({ ...st, samples: null, raw: res.raw, busy: false, progress: 1, msg: `Найдено нот: ${res.notes.length}, темп определён: ${res.bpm}. Аудиофайл не сохранён — взяты только ноты. Проверь их ниже и поправь: убери лишние (правая кнопка), подвинь, растяни.` }));
      setTimeout(() => scrollToNotes(res.notes), 50);
    } catch (err) {
      setImp((st) => ({ ...st, samples: null, busy: false, msg: `Ошибка распознавания: ${err.message}` }));
    }
  };

  // ---------- импорт MIDI-файла ----------
  const onMidiFile = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = parseMidi(await file.arrayBuffer());
      if (!parsed.tracks.length) throw new Error('в файле нет нот');
      setMidiImp({ name: file.name, parsed, sel: 0, msg: '' });
    } catch (err) {
      setMidiImp(null);
      setImp((st) => ({ ...st, msg: `Не удалось прочитать MIDI: ${err.message}` }));
    }
  };
  const importMidi = () => {
    const { parsed, sel: ti, name: fname } = midiImp;
    const res = trackToMelody(parsed.tracks[ti], parsed.ppq, midiGrid);
    pushHist();
    setNotes(res.notes);
    setSel(null);
    setBpm(Math.max(20, Math.min(300, parsed.bpm)));
    setBeats(res.beats);
    if (!melody && name === 'Новая мелодия') setName(fname.replace(/\.[^.]+$/, '').slice(0, 80));
    setTimeout(() => scrollToNotes(res.notes), 50);
    setMidiImp({ name: fname, parsed: null, sel: 0, msg: `Готово: из ${res.sourceCount} нот оставлено ${res.notes.length} (одноголосная линия — при аккордах берётся верхний голос). Файл не сохранён.` });
  };

  // ---------- запись с MIDI-клавиатуры ----------
  const findKeyboards = async () => {
    try {
      const { inputs } = await listMidiInputs();
      setMidiIn({ inputs, sel: inputs[0] ? inputs[0].id : '', asked: true });
      setRec({ state: 'idle', msg: inputs.length ? '' : 'MIDI-клавиатура не найдена. Подключи её и нажми «Найти» ещё раз.' });
    } catch (err) {
      setRec({ state: 'idle', msg: 'Браузер не дал доступ к MIDI. Разреши его в настройках сайта (значок замка у адреса).' });
    }
  };

  const click = (ctx, t, accent) => { // щелчок метронома
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = accent ? 1600 : 1100;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    o.connect(g); g.connect(getMasterOut());
    o.start(t); o.stop(t + 0.06);
  };

  const stopRec = useCallback((finalize = true) => {
    cancelAnimationFrame(recLoopRef.current);
    const r = recRef.current;
    recRef.current = null;
    stopAllSounds();
    playheadRef.current = null;
    draw(null);
    if (!r) return;
    const secs = r.recorder.finish((performance.now() - r.perfStart) / 1000);
    r.recorder.close();
    if (!finalize) { setRec({ state: 'idle', msg: '' }); return; }
    const res = recordedToMelody(secs, r.bpm, r.grid);
    if (!res.notes.length) { setRec({ state: 'idle', msg: 'Ничего не записано — сыграй что-нибудь после отсчёта.' }); return; }
    pushHist();
    setNotes(res.notes);
    setSel(null);
    setBeats(Math.max(4, res.beats));
    setRec({ state: 'idle', msg: `Записано нот: ${res.notes.length}. Поправь их в редакторе при необходимости.` });
    setTimeout(() => scrollToNotes(res.notes), 50);
  }, [draw]);

  const startRec = async () => {
    const input = midiIn.inputs.find((i) => i.id === midiIn.sel);
    if (!input) return;
    if (playing) stopPlay();
    unlockAudioContext();
    stopAllSounds();
    const ctx = await ensureAudioRunning();
    setMasterVolume(volToGain(cfgRef.current.volume));
    const beatSec = 60 / bpm, countIn = 4, total = Math.max(4, Number(beats));
    const a0 = ctx.currentTime + 0.2; // момент первого щелчка отсчёта
    for (let k = 0; k < countIn + total; k++) click(ctx, a0 + k * beatSec, k % 4 === 0);
    const perfStart = performance.now() + (a0 - ctx.currentTime) * 1000 + countIn * beatSec * 1000;
    const recorder = new MidiRecorder(input.input, { onNote: (m) => audition(m) }); // нажатая нота звучит
    recorder.begin(perfStart);
    recRef.current = { recorder, perfStart, bpm, grid: recGrid };
    setRec({ state: 'count', msg: '' });
    const loop = () => {
      const b = (ctx.currentTime - a0) / beatSec - countIn;
      if (b < 0) {
        setRec((st) => (st.state === 'count' && st.msg === `Отсчёт: ${Math.ceil(-b)}` ? st : { state: 'count', msg: `Отсчёт: ${Math.ceil(-b)}` }));
      } else {
        setRec((st) => (st.state === 'rec' ? st : { state: 'rec', msg: '' }));
        playheadRef.current = b;
        draw(b);
        if (b >= total) { stopRec(true); return; }
      }
      recLoopRef.current = requestAnimationFrame(loop);
    };
    recLoopRef.current = requestAnimationFrame(loop);
  };
  useEffect(() => () => { cancelAnimationFrame(recLoopRef.current); if (recRef.current) recRef.current.recorder.close(); }, []);

  // ---------- сохранение ----------
  const save = async () => {
    setError('');
    if (!notes.length) { setError('Добавь хотя бы одну ноту.'); return; }
    setSaving(true);
    try {
      await onSave({
        name: name.trim() || 'Моя мелодия',
        bpm: Number(bpm), beats: Number(beats), tol: Number(tol),
        notes: sortNotes(notes).map((n) => ({ id: n.id, midi: n.midi, start: round4(n.start), dur: round4(n.dur) })),
      });
    } catch (err) {
      setError('Не удалось сохранить. Проверь связь и попробуй ещё раз.');
      setSaving(false);
    }
  };

  const keysClick = (e) => {
    const r = keysCv.current.getBoundingClientRect();
    audition(range.hi - Math.floor((e.clientY - r.top) / ROW_H));
  };
  const h = histRef.current;

  return (
    <div className="screen">
      <button className="back-btn" onClick={() => { stopPlay(); onBack(); }}>‹ К уровням</button>
      <h2>{melody ? 'Редактор мелодии' : 'Новая мелодия'}</h2>

      <div className="me-bar">
        <label className="me-field me-grow">Название
          <input className="me-input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="me-field">Темп, BPM
          <input className="me-input" type="number" min={20} max={300} value={bpm} onChange={(e) => setBpm(Math.max(20, Math.min(300, Number(e.target.value) || 100)))} />
        </label>
        <label className="me-field">Длина, долей
          <input className="me-input" type="number" min={4} max={512} value={beats} onChange={(e) => setBeats(Math.max(Math.ceil(melodyEnd(notes)), Math.min(512, Number(e.target.value) || 16)))} />
        </label>
        <label className="me-field">Допуск, ¢
          <select className="me-input" value={tol} onChange={(e) => setTol(Number(e.target.value))}>
            {[20, 25, 30, 35, 40, 50, 60, 80].map((t) => <option key={t} value={t}>±{t}</option>)}
          </select>
        </label>
      </div>

      <div className="me-bar">
        <button className="pill" onClick={playing ? stopPlay : play}>
          {playing ? '■ Стоп' : mark.sect ? '▶ Играть участок' : mark.start > 0 ? `▶ С позиции ${Math.round(mark.start * 100) / 100}` : '▶ Играть'}
        </button>
        <button className="pill" onClick={toStart} title="Home">⏮ В начало</button>
        <button className={`pill ${loop ? 'on' : ''}`} onClick={() => setLoop(!loop)} disabled={!mark.sect} title="Цикл работает для выделенного участка">⟲ Цикл</button>
        {mark.sect && <button className="pill" onClick={() => { if (playing) stopPlay(); setMark({ start: mark.sect.from, sect: null }); }}>× Снять выделение</button>}
        <button className="pill" onClick={undo} disabled={!h.past.length}>↶ Отменить</button>
        <button className="pill" onClick={redo} disabled={!h.future.length}>↷ Вернуть</button>
        <button className="pill" onClick={() => shiftAll(-12)}>−октава</button>
        <button className="pill" onClick={() => shiftAll(-1)}>−½ тона</button>
        <button className="pill" onClick={() => shiftAll(1)}>+½ тона</button>
        <button className="pill" onClick={() => shiftAll(12)}>+октава</button>
        <button className="pill" onClick={clearAll}>Очистить</button>
      </div>

      <div className="me-bar">
        <span className="muted">Сетка:</span>
        {GRIDS.map(([g, label]) => (
          <button key={g} className={`pill ${grid === g ? 'on' : ''}`} onClick={() => setGrid(g)}>{label}</button>
        ))}
        <label className="me-field me-zoom">Масштаб
          <input type="range" min={20} max={140} step={4} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
        </label>
      </div>

      <canvas
        ref={miniCv}
        className="me-mini"
        title="Вся мелодия. Кликни или тяни — перейти к нужному месту"
        onPointerDown={miniDown}
        onPointerMove={miniMove}
        onPointerUp={miniUp}
        onPointerCancel={miniUp}
      />
      <div className="me-scroll" ref={scrollRef} onScroll={() => draw(playheadRef.current)}>
        <div className="me-keycol">
          <div className="me-corner" style={{ height: RULER_H }} />
          <canvas ref={keysCv} className="me-keys" onPointerDown={keysClick} />
        </div>
        <div className="me-gridcol">
          <canvas
            ref={rulerCv}
            className="me-ruler"
            title="Клик — играть с этого места. Тяни — выделить участок"
            onPointerDown={rulerDown}
            onPointerMove={rulerMove}
            onPointerUp={rulerUp}
            onPointerCancel={rulerUp}
          />
          <canvas
            ref={gridCv}
            className="me-grid"
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onContextMenu={(e) => e.preventDefault()}
          />
        </div>
      </div>
      <p className="muted" style={{ marginTop: 6 }}>
        Клик по пустому месту — новая нота (потяни вправо, чтобы задать длину). Тяни ноту, чтобы двигать, за правый край — растягивать. Правая кнопка или Delete — удалить. Пробел — играть, Ctrl+Z — отменить. Клик по клавишам слева — послушать ноту. Мелодия одноголосная: ноты не накладываются.
        Навигация: верхняя лента показывает всю мелодию — кликни или потяни рамку, чтобы перейти к нужному месту. Клик по линейке над сеткой — играть с этого места, перетаскивание по линейке — выделить участок (с «⟲ Цикл» он повторяется). Shift + колесо — прокрутка вбок, Ctrl + колесо — масштаб, Home — в начало.
      </p>

      <details className="vocal-details" open={impOpen} onToggle={(e) => setImpOpen(e.target.open)}>
        <summary>🎙 Из записи вокала: превратить в ноты (экспериментально, работает плохо)</summary>
        <p className="vocal-error" style={{ margin: '4px 0 10px' }}>
          ⚠ Экспериментальная функция: распознавание на настоящих записях работает ненадёжно, результат почти всегда придётся сильно править руками. Для надёжного переноса мелодии лучше MIDI-файл или запись с MIDI-клавиатуры.
        </p>
        <p className="muted" style={{ margin: '4px 0 10px' }}>
          Нужен изолированный вокал (одноголосный, без музыки и сильного эха). Файл обрабатывается прямо в браузере, никуда не отправляется и не сохраняется: из него берутся только ноты, а сама запись сразу удаляется из памяти.
        </p>
        <div className="me-bar">
          <label className="me-btn-file">
            {imp.name ? `Файл: ${imp.name}` : 'Выбрать файл…'}
            <input type="file" accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac" onChange={onFile} disabled={imp.busy} />
          </label>
          {imp.raw && <label className="me-field">Темп (определён сам, можно поправить)
            <input className="me-input" type="number" min={20} max={300} value={impBpm} onChange={(e) => setImpBpm(Math.max(20, Math.min(300, Number(e.target.value) || 100)))} />
          </label>}
          <label className="me-field">Квантизация
            <select className="me-input" value={impGrid} onChange={(e) => setImpGrid(Number(e.target.value))}>
              <option value={0.5}>1/2 доли</option>
              <option value={0.25}>1/4 доли</option>
              <option value={0.125}>1/8 доли</option>
              <option value={0}>Без квантизации</option>
            </select>
          </label>
          <button className="pill on" disabled={!imp.samples || imp.busy} onClick={runImport}>Распознать ноты</button>
          {imp.raw && !imp.busy && <button className="pill" onClick={() => applyRaw(imp.raw, impBpm, impGrid)}>Применить темп и квантизацию</button>}
        </div>
        {imp.samples && <p className="muted">Запись: {Math.floor(imp.duration / 60)}:{String(Math.round(imp.duration % 60)).padStart(2, '0')}. Темп нужен, чтобы перевести секунды в доли — если не знаешь точно, оставь 100: мелодия будет звучать правильно, меняется только «линейка» долей. Позже темп и квантизацию можно поменять без повторной загрузки файла.</p>}
        {imp.busy && <div className="progress-bar-track" style={{ margin: '8px 0' }}><div className="progress-bar-fill" style={{ width: `${Math.round(imp.progress * 100)}%` }} /></div>}
        {imp.msg && <p className="vocal-info" style={{ marginTop: 8 }}>{imp.msg}</p>}
      </details>

      <details className="vocal-details">
        <summary>🎹 Через MIDI: файл или MIDI-клавиатура</summary>
        <div className="section-title" style={{ marginTop: 4 }}>MIDI-файл (.mid)</div>
        <div className="me-bar">
          <label className="me-btn-file">
            {midiImp ? `Файл: ${midiImp.name}` : 'Выбрать .mid…'}
            <input type="file" accept=".mid,.midi,audio/midi,audio/x-midi" onChange={onMidiFile} />
          </label>
          {midiImp && midiImp.parsed && (
            <>
              <label className="me-field">Дорожка
                <select className="me-input" value={midiImp.sel} onChange={(e) => setMidiImp({ ...midiImp, sel: Number(e.target.value) })}>
                  {midiImp.parsed.tracks.map((t, i) => <option key={i} value={i}>{t.name} ({t.notes.length} нот)</option>)}
                </select>
              </label>
              <label className="me-field">Квантизация
                <select className="me-input" value={midiGrid} onChange={(e) => setMidiGrid(Number(e.target.value))}>
                  <option value={0.5}>1/2 доли</option>
                  <option value={0.25}>1/4 доли</option>
                  <option value={0.125}>1/8 доли</option>
                  <option value={0}>Без квантизации</option>
                </select>
              </label>
              <button className="pill on" onClick={importMidi}>Импортировать</button>
            </>
          )}
        </div>
        {midiImp && midiImp.msg && <p className="vocal-info" style={{ marginTop: 8 }}>{midiImp.msg}</p>}

        <div className="section-title">Запись с MIDI-клавиатуры</div>
        {!midiSupported() ? (
          <p className="muted">Этот браузер не поддерживает Web MIDI. Нужен Chrome или Edge на компьютере (в Safari и на iPhone MIDI-запись недоступна — зато работает импорт файла).</p>
        ) : (
          <>
            <p className="muted" style={{ marginBottom: 8 }}>
              Подключи клавиатуру, нажми «Найти», затем «Запись»: сначала отсчёт на 4 доли (метроном по темпу мелодии), потом играй. Запись идёт столько долей, какова длина мелодии (можно остановить раньше). Играй одним голосом; при аккордах останется верхняя нота.
            </p>
            <div className="me-bar">
              <button className="pill" onClick={findKeyboards} disabled={rec.state !== 'idle'}>Найти клавиатуру</button>
              {midiIn.inputs.length > 0 && (
                <>
                  <label className="me-field">Устройство
                    <select className="me-input" value={midiIn.sel} onChange={(e) => setMidiIn({ ...midiIn, sel: e.target.value })} disabled={rec.state !== 'idle'}>
                      {midiIn.inputs.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                    </select>
                  </label>
                  <label className="me-field">Квантизация
                    <select className="me-input" value={recGrid} onChange={(e) => setRecGrid(Number(e.target.value))} disabled={rec.state !== 'idle'}>
                      <option value={0.5}>1/2 доли</option>
                      <option value={0.25}>1/4 доли</option>
                      <option value={0.125}>1/8 доли</option>
                      <option value={0}>Без квантизации</option>
                    </select>
                  </label>
                  {rec.state === 'idle'
                    ? <button className="pill on" onClick={startRec}>● Запись</button>
                    : <button className="pill on" onClick={() => stopRec(true)}>■ Закончить запись</button>}
                </>
              )}
            </div>
            {rec.state === 'count' && <p className="vocal-info" style={{ marginTop: 8 }}>{rec.msg || 'Отсчёт…'}</p>}
            {rec.state === 'rec' && <p className="vocal-info" style={{ marginTop: 8 }}>● Идёт запись — играй</p>}
            {rec.state === 'idle' && rec.msg && <p className="vocal-info" style={{ marginTop: 8 }}>{rec.msg}</p>}
          </>
        )}
      </details>

      {error && <p className="vocal-error">{error}</p>}
      <div className="row" style={{ marginTop: 12 }}>
        <button className="big-btn primary" style={{ marginTop: 0 }} disabled={saving} onClick={save}>{saving ? 'Сохраняю…' : 'Сохранить мелодию'}</button>
        {melody && (
          <button className="big-btn" style={{ marginTop: 0, flex: '0 0 140px' }} onClick={() => { if (window.confirm('Удалить мелодию?')) onDelete(); }}>Удалить</button>
        )}
      </div>
    </div>
  );
}
