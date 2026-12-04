// app.mjs: BrailleCraft UI wiring. ES modules only, no dependencies.
import {
  encode, cellsToUnicode, describeCell, maskToUnicode, CAP, NUM, G1
} from './src/ueb.mjs';
import {
  ADA, layoutPlaque, buildMesh, toSTL, toSVG
} from './src/tactile_geometry.mjs';
import {
  LESSONS, PerkinsSession, createClicker, maskToChordKeys, KEY_TO_DOT, DOT_TO_KEY
} from './src/perkins.mjs';
import { PRESETS, presetById, encodeHash, decodeHash } from './src/presets.mjs';
import { runSelfTests } from './src/selftest.mjs';
import {
  KIT_PACKS, kitFromPack, normalizeKit, packKit, buildKit, packBed, batchMesh, kitSheetSVG,
  handoffLines, kitJSON, studyCards, checkAnswer, cleanSignText, cleanRole, clampQty, ROLES,
  MAX_SIGNS, MAX_QTY, BED_MM
} from './src/kit.mjs';

const $ = id => document.getElementById(id);
const state = {
  tab: 'studio', grade: 2, text: 'STEM CLUB ROOM 204', maxCols: 24,
  preset: 'stem-club', lesson: 'home-row', muted: false, theme: null,
  view3d: false, tilt: 18,
  kit: kitFromPack('classroom', 2)
};
let lastResult = null;
let lastLayout = null;
let lastMesh = null;
let inspectCursor = { r: 0, c: 0 };

// ---------------------------------------------------------------------------
// Tabs (ARIA tablist with arrow-key navigation)
// ---------------------------------------------------------------------------

const tabs = [...document.querySelectorAll('[role="tab"]')];
function selectTab(id, focus = false) {
  state.tab = id;
  for (const t of tabs) {
    const on = t.id === `tab-${id}`;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    if (on && focus) t.focus();
    $(t.getAttribute('aria-controls')).hidden = !on;
  }
  syncHash();
}
for (const t of tabs) {
  t.addEventListener('click', () => selectTab(t.id.replace('tab-', '')));
  t.addEventListener('keydown', e => {
    const i = tabs.indexOf(t);
    if (e.key === 'ArrowRight') selectTab(tabs[(i + 1) % tabs.length].id.replace('tab-', ''), true);
    if (e.key === 'ArrowLeft') selectTab(tabs[(i + tabs.length - 1) % tabs.length].id.replace('tab-', ''), true);
  });
}

// ---------------------------------------------------------------------------
// Theme + sound
// ---------------------------------------------------------------------------

function applyTheme(t) {
  state.theme = t;
  document.documentElement.dataset.theme = t;
  $('themeToggle').setAttribute('aria-pressed', String(t === 'dark'));
}
$('themeToggle').addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  syncHash();
});

let clicker = null;
let audioCtx = null;
function sound() {
  if (!clicker) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    audioCtx = audioCtx || new AC();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    clicker = createClicker(audioCtx);
    clicker.setMuted(state.muted);
  }
  return clicker;
}
$('muteToggle').addEventListener('click', () => {
  state.muted = !state.muted;
  $('muteToggle').setAttribute('aria-pressed', String(state.muted));
  if (clicker) clicker.setMuted(state.muted);
  syncHash();
});

// ---------------------------------------------------------------------------
// Studio: translation -> preview -> exports
// ---------------------------------------------------------------------------

const RULE_LABELS = {
  'alphabetic-wordsign': 'wordsign', 'cap-alphabetic-wordsign': 'wordsign',
  'strong-wordsign': 'strong sign', 'groupsign': 'groupsign',
  'letter': 'letter', 'digit': 'digit', 'numeric-indicator': 'number sign',
  'cap-letter': 'capital', 'caps-word-indicator': 'caps word',
  'grade1-indicator': 'grade 1', 'punct': 'punctuation', 'space': 'space',
  'apostrophe': 'apostrophe', 'decimal': 'decimal', 'numeric-comma': 'comma',
  'open-quote': 'open quote', 'close-quote': 'close quote', 'unsupported': 'blank'
};

function rerun() {
  state.text = $('srcText').value;
  const res = encode(state.text, { grade: state.grade });
  lastResult = res;
  lastLayout = layoutPlaque(res.tokens, { maxCols: state.maxCols });
  lastMesh = buildMesh(lastLayout);
  $('brailleOut').textContent = res.unicode || ' ';
  renderBrailleCells(res.cells);
  $('mCells').textContent = res.cells.length;
  $('mSaved').textContent = `${res.stats.cellsSaved} (${res.stats.savingPct}%)`;
  $('mPlate').textContent = `${lastLayout.plateW.toFixed(0)}×${lastLayout.plateH.toFixed(0)}`;
  $('mDots').textContent = lastLayout.dots.length;
  $('judgeGrade1').textContent = res.stats.uncontractedCells;
  $('judgeGradeLabel').textContent = `Grade ${state.grade} cells`;
  $('judgeCells').textContent = res.cells.length;
  $('judgeDots').textContent = lastLayout.dots.length;
  const unsupported = res.tokens.filter(t => t.rule === 'unsupported').length;
  const saved = res.stats.cellsSaved;
  $('judgeVerdict').textContent = unsupported
    ? `${unsupported} unsupported character${unsupported === 1 ? '' : 's'} became blank cells. Replace them before printing.`
    : !lastLayout.dots.length
      ? 'No raised dots yet. Enter supported text to build a tactile plaque.'
      : saved > 0
        ? `${saved} fewer cells (${res.stats.savingPct}%) than Grade 1 for this text.`
        : saved < 0
          ? `${Math.abs(saved)} more cells than Grade 1 for this text; indicators can add cells.`
          : 'Same cell count as Grade 1 for this text.';
  $('judgeGeometry').textContent = `${lastLayout.plateW.toFixed(1)} × ${lastLayout.plateH.toFixed(1)} mm plate, ${lastMesh.triangleCount} mesh triangles.`;
  const seen = new Set(res.tokens.map(t => t.rule));
  $('legend').textContent = [...seen].map(r => RULE_LABELS[r] || r).join(' · ');
  if (state.view3d) drawIso(); else renderBlueprint();
  syncHash();
}

