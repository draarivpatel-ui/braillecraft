// presets.test.mjs: template integrity and URL-hash state codec.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, presetById, encodeHash, decodeHash } from '../src/presets.mjs';
import { encode } from '../src/ueb.mjs';
import { layoutPlaque } from '../src/tactile_geometry.mjs';

const showcase = PRESETS.find(p => p.showcase);

test('exactly six presets', () => assert.equal(PRESETS.length, 6));

for (const p of PRESETS) {
  test(`preset "${p.id}" is well-formed and encodes cleanly`, () => {
    assert.ok(p.title.length > 3);
    assert.ok(p.text.length > 0);
    assert.ok(p.grade === 1 || p.grade === 2);
    assert.ok(p.caption.length > 0);
    assert.ok(p.note.length > 10);
    const r = encode(p.text, { grade: p.grade });
    assert.ok(r.cells.length > 0);
  });
  test(`presetById resolves "${p.id}"`, () => {
    assert.equal(presetById(p.id).title, p.title);
  });
}

test('preset ids are unique', () => {
  assert.equal(new Set(PRESETS.map(p => p.id)).size, PRESETS.length);
});

test('safety-sign presets default to Grade 2 per ADA 703.3', () => {
  for (const id of ['lab-eyewash', 'restroom', 'exit-stairwell']) {
    assert.equal(presetById(id).grade, 2, id);
  }
  for (const p of PRESETS) assert.equal(p.grade, 2, `ADA signage preset ${p.id} must be contracted Grade 2`);
});
test('presetById returns null for unknown', () => {
  assert.equal(presetById('nope'), null);
});

// ---- Grade 2 showcase preset -------------------------------------------------------
test('exactly one preset is flagged as the Grade 2 showcase', () => {
  assert.equal(PRESETS.filter(p => p.showcase).length, 1);
  assert.equal(showcase.id, 'grade2-showcase');
  assert.equal(showcase.grade, 2);
});

test('showcase preset drops from 21 cells to 11, a 47.6 percent saving', () => {
  const g1 = encode(showcase.text, { grade: 1 });
  const g2 = encode(showcase.text, { grade: 2 });
  assert.equal(g1.cells.length, 21);
  assert.equal(g2.cells.length, 11);
  assert.equal(g2.stats.uncontractedCells, 21);
  assert.equal(g2.stats.cellsSaved, 10);
  assert.equal(g2.stats.savingPct, 47.6);
  assert.ok(g2.stats.savingPct >= 40, 'a showcase must save at least 40 percent');
});

test('showcase preset saves more cells than any other preset', () => {
  const saved = encode(showcase.text, { grade: 2 }).stats.cellsSaved;
  for (const p of PRESETS) {
    if (p === showcase) continue;
    const other = encode(p.text, { grade: p.grade }).stats.cellsSaved;
    assert.ok(saved > other, `${p.id} saves ${other}, the showcase saves ${saved}`);
  }
});

test('showcase preset uses a whole-word sign and two groupsigns', () => {
  const r = encode(showcase.text, { grade: 2 });
  const sourcesOf = rule => r.tokens.filter(t => t.rule === rule).map(t => t.src);
  assert.deepEqual(sourcesOf('cap-alphabetic-wordsign'), ['Knowledge']);
  assert.deepEqual(sourcesOf('groupsign'), ['ow', 'er']);
  assert.equal(r.tokens.some(t => t.rule === 'unsupported'), false);
});

test('showcase preset fits on one plaque line at the default cell count', () => {
  const layout = layoutPlaque(encode(showcase.text, { grade: 2 }).tokens, { maxCols: 24 });
  assert.equal(layout.rows.length, 1);
  assert.equal(layout.cols, 11);
});

test('showcase preset is reachable through a share link', () => {
  const back = decodeHash(encodeHash({ preset: showcase.id, grade: 2 }));
  assert.equal(back.preset, 'grade2-showcase');
  assert.equal(presetById(back.preset).text, 'Knowledge Is Power');
});

