import assert from 'node:assert/strict';
import { makeLoop } from './track.js';

for (const level of [1, 2, 3, 4]) {
  for (let i = 0; i < 300; i++) {
    const l = makeLoop(level);
    assert.equal(l.answers.chords.at(-1), 0);
    if (level === 1) assert.equal(l.answers.chords[0], 0);
    for (const a of Object.values(l.answers)) assert.ok(a.length === (level === 4 ? 8 : 4) && a.every((d) => d >= 0 && d < 7));
    assert.ok(l.events.every((e) => e.perc || (e.midi >= 30 && e.midi <= 90)));
  }
}
console.log('ok track');