// The output strip draws every cell as six domes (raised dots lit, empty
// positions as rings) so the braille reads clearly at any font support.
function renderBrailleCells(cells) {
  const wrap = $('brailleCells');
  wrap.textContent = '';
  // Cells of one word stay on one line; blank cells become word gaps.
  let word = null;
  for (const m of cells) {
    if (m === 0) { word = null; continue; }
    if (!word) {
      word = document.createElement('span');
      word.className = 'cell-word';
      wrap.appendChild(word);
    }
    word.appendChild(cellDots(m, 'dcell dcell-out'));
  }
}

function renderBlueprint() {
  const svg = toSVG(lastLayout, { caption: currentCaption() });
  $('svgStage').innerHTML = svg;
  const svgNode = $('svgStage').querySelector?.('svg');
  if (svgNode) {
    svgNode.setAttribute('tabindex', '0');
    svgNode.setAttribute('aria-label', 'Braille plaque blueprint. Tap anywhere or use arrow keys to inspect cells.');
  }
}

function currentCaption() {
  const p = presetById(state.preset);
  return p ? p.caption : state.text.slice(0, 24);
}

// Inspector (works for blueprint cells and 3D hit-tested cells)
function inspect(r, c) {
  const cell = lastLayout.rows[r]?.[c];
  if (!cell) return;
  inspectCursor = { r, c };
  for (const old of $('svgStage').querySelectorAll('.inspecting')) old.classList.remove('inspecting');
  $('svgStage').querySelector?.(`[data-cell="${r}.${c}"]`)?.classList.add('inspecting');
  const d = describeCell(cell.mask, cell);
  const dotEls = [1, 4, 2, 5, 3, 6].map(dn =>
    `<i class="${cell.mask & (1 << (dn - 1)) ? 'on' : ''}"></i>`).join('');
  $('inspector').innerHTML = `
    <div class="insp-grid">
      <span class="dcell dcell-lg insp-cell-face" aria-hidden="true">${dotEls}</span>
      <div class="insp-rows">
        <div class="insp-head"><span class="insp-rule">${RULE_LABELS[cell.rule] || cell.rule}</span>
          <span class="insp-glyph">${maskToUnicode(cell.mask)}</span><b>${d.unicode}</b></div>
        <div>source: <b>${cell.src && cell.src !== ' ' ? escapeHtml(cell.src) : '(blank)'}</b>
          · row ${r + 1}, col ${c + 1} · dots ${d.dots.join(', ') || 'none'}</div>
        <div>origin <b>${cell.x0.toFixed(2)}, ${cell.y0.toFixed(2)} mm</b> · cell ${cell.col + 1} of ${lastLayout.cols}</div>
      </div>
    </div>`;
}
function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function blueprintPoint(e) {
  const svg = $('svgStage').querySelector?.('svg');
  const ctm = svg?.getScreenCTM?.();
  if (!svg || !ctm) return null;
  if (window.DOMPoint) {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  }
  const pt = svg.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  const p = pt.matrixTransform(ctm.inverse());
  return { x: p.x, y: p.y };
}

function nearestBlueprintCell(e) {
  const p = blueprintPoint(e);
  if (!p || !lastLayout) return null;
  const pad = 14;
  let best = null;
  let bestScore = Infinity;
  for (const line of lastLayout.rows) {
    for (const cell of line) {
      const cx = pad + cell.x0 + ADA.intraCellPitchMm / 2;
      const cy = pad + cell.y0 + ADA.intraCellPitchMm;
      const dx = (p.x - cx) / ADA.interCellPitchMm;
      const dy = (p.y - cy) / ADA.linePitchMm;
      const score = dx * dx + dy * dy;
      if (score < bestScore) {
        bestScore = score;
        best = { r: cell.row, c: cell.col };
      }
    }
  }
  return best;
}

$('svgStage').addEventListener('pointerover', e => {
  const g = e.target.closest?.('[data-cell]');
  if (g) { const [r, c] = g.dataset.cell.split('.').map(Number); inspect(r, c); }
});
$('svgStage').addEventListener('pointerdown', e => {
  const hit = nearestBlueprintCell(e);
  if (hit) inspect(hit.r, hit.c);
});
$('svgStage').addEventListener('focusin', e => {
  if (e.target.closest?.('svg')) inspect(inspectCursor.r, inspectCursor.c);
});
$('svgStage').addEventListener('keydown', e => {
  if (!e.target.closest?.('svg') || !lastLayout?.rows.length) return;
  const dr = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
  const dc = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
  if (!dr && !dc) return;
  e.preventDefault();
  const rows = lastLayout.rows;
  let r = Math.min(inspectCursor.r, rows.length - 1);
  let c = Math.min(inspectCursor.c, rows[r].length - 1);
  if (dc) c = (c + dc + rows[r].length) % rows[r].length;
  if (dr) {
    r = (r + dr + rows.length) % rows.length;
    c = Math.min(c, rows[r].length - 1);
  }
  inspect(r, c);
});

// 2D / 3D view toggle
function setView(v3d) {
  state.view3d = v3d;
  $('view2d').setAttribute('aria-pressed', String(!v3d));
  $('view3d').setAttribute('aria-pressed', String(v3d));
  $('svgStage').hidden = v3d;
  $('isoCanvas').hidden = !v3d;
  $('tiltRow').hidden = !v3d;
  if (v3d) drawIso(); else renderBlueprint();
}
$('view2d').addEventListener('click', () => setView(false));
$('view3d').addEventListener('click', () => setView(true));
$('tilt').addEventListener('input', () => {
  state.tilt = Number($('tilt').value);
  $('tiltOut').textContent = `${state.tilt}°`;
  drawIso();
});

// ------------------------ three-quarter relief preview ------------------------

