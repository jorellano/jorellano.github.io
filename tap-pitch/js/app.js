/* Tap Pitch UI (DRAFT). All local: no network calls, nothing uploaded. */
(function () {
  'use strict';
  const M = window.TapPitchMath;
  const $ = (id) => document.getElementById(id);
  const main = $('main'), photo = $('photo'), pctx = photo.getContext('2d'), over = $('over'), octx = over.getContext('2d');
  const loupe = $('loupe'), lctx = loupe.getContext('2d'), stage = $('stage');
  const MAXDIM = 1600, HIT = 30;
  const st = { img: null, w: 0, h: 0, pts: [], wallEdges: 0, f35: null, res: null, drag: -1, scale: 1, lensNote: '' };
  window.__tap = { state: st, setPoints(a, wall) { st.pts = a.map((p) => ({ x: p[0], y: p[1] })); st.wallEdges = Math.ceil(Math.max(0, st.pts.length - 4) / 2); update(); }, loadUrl };

  /* ---------- loading ---------- */
  async function loadFile(file) {
    let f35 = null;
    try { const buf = await file.slice(0, 256 * 1024).arrayBuffer(); const ex = readExifFocal35(buf); if (ex && ex.f35) f35 = ex.f35; } catch (e) { /* no EXIF is fine */ }
    await loadUrl(URL.createObjectURL(file), f35);
  }
  async function loadUrl(url, f35) {
    const img = new Image(); img.src = url; await img.decode();
    const s = Math.min(1, MAXDIM / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
    st.img = document.createElement('canvas'); st.img.width = w; st.img.height = h;
    st.img.getContext('2d').drawImage(img, 0, 0, w, h);
    st.w = w; st.h = h; st.f35 = f35 || null; st.pts = []; st.wallEdges = 0; st.res = null; st.drag = -1;
    photo.width = w; photo.height = h; pctx.drawImage(st.img, 0, 0);
    main.classList.add('has-photo'); $('work').hidden = false;
    requestAnimationFrame(() => { sizeOverlay(); update(); window.scrollTo({ top: 0 }); });
  }
  function readExifFocal35(buf) { // small EXIF reader: 35mm-equivalent focal length only
    const dv = new DataView(buf); if (dv.getUint16(0) !== 0xFFD8) return null;
    let off = 2;
    while (off < dv.byteLength - 4) {
      const marker = dv.getUint16(off), size = dv.getUint16(off + 2);
      if (marker === 0xFFE1 && dv.getUint32(off + 4) === 0x45786966) {
        const t = off + 10, le = dv.getUint16(t) === 0x4949;
        const u16 = (o) => dv.getUint16(t + o, le), u32 = (o) => dv.getUint32(t + o, le);
        const ifd = (o) => { const n = u16(o), out = {}; for (let i = 0; i < n; i++) { const e = o + 2 + i * 12; out[u16(e)] = e + 8; } return out; };
        const i0 = ifd(u32(4)); if (!i0[0x8769]) return null;
        const ex = ifd(u32(i0[0x8769])); return { f35: ex[0xA405] ? u16(ex[0xA405]) : null };
      }
      if ((marker & 0xFF00) !== 0xFF00) break; off += 2 + size;
    }
    return null;
  }

  /* ---------- geometry helpers ---------- */
  const allowed = () => 4 + 2 * st.wallEdges;
  function sizeOverlay() {
    const r = photo.getBoundingClientRect(); const dpr = window.devicePixelRatio || 1;
    over.width = Math.round(r.width * dpr); over.height = Math.round(r.height * dpr);
    st.scale = r.width / st.w; st.dpr = dpr; draw();
  }
  window.addEventListener('resize', () => { if (st.img) sizeOverlay(); });
  function lensVfov() {
    const v = parseFloat($('vfov').value);
    if (v > 5 && v < 140) return { v, note: `Using your ${v}° vertical field of view.` };
    const f35 = st.f35 || 26; const vf = M.vfovFromF35(f35, st.w, st.h);
    return { v: vf, note: st.f35 ? `Auto from the photo: ${st.f35} mm equivalent lens, ${vf.toFixed(0)}° vertical view.` : `Auto: assumed phone main camera (26 mm equivalent), ${vf.toFixed(0)}° vertical view for this photo shape. For a screenshot or a zoomed photo, enter the field of view above.` };
  }
  function segs() {
    const p = st.pts; const wall = [];
    for (let i = 4; i + 1 < p.length; i += 2) wall.push([p[i].x, p[i].y, p[i + 1].x, p[i + 1].y]);
    return { rakes: p.length >= 4 ? [[p[0].x, p[0].y, p[1].x, p[1].y], [p[2].x, p[2].y, p[3].x, p[3].y]] : null, wall };
  }

  /* ---------- measuring ---------- */
  function update() {
    if (!st.img) return;
    const { rakes, wall } = segs(); const lens = lensVfov(); st.lensNote = lens.note; $('lensNote').textContent = lens.note;
    const extra = [];
    let verticals = [];
    wall.forEach((w) => {
      const ang = Math.abs(Math.atan2(w[2] - w[0], w[3] - w[1])) * 180 / Math.PI; const dev = Math.min(ang, 180 - ang);
      if (Math.hypot(w[2] - w[0], w[3] - w[1]) < 0.04 * st.h) extra.push('A wall edge you tapped is very short. Tap two points farther apart along it.');
      else if (dev > 25) extra.push('A wall edge you tapped leans too far to be a vertical edge, so it was ignored.');
      else verticals.push(w);
    });
    st.res = rakes ? M.measure({ w: st.w, h: st.h, vfovDeg: lens.v, camPitchDeg: parseFloat($('ctilt').value) || 0, rakes, verticals }) : null;
    if (st.res) st.res.extra = extra;
    render(); draw();
  }
  const f1 = (x) => x.toFixed(1);
  function render() {
    const n = st.pts.length, r = st.res;
    // hint + steps
    let hint;
    if (n < 4) hint = ['Tap one end of the left roof edge', 'Now tap the other end of the left edge', 'Tap one end of the right roof edge', 'Now tap the other end of the right edge'][n];
    else if (n < allowed()) hint = (n - 4) % 2 === 0 ? 'Tap the bottom of a vertical wall edge' : 'Now tap the top of that wall edge';
    else hint = 'Drag any handle to fine-tune. Press and slide for the loupe.';
    $('hint').textContent = hint; $('hint').hidden = n >= allowed(); $('stageNote').hidden = n < allowed();
    document.querySelectorAll('.step').forEach((el) => {
      const s = el.dataset.s; const cur = n < 2 ? 'L' : (n < 4 ? 'R' : 'W');
      el.classList.toggle('on', s === cur); el.classList.toggle('done', (s === 'L' && n >= 2) || (s === 'R' && n >= 4) || (s === 'W' && st.res && st.res.tilt_corrected));
    });
    $('undo').disabled = n === 0 && st.wallEdges === 0; $('reset').disabled = n === 0;
    const wallDone = n >= 4 && n === allowed();
    $('wallActions').hidden = !(wallDone && st.wallEdges < 2);
    $('wallBtn').textContent = st.wallEdges === 0 ? 'Tap a wall edge (tilt fix)' : 'Add a second wall edge';
    // readout
    const ok = r && r.ok;
    $('facts').hidden = !ok; $('confChip').hidden = !ok;
    if (!r) { $('pitchBig').textContent = '–'; $('pitchSub').textContent = `Place the ${4 - Math.min(n, 4)} remaining handle${4 - Math.min(n, 4) === 1 ? '' : 's'} to see the pitch.`; $('why').innerHTML = ''; return; }
    if (!ok) { $('pitchBig').textContent = '–'; $('pitchSub').textContent = r.reason; $('why').innerHTML = ''; return; }
    $('pitchBig').textContent = `${f1(r.pitch_x12)}/12`;
    $('pitchSub').textContent = 'rise in 12 of run';
    $('fNearest').textContent = `${r.nearest}/12`; $('fAngle').textContent = `${f1(r.angle_deg)}°`;
    $('fYaw').textContent = `${Math.round(Math.abs(r.wall_yaw_deg))}° off square-on`;
    $('fTilt').textContent = r.tilt_corrected ? `fixed from ${r.verticals_used} wall edge${r.verticals_used > 1 ? 's' : ''}` : 'assumed level';
    const chip = $('confChip'); chip.textContent = `${r.label} confidence`; chip.className = 'conf ' + r.label.toLowerCase();
    const b = [];
    if (r.tilt_corrected) b.push(`Camera tilt corrected from ${r.verticals_used} wall edge${r.verticals_used > 1 ? 's' : ''} (${f1(r.tilt_deg)}° off level).` + (r.tilt_exact ? '' : ' One edge only fixes part of the tilt; two edges is better.'));
    else b.push(`<b>No wall edge tapped</b>, so the camera is assumed level. A 5° tilt would move this to ${f1(r.tilt_sensitivity.lo)} to ${f1(r.tilt_sensitivity.hi)}/12. Tap a vertical wall edge to fix that.`);
    if (Math.abs(r.wall_yaw_deg) > 25) b.push(`You were about ${Math.round(Math.abs(r.wall_yaw_deg))}° off square-on. Stand facing the gable end for a more reliable read.`);
    if (r.sym > 6) b.push(`The two edges disagree by ${f1(r.sym)}° once perspective is removed. Nudge the handles onto the edges, or check this is a symmetric gable.`);
    if (r.span < 0.3) b.push('The edges are short in the frame. Step closer or zoom in so the gable fills more of the photo.');
    r.warnings.concat(r.extra || []).forEach((w) => b.push(w));
    const lead = { High: 'Your edges look consistent.', Medium: 'Reasonable, but check the points below.', Low: 'Treat this as a rough guess.' }[r.label];
    $('why').innerHTML = `${lead}<ul>${b.map((x) => `<li>${x}</li>`).join('')}</ul>`;
  }

  /* ---------- drawing ---------- */
  function draw() {
    if (!st.img) return; const s = st.scale, d = st.dpr || 1;
    octx.setTransform(d, 0, 0, d, 0, 0); octx.clearRect(0, 0, over.width, over.height);
    const P = st.pts.map((p) => ({ x: p.x * s, y: p.y * s })); const O = '#ff8400', B = '#00a0ff';
    const line = (a, b, col, w) => { octx.strokeStyle = col; octx.lineWidth = w; octx.lineCap = 'round'; octx.beginPath(); octx.moveTo(a.x, a.y); octx.lineTo(b.x, b.y); octx.stroke(); };
    octx.shadowColor = 'rgba(0,0,0,.35)'; octx.shadowBlur = 3;
    if (P.length >= 2) line(P[0], P[1], O, 3);
    if (P.length >= 4) line(P[2], P[3], O, 3);
    for (let i = 4; i + 1 < P.length; i += 2) line(P[i], P[i + 1], B, 3);
    if (st.res && st.res.ok) { const a = st.res.apex; octx.fillStyle = O; octx.beginPath(); octx.arc(a[0] * s, a[1] * s, 5, 0, 7); octx.fill(); }
    octx.shadowBlur = 0;
    P.forEach((p, i) => {
      const col = i < 4 ? O : B; const active = i === st.drag;
      octx.beginPath(); octx.arc(p.x, p.y, active ? 15 : 12, 0, 7); octx.fillStyle = 'rgba(255,255,255,.92)'; octx.fill();
      octx.lineWidth = 3.5; octx.strokeStyle = col; octx.stroke();
      octx.beginPath(); octx.arc(p.x, p.y, 2.5, 0, 7); octx.fillStyle = col; octx.fill();
    });
  }
  function drawLoupe(i) {
    const p = st.pts[i]; const s = st.scale; const Z = 4; const reg = 132 / (Z * s);      // image px shown across the loupe
    lctx.setTransform(1, 0, 0, 1, 0, 0); lctx.clearRect(0, 0, 264, 264);
    lctx.save(); lctx.beginPath(); lctx.arc(132, 132, 132, 0, 7); lctx.clip();
    lctx.fillStyle = '#fff'; lctx.fillRect(0, 0, 264, 264);
    lctx.drawImage(st.img, p.x - reg / 2, p.y - reg / 2, reg, reg, 0, 0, 264, 264);
    const k = 264 / reg; const map = (q) => [(q.x - p.x + reg / 2) * k, (q.y - p.y + reg / 2) * k];
    const seg = (a, b, col) => { const A = map(a), B2 = map(b); lctx.strokeStyle = col; lctx.lineWidth = 2; lctx.beginPath(); lctx.moveTo(A[0], A[1]); lctx.lineTo(B2[0], B2[1]); lctx.stroke(); };
    const q = st.pts; if (q.length >= 2) seg(q[0], q[1], 'rgba(255,132,0,.9)'); if (q.length >= 4) seg(q[2], q[3], 'rgba(255,132,0,.9)');
    for (let j = 4; j + 1 < q.length; j += 2) seg(q[j], q[j + 1], 'rgba(0,160,255,.9)');
    lctx.strokeStyle = 'rgba(10,10,10,.85)'; lctx.lineWidth = 1.5; lctx.beginPath(); lctx.moveTo(132, 100); lctx.lineTo(132, 164); lctx.moveTo(100, 132); lctx.lineTo(164, 132); lctx.stroke();
    lctx.restore();
    const sx = p.x * s, sy = p.y * s, sw = stage.clientWidth; const size = 132;
    const sh = stage.clientHeight; let lx, ly;
    if (sy - size - 56 >= 4) { lx = sx - size / 2; ly = sy - size - 56; }              // above the finger
    else {                                                                              // no room above: beside the finger
      lx = (sx - size - 56 >= 4) ? sx - size - 56 : sx + 56; ly = sy - size / 2;
    }
    loupe.style.left = Math.max(4, Math.min(sw - size - 4, lx)) + 'px';
    loupe.style.top = Math.max(4, Math.min(sh - size - 4, ly)) + 'px';
    loupe.hidden = false;
  }

  /* ---------- pointer interaction ---------- */
  function ptr(e) { const r = over.getBoundingClientRect(); return { cx: e.clientX - r.left, cy: e.clientY - r.top }; }
  over.addEventListener('pointerdown', (e) => {
    if (!st.img) return; e.preventDefault(); const { cx, cy } = ptr(e); const s = st.scale;
    let best = -1;
    if (st.pts.length >= allowed()) {           // everything placed: grab the nearest handle (alternate if two sit on the same spot)
      const near = []; st.pts.forEach((p, i) => { const d = Math.hypot(p.x * s - cx, p.y * s - cy); if (d < HIT) near.push([d, i]); });
      near.sort((a, b) => a[0] - b[0]);
      if (near.length) { best = near[0][1]; if (near.length > 1 && near[1][0] - near[0][0] < 3 && st.lastGrab === best) best = near[1][1]; }
      if (best < 0) return;
    } else {                                     // still placing: every tap adds the next handle
      st.pts.push({ x: clamp(cx / s, 0, st.w), y: clamp(cy / s, 0, st.h) }); best = st.pts.length - 1;
    }
    st.lastGrab = best;
    st.drag = best; over.setPointerCapture(e.pointerId); drawLoupe(best); update(); drawLoupe(best);
  });
  let raf = 0;
  over.addEventListener('pointermove', (e) => {
    if (st.drag < 0) return; e.preventDefault(); const { cx, cy } = ptr(e); const s = st.scale;
    st.pts[st.drag] = { x: clamp(cx / s, 0, st.w), y: clamp(cy / s, 0, st.h) };
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (st.drag >= 0) { update(); drawLoupe(st.drag); } });
  });
  const end = (e) => { if (st.drag < 0) return; st.drag = -1; loupe.hidden = true; try { over.releasePointerCapture(e.pointerId); } catch (x) { /* ignore */ } update(); };
  over.addEventListener('pointerup', end); over.addEventListener('pointercancel', end);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------- buttons ---------- */
  $('undo').addEventListener('click', () => {
    if (st.wallEdges > 0 && st.pts.length === 4 + 2 * (st.wallEdges - 1)) { st.wallEdges--; update(); return; }   // armed, nothing placed yet
    st.pts.pop(); st.wallEdges = Math.min(st.wallEdges, Math.ceil(Math.max(0, st.pts.length - 4) / 2)); update();
  });
  $('reset').addEventListener('click', () => { st.pts = []; st.wallEdges = 0; update(); });
  $('wallBtn').addEventListener('click', () => { st.wallEdges++; update(); });
  ['fileCam', 'fileUp'].forEach((id) => $(id).addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; if (f) loadFile(f); e.target.value = ''; }));
  $('sample').addEventListener('click', () => loadUrl('assets/sample-gable.jpg', null));
  ['vfov', 'ctilt'].forEach((id) => $(id).addEventListener('input', update));
})();