test('showcase note matches the encoder for all-capital words', () => {
  for (const grade of [1, 2]) {
    const first = encode('KNOWLEDGE', { grade }).tokens[0];
    assert.equal(first.rule, 'caps-word-indicator');
    assert.equal(first.cells.length, 2);
  }
  const caps = encode('KNOWLEDGE', { grade: 2 });
  assert.equal(caps.tokens.some(t => t.rule === 'alphabetic-wordsign' || t.rule === 'cap-alphabetic-wordsign'), false);
  const titled = encode('Knowledge', { grade: 2 });
  assert.equal(titled.tokens.at(-1).rule, 'cap-alphabetic-wordsign');
});

// ---- hash codec -------------------------------------------------------------------
const STATES = [
  { tab: 'studio', grade: 2, text: 'STEM CLUB ROOM 204', maxCols: 24 },
  { tab: 'trainer', grade: 1, text: 'abc', lesson: 'numbers', muted: true },
  { tab: 'tests', theme: 'dark' },
  { text: 'Ünïcödé snow ☃' },
  { text: '' },
  { preset: 'lab-eyewash', grade: 1, maxCols: 40 }
];
for (const [i, st] of STATES.entries()) {
  test(`hash round trip #${i}`, () => {
    const back = decodeHash(encodeHash(st));
    if (st.tab) assert.equal(back.tab, st.tab);
    if (st.grade) assert.equal(back.grade, st.grade);
    if (st.text !== undefined) assert.equal(back.text, st.text);
    if (st.maxCols) assert.equal(back.maxCols, st.maxCols);
    if (st.preset) assert.equal(back.preset, st.preset);
    if (st.lesson) assert.equal(back.lesson, st.lesson);
    if (st.muted) assert.equal(back.muted, true);
    if (st.theme) assert.equal(back.theme, st.theme);
  });
}

test('empty hash decodes to {}', () => {
  assert.deepEqual(decodeHash(''), {});
  assert.deepEqual(decodeHash('#'), {});
});
test('malformed base64 does not throw', () => {
  assert.doesNotThrow(() => decodeHash('#t=%ZZ%%'));
});
test('garbage hash does not throw', () => {
  assert.doesNotThrow(() => decodeHash('%%%%'));
  assert.doesNotThrow(() => decodeHash('#v=99&x=%'));
});
test('out-of-range values are dropped', () => {
  const back = decodeHash('#g=9&tab=nope&max=999&th=x');
  assert.equal(back.grade, undefined);
  assert.equal(back.tab, undefined);
  assert.equal(back.maxCols, undefined);
  assert.equal(back.theme, undefined);
});
test('unknown preset id is dropped', () => {
  assert.equal(decodeHash('#p=not-a-preset').preset, undefined);
});
test('hash never contains raw unicode text', () => {
  const h = encodeHash({ text: 'Room 204 ☃' });
  assert.ok(!h.includes('☃'));
  assert.ok(h.startsWith('#'));
});
test('overlong share text is dropped before layout', () => {
  const h = encodeHash({ text: 'A'.repeat(5000) });
  assert.equal(decodeHash(h).text, undefined);
});

test('maximum UI-sized share text still round-trips', () => {
  const text = 'é'.repeat(240);
  assert.equal(decodeHash(encodeHash({ text })).text, text);
});

test('overbound kit JSON is dropped before JSON parsing or normalization', () => {
  const hugeKit = { items: Array.from({ length: 1000 }, () => ['X'.repeat(200), 20]) };
  const h = encodeHash({ kit: hugeKit });
  assert.equal(decodeHash(h).kit, undefined);
});

test('a maximum legitimate kit still round-trips through the bounded codec', () => {
  const kit = {
    grade: 2,
    items: Array.from({ length: 16 }, (_, i) => [`Sign ${i} ${'é'.repeat(38)}`, 20]),
    roles: { design: 'A', print: 'B', check: 'C', mount: 'D' },
  };
  const back = decodeHash(encodeHash({ kit }));
  assert.equal(back.kit.items.length, 16);
});

test('lesson id must match safe pattern', () => {
  assert.equal(decodeHash('#l=__proto__').lesson, undefined);
});