const isoCanvas = $('isoCanvas');
let isoHits = []; // {sx, sy, r, c} screen-space hit targets

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function drawIso() {
  const ctx = isoCanvas.getContext('2d');
  const w = isoCanvas.clientWidth;
  if (!lastLayout || !w) return;

  const spec = ADA;
  const t = spec.plateThicknessMm, dh = spec.dotHeightMm, r = spec.dotBaseMm / 2;
  const W = lastLayout.plateW, H = lastLayout.plateH;
  const cx = W / 2, cy = H / 2;
  // Three-quarter view: the slider turns the plate about its vertical axis
  // and the camera looks down from a fixed 50 degree elevation, so a long
  // sign stays wide on screen and every dome keeps a readable size.
  const th = (state.tilt * Math.PI) / 180;
  const cos = Math.cos(th), sin = Math.sin(th);
  const ELEV = (50 * Math.PI) / 180;
  const FY = Math.sin(ELEV), FZ = Math.cos(ELEV);
  const turn = (x, y) => {
    const dx = x - cx, dy = y - cy;
    return [dx * cos - dy * sin, dx * sin + dy * cos];
  };
  const proj = (x, y, z) => { const [rx, ry] = turn(x, y); return [rx, ry * FY - z * FZ]; };
  const c = [[0, 0], [W, 0], [W, H], [0, H]];
  const bounds = (pr) => {
    const pts = c.flatMap(([x, y]) => [pr(x, y, 0), pr(x, y, t + dh)]);
    return [[Math.min(...pts.map(p => p[0])), Math.max(...pts.map(p => p[0]))],
      [Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[1]))]];
  };
  const PAD_X = 24, PAD_TOP = 22, PAD_BOT = 44;
  // the canvas height follows the plate and the width only (measured at the
  // default 18 degree turn), so dragging the tilt never moves the controls below
  const REF = (18 * Math.PI) / 180, rc = Math.cos(REF), rs = Math.sin(REF);
  const [rbx, rby] = bounds((x, y, z) => {
    const dx = x - cx, dy = y - cy;
    return [dx * rc - dy * rs, (dx * rs + dy * rc) * FY - z * FZ];
  });
  const fitH = Math.round(Math.min(380, Math.max(200,
    (rby[1] - rby[0]) * ((w - 2 * PAD_X) / (rbx[1] - rbx[0] || 1)) + PAD_TOP + PAD_BOT)));
  const [bx, by] = bounds(proj);
  const spanX = bx[1] - bx[0] || 1, spanY = by[1] - by[0] || 1;
  if (Math.abs(isoCanvas.clientHeight - fitH) > 1) isoCanvas.style.height = `${fitH}px`;
  const h = isoCanvas.clientHeight || fitH;
  const dpr = window.devicePixelRatio || 1;
  isoCanvas.width = Math.round(w * dpr); isoCanvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const scale = Math.min((w - 2 * PAD_X) / spanX, (h - PAD_TOP - PAD_BOT) / spanY);
  const ox = w / 2 - (bx[0] + bx[1]) / 2 * scale;
  const oy = PAD_TOP + (h - PAD_TOP - PAD_BOT) / 2 - (by[0] + by[1]) / 2 * scale;
  const P = (x, y, z) => { const p = proj(x, y, z); return [ox + p[0] * scale, oy + p[1] * scale]; };

  const paper = cssVar('--paper') || '#f4f1ea';
  const ink = cssVar('--ink') || '#1b2430';
  const line = cssVar('--line') || '#d8d2c4';
  const accent = cssVar('--accent') || '#b4651f';
  const accentInk = cssVar('--accent-ink') || '#8f4f14';
  const edge = cssVar('--line-strong') || line;
  // on the dark theme the slab is lifted well above the stage so it never sinks into it
  const dark = document.documentElement.dataset.theme === 'dark';
  const face = shade(paper, dark ? 30 : 6);

  // soft contact shadow under the slab
  const base = c.map(([x, y]) => P(x, y, 0));
  ctx.save();
  ctx.translate(6, 8);
  ctx.beginPath(); ctx.moveTo(...base[0]); for (let i = 1; i < 4; i++) ctx.lineTo(...base[i]); ctx.closePath();
  ctx.fillStyle = dark ? 'rgba(0,0,0,0.45)' : 'rgba(0,0,0,0.10)'; ctx.fill();
  ctx.restore();

  // side walls that face the camera, shaded by how far they turn from the light
  const top = c.map(([x, y]) => P(x, y, t));
  const normals = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  normals.forEach(([nx, ny], i) => {
    const [rx, ry] = [nx * cos - ny * sin, nx * sin + ny * cos];
    if (ry <= 0.001) return;
    const j = (i + 1) % 4;
    ctx.beginPath();
    ctx.moveTo(...top[i]); ctx.lineTo(...top[j]); ctx.lineTo(...base[j]); ctx.lineTo(...base[i]); ctx.closePath();
    ctx.fillStyle = shade(face, rx > 0 ? -34 : -18); ctx.fill();
    ctx.strokeStyle = edge; ctx.lineWidth = 0.8; ctx.stroke();
  });

  // top face
  ctx.beginPath();
  ctx.moveTo(...top[0]); for (let i = 1; i < 4; i++) ctx.lineTo(...top[i]);
  ctx.closePath();
  ctx.fillStyle = face; ctx.fill();
  ctx.strokeStyle = edge; ctx.lineWidth = 1; ctx.stroke();

  // faint row/column guides on the plate face
  ctx.strokeStyle = line; ctx.globalAlpha = 0.55; ctx.lineWidth = 0.6;
  for (let i = 1; i < lastLayout.cols; i++) {
    const x = spec.marginMm + i * spec.interCellPitchMm - spec.interCellPitchMm / 2;
    ctx.beginPath(); ctx.moveTo(...P(x, spec.marginMm * 0.55, t)); ctx.lineTo(...P(x, H - spec.marginMm * 0.55, t)); ctx.stroke();
  }
  for (let i = 1; i < lastLayout.nRows; i++) {
    const y = spec.marginMm + i * spec.linePitchMm - spec.linePitchMm / 2;
    ctx.beginPath(); ctx.moveTo(...P(spec.marginMm * 0.55, y, t)); ctx.lineTo(...P(W - spec.marginMm * 0.55, y, t)); ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // mounting drill guides as dark inset rings
  for (const hole of lastLayout.holes) {
    const [hx, hy] = P(hole.x, hole.y, t);
    const hr = (spec.mountHoleDiameterMm / 2) * scale;
    ctx.beginPath(); ctx.ellipse(hx, hy, hr, hr * FY, 0, 0, Math.PI * 2);
    ctx.fillStyle = dark ? '#05080c' : ink; ctx.fill();
    ctx.beginPath(); ctx.ellipse(hx, hy + hr * FY * 0.18, hr * 0.62, hr * 0.62 * FY, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#000'; ctx.fill();
  }

  // relief dots, far to near, as shaded dome caps
  const depth = d => (d.x - cx) * sin + (d.y - cy) * cos;
  const sorted = [...lastLayout.dots].sort((a, b) => depth(a) - depth(b));
  isoHits = [];
  const rr = r * scale;
  const lift = dh * FZ * scale;
  for (const d of sorted) {
    const [bxp, byp] = P(d.x, d.y, t);
    const px = bxp, py = byp - lift * 0.5;
    const ry = rr * FY + lift * 0.5;
    // contact shadow on the plate, thrown away from the upper-left light
    ctx.beginPath(); ctx.ellipse(bxp + rr * 0.28, byp + rr * 0.22, rr * 1.06, rr * FY * 1.06, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.2)'; ctx.fill();
    // dome: radial gradient offset toward the light (upper-left)
    const g = ctx.createRadialGradient(px - rr * 0.38, py - ry * 0.5, rr * 0.12, px, py, rr * 1.2);
    g.addColorStop(0, '#fff2df');
    g.addColorStop(0.45, accent);
    g.addColorStop(1, accentInk);
    ctx.beginPath(); ctx.ellipse(px, py, rr, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.32)'; ctx.lineWidth = Math.min(1, Math.max(0.5, rr * 0.18)); ctx.stroke();
    // specular fleck
    ctx.beginPath(); ctx.ellipse(px - rr * 0.36, py - ry * 0.42, rr * 0.22, ry * 0.15, -0.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.fill();
    isoHits.push({ sx: px, sy: py, rr: Math.max(rr, 6), r: d.cell.row, c: d.cell.col });
  }
  ctx.fillStyle = cssVar('--ink-2');
  ctx.font = '600 12px ui-monospace, Menlo, monospace';
  ctx.textAlign = 'center';
  const size = `${W.toFixed(0)} × ${H.toFixed(0)} mm`;
  const full = `${size} · ${lastLayout.dots.length} raised dots · ${meshTris()} triangles`;
  ctx.fillText(ctx.measureText(full).width <= w - 24 ? full : `${size} · ${lastLayout.dots.length} raised dots`, w / 2, h - 16);
}

function meshTris() { return lastMesh ? lastMesh.triangleCount : 0; }

function shade(hex, amt) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const f = v => Math.max(0, Math.min(255, v + amt));
  const r = f(n >> 16), g = f((n >> 8) & 0xff), b = f(n & 0xff);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

// 3D interaction: drag to tilt + hover to inspect nearest dome. The drag
// always ends on cancel, capture loss or window blur so an interrupted touch
// cannot leave the canvas stuck in dragging mode.
let dragging = false, dragX = 0, dragPointerId = null;
function endIsoDrag(e) {
  if (!dragging) return;
  if (e?.pointerId != null && dragPointerId != null && e.pointerId !== dragPointerId) return;
  dragging = false;
  dragPointerId = null;
}
isoCanvas.addEventListener('pointerdown', e => {
  if (dragging) return;
  dragging = true;
  dragX = e.clientX;
  dragPointerId = e.pointerId;
  try { isoCanvas.setPointerCapture(e.pointerId); } catch { /* synthetic pointers */ }
});
isoCanvas.addEventListener('pointerup', endIsoDrag);
isoCanvas.addEventListener('pointercancel', endIsoDrag);
isoCanvas.addEventListener('lostpointercapture', endIsoDrag);
window.addEventListener('blur', () => endIsoDrag());
isoCanvas.addEventListener('pointermove', e => {
  if (dragging) {
    if (dragPointerId != null && e.pointerId !== dragPointerId) return;
    state.tilt = Math.max(-60, Math.min(60, state.tilt + (e.clientX - dragX) * 0.4));
    dragX = e.clientX;
    $('tilt').value = String(Math.round(state.tilt));
    $('tiltOut').textContent = `${Math.round(state.tilt)}°`;
    drawIso();
    return;
  }
  const rect = isoCanvas.getBoundingClientRect();
  const mx = e.clientX - rect.left, my = e.clientY - rect.top;
  let best = null, bd = 1e9;
  for (const h of isoHits) {
    const dd = (h.sx - mx) ** 2 + (h.sy - my) ** 2;
    if (dd < bd && dd < (h.rr * 2.2) ** 2) { bd = dd; best = h; }
  }
  if (best) inspect(best.r, best.c);
});
window.addEventListener('resize', () => { if (state.view3d) drawIso(); });

// ------------------------------- exports -----------------------------------

function download(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 400);
  flash(`saved ${name}`);
}

$('dlStl').addEventListener('click', () => {
  const stl = toSTL(lastMesh, 'braillecraft-plaque');
  download('braillecraft-plaque.stl', new Blob([stl], { type: 'model/stl' }));
});
$('dlSvg').addEventListener('click', () => {
  download('braillecraft-blueprint.svg', new Blob([toSVG(lastLayout, { caption: currentCaption() })], { type: 'image/svg+xml' }));
});
$('copyBraille').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(lastResult.unicode);
    flash('braille copied to clipboard');
  } catch {
    flash('copy blocked by the browser');
  }
});
$('shareLink').addEventListener('click', async () => {
  const url = location.href.split('#')[0] + encodeHash({ ...state, kit: packKit(state.kit) });
  try {
    await navigator.clipboard.writeText(url);
    flash('share link copied');
  } catch {
    location.hash = encodeHash({ ...state, kit: packKit(state.kit) });
    flash('hash updated, copy the address bar');
  }
});
function flash(msg) { $('copied').textContent = msg; setTimeout(() => { if ($('copied').textContent === msg) $('copied').textContent = ''; }, 2600); }

// ------------------------------- inputs ------------------------------------

$('judgeDemo').addEventListener('click', () => {
  const preset = presetById('grade2-showcase');
  state.preset = preset.id;
  state.grade = preset.grade;
  $('srcText').value = preset.text;
  markGrade();
  markPresets();
  selectTab('studio');
  rerun();
  setView(false);
});

$('srcText').addEventListener('input', () => {
  state.preset = null;
  markPresets();
  rerun();
});
$('grade1').addEventListener('click', () => { state.grade = 1; state.preset = null; markGrade(); rerun(); });
$('grade2').addEventListener('click', () => { state.grade = 2; state.preset = null; markGrade(); rerun(); });
function markGrade() {
  $('grade1').setAttribute('aria-pressed', String(state.grade === 1));
  $('grade2').setAttribute('aria-pressed', String(state.grade === 2));
}
$('maxCols').addEventListener('change', () => {
  const v = Math.max(4, Math.min(40, Math.round(Number($('maxCols').value) || 24)));
  $('maxCols').value = String(v);
  state.maxCols = v; rerun(); renderKitOutputs();
});

// preset chips
const chipEls = new Map();
for (const p of PRESETS) {
  const b = document.createElement('button');
  // The showcase chip carries its saving, measured by the encoder rather than
  // written into the preset, so the Grade 2 win is legible before it is clicked.
  const pct = p.showcase ? encode(p.text, { grade: p.grade }).stats.savingPct : null;
  b.className = 'chip';
  b.textContent = pct === null ? p.title : `${p.title} (${pct}% fewer cells than Grade 1)`;
  b.title = p.note; b.setAttribute('aria-pressed', 'false');
  b.addEventListener('click', () => {
    state.preset = p.id; state.text = p.text; state.grade = p.grade;
    $('srcText').value = p.text; markGrade(); markPresets();
    $('presetNote').textContent = p.note;
    rerun();
  });
  chipEls.set(p.id, b);
  $('presetChips').appendChild(b);
}
function markPresets() {
  for (const [id, b] of chipEls) b.setAttribute('aria-pressed', String(id === state.preset));
  const p = presetById(state.preset);
  $('presetNote').textContent = p ? p.note : '';
}

// ------------------------------- trainer ------------------------------------

let session = new PerkinsSession(state.lesson);
const pressedKeys = new Set();

function renderLessonList() {
  $('lessonList').textContent = '';
  for (const l of LESSONS) {
    const b = document.createElement('button');
    b.className = 'chip';
    b.textContent = l.title.replace(/^Lesson \d+: /, '');
    b.title = l.blurb;
    b.setAttribute('aria-pressed', String(l.id === state.lesson));
    b.addEventListener('click', () => { state.lesson = l.id; startLesson(); syncHash(); });
    $('lessonList').appendChild(b);
  }
}

function startLesson() {
  session = new PerkinsSession(state.lesson);
  pressedKeys.clear();
  renderLessonList();
  $('lessonBlurb').textContent = session.lesson.blurb;
  $('trainerLog').textContent = '';
  showPrompt();
}

function showPrompt() {
  if (session.done) {
    const s = session.stats();
    $('promptText').textContent = 'Done';
    $('promptLabel').textContent = 'Lesson complete';
    $('promptBraille').textContent = '';
    $('promptHint').textContent = `${s.accuracy}% accuracy · ${s.cpm} cells/min · best streak ${s.bestStreak}`;
    $('lessonProgress').style.width = '100%';
    return;
  }
  const item = session.item;
  $('promptLabel').textContent = `Item ${session.itemIndex + 1} of ${session.lesson.items.length} · cell ${session.cellIndex + 1} of ${item.cells.length}`;
  $('promptText').textContent = item.prompt;
  $('promptBraille').textContent = item.cells.map(maskToUnicode).join('');
  $('promptHint').textContent = item.hint;
  const p = session.progress();
  $('lessonProgress').style.width = `${(p.doneCells / p.totalCells) * 100}%`;
  renderTrainerStats();
}

function renderTrainerStats() {
  const s = session.stats();
  $('tAcc').textContent = `${s.accuracy}%`;
  $('tCpm').textContent = s.cpm;
  $('tWpm').textContent = s.wpm;
  $('tStreak').textContent = s.streak;
}

function drawPad() {
  for (const el of $('cellgrid').querySelectorAll('.cg')) {
    el.classList.toggle('on', pressedKeys.has(Number(el.dataset.g)));
  }
}

function commitChord(space = false) {
  if (session.done) return;
  const r = session.commit({ space });
  if (!r) return;
  const li = document.createElement('li');
  li.textContent = maskToUnicode(r.mask);
  li.className = r.ok ? 'ok' : 'miss';
  li.title = r.ok ? 'correct' : `expected ${maskToUnicode(r.expected)}`;
  $('trainerLog').prepend(li);
  while ($('trainerLog').children.length > 24) $('trainerLog').lastChild.remove();
  const st = $('cellstate');
  if (r.ok) {
    st.textContent = session.done ? 'lesson complete' : 'embossed · correct';
    st.className = 'cellstate good';
    sound()?.good();
    if (session.done) sound()?.finish();
  } else {
    const keys = maskToChordKeys(r.expected).map(k => k.toUpperCase()).join(' + ') || 'Space';
    st.textContent = `miss · expected ${keys}`;
    st.className = 'cellstate bad';
    sound()?.bad();
  }
  $('cellchar').textContent = maskToUnicode(r.mask);
  drawPad();
  showPrompt();
  renderTrainerStats();
}

function pressDot(dot) {
  pressedKeys.add(dot);
  session.press(DOT_TO_KEY[dot]);
  drawPad();
  sound()?.click();
}
function releaseDot(dot) {
  pressedKeys.delete(dot);
  session.release(DOT_TO_KEY[dot]);
  drawPad();
  if (pressedKeys.size === 0) commitChord();
}

document.addEventListener('keydown', e => {
  if ($('panel-trainer').hidden) return;
  const tag = e.target.tagName;
  if (tag === 'TEXTAREA' || tag === 'INPUT') return;
  if (e.repeat) return;
  const dot = KEY_TO_DOT[e.key.toLowerCase()];
  if (dot) { e.preventDefault(); pressDot(dot); }
  else if (e.key === ' ' && tag !== 'BUTTON') { e.preventDefault(); commitChord(true); }
});
document.addEventListener('keyup', e => {
  if ($('panel-trainer').hidden) return;
  const dot = KEY_TO_DOT[e.key.toLowerCase()];
  if (dot) releaseDot(dot);
});

for (const b of document.querySelectorAll('.keycap[data-key]')) {
  const key = b.dataset.key;
  const dot = KEY_TO_DOT[key];
  b.addEventListener('pointerdown', e => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch { /* synthetic pointers */ } b.classList.add('held'); pressDot(dot); });
  // keyboard activation (Enter/Space on a focused keycap) fires click with
  // detail 0; pointer clicks report detail >= 1 and already ran press/release
  b.addEventListener('click', e => { if (e.detail === 0) { pressDot(dot); releaseDot(dot); } });
  const up = e => { if (b.classList.contains('held')) { b.classList.remove('held'); releaseDot(dot); } };
  b.addEventListener('pointerup', up);
  b.addEventListener('pointercancel', up);
  b.addEventListener('contextmenu', e => e.preventDefault());
}
$('spaceBtn').addEventListener('click', () => commitChord(true));
$('restartLesson').addEventListener('click', startLesson);
$('skipItem').addEventListener('click', () => {
  if (session.done) return;
  session.itemIndex++; session.cellIndex = 0;
  showPrompt(); renderTrainerStats();
});


// ------------------------------ community kit -------------------------------

let kitBuilt = null;
let kitBed = null;

function kitFlash(msg) {
  const el = $('kitStatus');
  el.textContent = msg;
  setTimeout(() => { if (el.textContent === msg) el.textContent = ''; }, 2600);
}

function rebuildKit() {
  kitBuilt = buildKit(state.kit, { maxCols: state.maxCols });
  kitBed = packBed(kitBuilt.signs);
}

function renderKitPacks() {
  $('kitPacks').textContent = '';
  for (const pk of KIT_PACKS) {
    const b = document.createElement('button');
    b.className = 'chip';
    b.textContent = pk.title;
    b.setAttribute('aria-pressed', String(state.kit.pack === pk.id));
    b.addEventListener('click', () => {
      const roles = state.kit.roles;
      state.kit = kitFromPack(pk.id, state.kit.grade);
      state.kit.roles = roles;
      renderKitAll();
      syncHash();
    });
    $('kitPacks').appendChild(b);
  }
  $('kitG1').setAttribute('aria-pressed', String(state.kit.grade === 1));
  $('kitG2').setAttribute('aria-pressed', String(state.kit.grade === 2));
}

// The sign list holds live inputs, so it is rebuilt only when signs are
// added, removed or replaced; typing updates outputs in place.
function renderKitList() {
  const ol = $('kitSigns');
  ol.textContent = '';
  state.kit.items.forEach((item, i) => {
    const li = document.createElement('li');
    li.className = 'kit-sign';
    const br = document.createElement('span');
    br.className = 'kit-braille';
    br.setAttribute('aria-hidden', 'true');
    const txt = document.createElement('input');
    txt.type = 'text';
    txt.maxLength = 48;
    txt.value = item.text;
    txt.setAttribute('aria-label', `Sign ${i + 1} text`);
    txt.addEventListener('input', () => {
      const v = cleanSignText(txt.value);
      if (!v) return;
      item.text = v;
      state.kit.pack = null;
      renderKitOutputs();
      syncHash();
    });
    const qty = document.createElement('input');
    qty.type = 'number';
    qty.min = '1';
    qty.max = String(MAX_QTY);
    qty.value = String(item.qty);
    qty.className = 'kit-qty';
    qty.setAttribute('aria-label', `Sign ${i + 1} copies`);
    qty.addEventListener('change', () => {
      item.qty = clampQty(qty.value);
      qty.value = String(item.qty);
      renderKitOutputs();
      syncHash();
    });
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'icon-btn kit-rm';
    rm.setAttribute('aria-label', `Remove ${item.text}`);
    rm.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>';
    rm.addEventListener('click', () => {
      state.kit.items.splice(i, 1);
      state.kit.pack = null;
      renderKitAll();
      syncHash();
      ($('kitSigns').querySelectorAll('input[type="text"]')[Math.min(i, state.kit.items.length - 1)] || $('kitNew')).focus();
    });
    li.append(txt, qty, rm, br);
    ol.appendChild(li);
  });
  $('kitNew').disabled = state.kit.items.length >= MAX_SIGNS;
}

function renderKitOutputs() {
  rebuildKit();
  const t = kitBuilt.totals;
  $('kPlates').textContent = t.plates;
  $('kDots').textContent = t.dots;
  $('kGrams').textContent = `${t.grams} g`;
  $('kBed').textContent = kitBed.placements.length ? `${Math.round(kitBed.width)}×${Math.round(kitBed.depth)}` : '0';
  $('kBed').classList.toggle('warn', !kitBed.fitsBed);
  const brs = $('kitSigns').querySelectorAll('.kit-braille');
  kitBuilt.signs.forEach((sg, i) => { if (brs[i]) brs[i].textContent = sg.unicode; });
  $('handoffPre').textContent = handoffLines(state.kit, kitBuilt, kitBed).join('\n');
  for (const r of ROLES) {
    const el = $(`role-${r}`);
    if (document.activeElement !== el) el.value = state.kit.roles[r] || '';
  }
  for (const b of $('kitPacks').querySelectorAll('.chip')) {
    b.setAttribute('aria-pressed', String(KIT_PACKS.find(p => p.title === b.textContent)?.id === state.kit.pack));
  }
  const empty = kitBuilt.signs.length === 0;
  for (const id of ['kitStl', 'kitSvg', 'kitJson', 'kitCopy', 'kitPrint']) $(id).disabled = empty;
  renderStudyCards();
}

function renderKitAll() {
  renderKitPacks();
  renderKitList();
  renderKitOutputs();
}

function cellDots(mask, cls = 'dcell') {
  const c = document.createElement('span');
  c.className = cls;
  for (const dn of [1, 4, 2, 5, 3, 6]) {
    const i = document.createElement('i');
    if (mask & (1 << (dn - 1))) i.className = 'on';
    c.appendChild(i);
  }
  return c;
}

function renderStudyCards() {
  const grid = $('studyGrid');
  grid.textContent = '';
  const cards = studyCards(state.kit);
  if (!cards.length) {
    const p = document.createElement('p');
    p.className = 'insp-idle';
    p.textContent = 'Add a sign with a word of two or more letters to get study cards.';
    grid.appendChild(p);
    return;
  }
  cards.forEach((card, idx) => {
    const art = document.createElement('article');
    art.className = 'study-card';
    const cells = document.createElement('div');
    cells.className = 'study-cells';
    cells.setAttribute('role', 'img');
    cells.setAttribute('aria-label', `Braille card ${idx + 1}: ${card.cells.map(c => `dots ${c.dots.join(' ')}`).join(', ')}`);
    for (const c of card.cells) cells.appendChild(cellDots(c.mask));
    const form = document.createElement('form');
    form.className = 'study-form';
    const input = document.createElement('input');
    input.type = 'text';
    input.autocomplete = 'off';
    input.placeholder = 'What does it say?';
    input.setAttribute('aria-label', `Answer for card ${idx + 1}`);
    const btn = document.createElement('button');
    btn.className = 'btn';
    btn.type = 'submit';
    btn.textContent = 'Check';
    const show = document.createElement('button');
    show.className = 'btn ghost-btn';
    show.type = 'button';
    show.textContent = 'Show';
    const res = document.createElement('p');
    res.className = 'study-res';
    res.setAttribute('role', 'status');
    const reveal = (ok) => {
      res.className = `study-res ${ok ? 'good' : 'shown'}`;
      res.textContent = `${ok ? 'Correct. ' : ''}${card.word} · ${card.rules.join(', ')}${card.saved ? ` · saves ${card.saved} cell${card.saved > 1 ? 's' : ''}` : ''}`;
    };
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (checkAnswer(card, input.value)) reveal(true);
      else { res.className = 'study-res bad'; res.textContent = input.value.trim() ? 'Not yet. Count the dots in each cell again.' : 'Type the word first.'; }
    });
    show.addEventListener('click', () => reveal(false));
    form.append(input, btn, show);
    const ans = document.createElement('p');
    ans.className = 'study-print-answer';
    ans.textContent = card.word;
    art.append(cells, form, res, ans);
    grid.appendChild(art);
  });
}

$('kitG1').addEventListener('click', () => { state.kit.grade = 1; renderKitPacks(); renderKitOutputs(); syncHash(); });
$('kitG2').addEventListener('click', () => { state.kit.grade = 2; renderKitPacks(); renderKitOutputs(); syncHash(); });
$('kitAdd').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = cleanSignText($('kitNew').value);
  if (!v) { kitFlash('type the sign text first'); $('kitNew').focus(); return; }
  if (state.kit.items.length >= MAX_SIGNS) { kitFlash(`a kit holds up to ${MAX_SIGNS} signs`); return; }
  state.kit.items.push({ text: v, qty: 1 });
  state.kit.pack = null;
  $('kitNew').value = '';
  renderKitAll();
  syncHash();
  $('kitNew').focus();
});
for (const r of ROLES) {
  $(`role-${r}`).addEventListener('input', (e) => {
    const v = cleanRole(e.target.value);
    if (v) state.kit.roles[r] = v; else delete state.kit.roles[r];
    $('handoffPre').textContent = handoffLines(state.kit, kitBuilt, kitBed).join('\n');
    syncHash();
  });
}
$('kitStl').addEventListener('click', () => {
  const m = batchMesh(kitBuilt.signs, kitBed);
  download('braillecraft-kit-batch.stl', new Blob([toSTL(m, 'braillecraft-kit')], { type: 'model/stl' }));
  kitFlash(`saved ${kitBed.placements.length} plates in one STL`);
});
$('kitSvg').addEventListener('click', () => {
  download('braillecraft-kit-sheet.svg', new Blob([kitSheetSVG(kitBuilt.signs)], { type: 'image/svg+xml' }));
  kitFlash('saved the kit sheet');
});
$('kitJson').addEventListener('click', () => {
  download('braillecraft-kit.json', new Blob([JSON.stringify(kitJSON(state.kit, kitBuilt, kitBed), null, 2)], { type: 'application/json' }));
  kitFlash('saved the kit as JSON');
});
$('kitCopy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('handoffPre').textContent);
    kitFlash('handoff sheet copied');
  } catch {
    kitFlash('copy blocked by the browser');
  }
});
function printMode(cls) {
  document.body.classList.add(cls);
  window.print();
}
window.addEventListener('afterprint', () => document.body.classList.remove('print-handoff', 'print-cards'));
$('kitPrint').addEventListener('click', () => printMode('print-handoff'));
$('printCards').addEventListener('click', () => printMode('print-cards'));
$('kitShare').addEventListener('click', async () => {
  const url = location.href.split('#')[0] + encodeHash({ ...state, tab: 'kit', kit: packKit(state.kit) });
  try {
    await navigator.clipboard.writeText(url);
    kitFlash('kit link copied');
  } catch {
    history.replaceState(null, '', url);
    kitFlash('link updated, copy the address bar');
  }
});

// -------------------------------- how it works -------------------------------

function renderHow() {
  const cells = $('howCells');
  cells.textContent = '';
  const numbered = document.createElement('figure');
  numbered.className = 'how-cell';
  const big = cellDots(0x3f, 'dcell dcell-lg numbered');
  big.querySelectorAll('i').forEach((i, k) => { i.textContent = String([1, 4, 2, 5, 3, 6][k]); });
  const cap0 = document.createElement('figcaption');
  cap0.textContent = 'Dot numbers';
  numbered.append(big, cap0);
  cells.appendChild(numbered);
  for (const ch of ['a', 'b', 'c', 'l']) {
    const fig = document.createElement('figure');
    fig.className = 'how-cell';
    fig.append(cellDots(encode(ch, { grade: 1 }).cells[0], 'dcell dcell-lg'));
    const cap = document.createElement('figcaption');
    cap.textContent = ch;
    fig.appendChild(cap);
    cells.appendChild(fig);
  }

  const tb = $('howContractions').querySelector('tbody');
  tb.textContent = '';
  for (const w of ['and', 'the', 'for', 'with', 'library', 'restroom', 'station']) {
    const g1 = encode(w, { grade: 1 });
    const g2 = encode(w, { grade: 2 });
    const rules = [...new Set(g2.tokens.map(t => RULE_LABELS[t.rule] || t.rule))].join(', ');
    const tr = document.createElement('tr');
    for (const v of [w, `${g1.unicode} (${g1.cells.length})`, `${g2.unicode} (${g2.cells.length})`, rules]) {
      const td = document.createElement('td');
      td.textContent = v;
      tr.appendChild(td);
    }
    tb.appendChild(tr);
  }

  const ind = $('howIndicators');
  ind.textContent = '';
  for (const [mask, name, what] of [
    [CAP, 'Capital, dot 6', 'the next letter is uppercase; two in a row capitalize the whole word'],
    [NUM, 'Numeric, dots 3 4 5 6', 'the letters a to j that follow read as the digits 1 to 0'],
    [G1, 'Grade 1, dots 5 6', 'the next cell is a plain letter, not a contraction']
  ]) {
    const dt = document.createElement('dt');
    dt.append(cellDots(mask), document.createTextNode(name));
    const dd = document.createElement('dd');
    dd.textContent = what;
    ind.append(dt, dd);
  }

  const sp = $('howSpecs');
  sp.textContent = '';
  for (const [k, v] of [
    ['Dot base diameter', `${ADA.dotBaseMm} mm`], ['Dot height', `${ADA.dotHeightMm} mm`],
    ['Dot to dot in a cell', `${ADA.intraCellPitchMm} mm`], ['Cell to cell', `${ADA.interCellPitchMm} mm`],
    ['Line to line', `${ADA.linePitchMm} mm`], ['Plate thickness', `${ADA.plateThicknessMm} mm`],
    ['Mounting drill guides', `${ADA.mountHoleDiameterMm} mm, ${ADA.mountHoleInsetMm} mm in from each edge; SVG guides only, drill after printing`],
    ['Standard', ADA.specName.replace(/ s(\d)/, ' §$1')]
  ]) {
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    sp.append(dt, dd);
  }
}

const howDialog = $('howDialog');
$('howOpen').addEventListener('click', () => {
  if (typeof howDialog.showModal === 'function') howDialog.showModal();
  else howDialog.setAttribute('open', '');
});
$('howClose').addEventListener('click', () => howDialog.close());
howDialog.addEventListener('click', (e) => { if (e.target === howDialog) howDialog.close(); });

// --------------------------------- tests ------------------------------------

$('runTests').addEventListener('click', () => {
  const { results, passed, total, allPass } = runSelfTests();
  const sum = $('testSummary');
  sum.textContent = `${passed} of ${total} checks passed${allPass ? ', all invariants hold' : ''}`;
  sum.className = `test-summary ${allPass ? 'good' : 'bad'}`;
  const list = $('testResults');
  list.textContent = '';
  for (const r of results) {
    const li = document.createElement('li');
    li.className = r.pass ? 'pass' : 'fail';
    const badge = document.createElement('span');
    badge.className = 'tt-badge'; badge.textContent = r.pass ? 'PASS' : 'FAIL';
    const name = document.createElement('span'); name.textContent = r.name;
    const det = document.createElement('span'); det.className = 'tt-detail'; det.textContent = r.detail || '';
    li.append(badge, name, det);
    list.appendChild(li);
  }
});

// --------------------------- state & bootstrap ------------------------------

let hashTimer = null;
function syncHash() {
  clearTimeout(hashTimer);
  hashTimer = setTimeout(() => {
    history.replaceState(null, '', encodeHash({ ...state, kit: packKit(state.kit) }));
  }, 180);
}

function bootstrap() {
  const h = decodeHash(location.hash);
  if (h.text !== undefined) {
    state.text = h.text;
    state.preset = null; // a linked text only keeps a preset the link names
  }
  if (h.grade) state.grade = h.grade;
  if (h.maxCols) state.maxCols = h.maxCols;
  if (h.preset) state.preset = h.preset;
  if (h.lesson) state.lesson = h.lesson;
  if (h.muted) state.muted = h.muted;
  if (h.theme) state.theme = h.theme;
  if (h.kit) {
    const k = normalizeKit(h.kit);
    if (k.items.length) state.kit = k;
  }

  if (!state.theme) {
    state.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  applyTheme(state.theme);
  $('muteToggle').setAttribute('aria-pressed', String(state.muted));
  $('srcText').value = state.text;
  $('maxCols').value = String(state.maxCols);
  markGrade(); markPresets();
  startLesson();
  rerun();
  renderKitAll();
  renderHow();
  selectTab(h.tab || 'studio');
}
bootstrap();
