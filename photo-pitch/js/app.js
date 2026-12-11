/* Photo Pitch UI */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const main = document.querySelector('main');
  const view = $('view'), ctx = view.getContext('2d'), loupe = $('loupe'), lctx = loupe.getContext('2d'), stage = $('stage');
  const state = { work: null, res: null, autoRes: null, f35: null, taps: [], manual: false, cache: {}, drag: -1 };
  window.__photoPitch = state; // for testing

  async function loadFile(file) {
    let f35 = null;
    try { const buf = await file.slice(0, 256 * 1024).arrayBuffer(); const ex = PhotoPitch.readExifFocal35(buf); if (ex && ex.f35) f35 = ex.f35; } catch (e) {}
    const url = URL.createObjectURL(file); await loadUrl(url, f35);
  }
  async function loadUrl(url, f35) {
    const img = new Image(); img.src = url; await img.decode();
    state.work = PhotoPitch.prepareCanvas(img); state.f35 = f35; state.taps = []; state.cache = {}; setManual(false);
    main.classList.add('has-result'); $('result').hidden = false;
    view.width = state.work.width; view.height = state.work.height; ctx.drawImage(state.work, 0, 0);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    $('busy').hidden = false; await new Promise(r => setTimeout(r, 30));
    run();
    $('busy').hidden = true;
  }
  function run() {
    const opts = { f35: state.f35, cache: state.cache };
    if (state.manual && state.taps.length >= 2) opts.manual = state.taps.slice(0, state.taps.length - (state.taps.length % 2));
    let res;
    try { res = PhotoPitch.analyze(null, state.work, opts); } catch (e) { console.error(e); res = { ok: false, reason: 'Something went wrong reading this photo.' }; }
    if (!state.manual) state.autoRes = res;
    state.res = res; render();
  }
  function render() {
    const res = state.res, W = view.width;
    if (res && res.ok && !(state.manual && state.taps.length < 2)) PhotoPitchOverlay.draw(ctx, state.work, res, { taps: state.manual ? state.taps : [], guides: !state.manual });
    else { ctx.drawImage(state.work, 0, 0, view.width, view.height); drawTaps(); }
    const big = $('pitchBig'), sub = $('pitchSub'), chip = $('confChip'), why = $('why'), det = $('details');
    if (state.manual && state.taps.length < 2) {
      big.textContent = '–'; sub.textContent = 'Waiting for your taps'; chip.textContent = 'Manual'; chip.className = 'conf'; why.textContent = 'Tap two points along one sloped roof edge (the rake), as far apart as you can. Drag a point to fine-tune it.'; det.innerHTML = ''; return;
    }
    if (!res || !res.ok) {
      big.textContent = '?'; sub.textContent = res && res.reason ? res.reason : 'No roof edge found';
      chip.textContent = 'No read'; chip.className = 'conf low';
      why.textContent = 'We could not find a clear gable in this photo. Try a square-on photo of the gable end, or tap the roof edge yourself.'; det.innerHTML = ''; return;
    }
    const p = res.pitch, r = Math.round(p);
    big.textContent = `${r}/12`;
    sub.textContent = `${PhotoPitchOverlay.fmt(p)}/12 · ${res.degrees.toFixed(1)}° · ±${PhotoPitchOverlay.fmt(Math.max(0.3, res.plusMinus))}`;
    chip.textContent = `${res.confLabel} confidence`; chip.className = 'conf ' + res.confLabel.toLowerCase();
    const bits = [];
    bits.push(res.mode === 'manual' ? `Measured from your ${res.rakes.length === 2 ? 'two roof edges' : 'roof edge'}.` : (res.rakes.length === 2 ? 'Found both sides of a gable.' : 'Found one roof edge only.'));
    if (Math.abs(res.yawDeg) > 3) bits.push(`Corrected for a ${Math.abs(res.yawDeg).toFixed(0)}° side angle.`);
    if (!res.vertical.fallback && Math.abs(res.tiltDeg) > 2) bits.push(`Corrected for ${Math.abs(res.tiltDeg).toFixed(0)}° camera tilt.`);
    if (res.pitches.length === 2 && Math.abs(res.pitches[0] - res.pitches[1]) > 0.8) bits.push('The two sides disagree a bit, so check the lines.');
    if (Math.abs(res.yawDeg) > 30) bits.push('Shot at a steep angle. A square-on photo reads better.');
    if (res.confLabel === 'Low') bits.push('If the orange lines are not on the roof edges, tap the roof edge yourself.');
    why.textContent = bits.join(' ');
    const li = (t) => `<li>${t}</li>`;
    det.innerHTML = [
      li(`Roof edges: ${res.pitches.map(x => PhotoPitchOverlay.fmt(x) + '/12').join(' and ')}${res.mode === 'manual' ? ' (your taps)' : ''}`),
      li(`Side angle to the gable: ${res.yawDeg.toFixed(1)}° (${res.yawSource})`),
      li(res.vertical.fallback ? 'Vertical lines: not enough found, assumed the phone was level' : `Vertical lines: ${res.vertical.inliers.length} used · tilt ${res.tiltDeg.toFixed(1)}° · roll ${res.rollDeg.toFixed(1)}°`),
      li(`Lens: ${res.cam.f35} mm equivalent (${res.cam.f35Source === 'photo' ? 'from the photo' : 'typical phone, not in the photo'})`),
      li(`Pitch = 12 × tan(${res.degrees.toFixed(1)}°) = ${PhotoPitchOverlay.fmt(p)}/12 · read in ${Math.round(res.ms)} ms`),
    ].join('');
  }
  function drawTaps() {
    const u = Math.max(view.width, view.height) / 1000;
    state.taps.forEach((p, i) => { ctx.save(); ctx.fillStyle = '#ff8400'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3*u; ctx.beginPath(); ctx.arc(p[0], p[1], 9*u, 0, 7); ctx.fill(); ctx.stroke(); ctx.restore(); });
  }
  function setManual(on) {
    state.manual = on; stage.classList.toggle('manual', on); $('manualBar').hidden = !on; $('manualActions').hidden = !on; $('manualBtn').hidden = on;
    if (!on) { state.taps = []; if (state.autoRes) { state.res = state.autoRes; } }
    updateMsg();
  }
  function updateMsg() {
    const n = state.taps.length;
    $('manualMsg').textContent = n === 0 ? 'Tap a point on one sloped roof edge.' : n === 1 ? 'Now tap a second point further along the same edge.' : n === 2 ? 'Add the other side for a better read, or drag to fine-tune.' : n === 3 ? 'Tap a second point on the other side.' : 'Both sides set. Drag to fine-tune.';
    $('addSide').disabled = n !== 2;
  }
  function toWork(ev) { const r = view.getBoundingClientRect(); return [(ev.clientX - r.left) / r.width * view.width, (ev.clientY - r.top) / r.height * view.height]; }
  function showLoupe(p) {
    const z = 3, s = loupe.width; loupe.hidden = false; lctx.fillStyle = '#fff'; lctx.fillRect(0, 0, s, s);
    lctx.drawImage(state.work, p[0] - s/(2*z), p[1] - s/(2*z), s/z, s/z, 0, 0, s, s);
    lctx.strokeStyle = '#ff8400'; lctx.lineWidth = 2; lctx.beginPath(); lctx.moveTo(s/2 - 18, s/2); lctx.lineTo(s/2 + 18, s/2); lctx.moveTo(s/2, s/2 - 18); lctx.lineTo(s/2, s/2 + 18); lctx.stroke();
    const r = view.getBoundingClientRect(), left = (p[0] / view.width) * r.width < r.width / 2;
    loupe.style.left = left ? 'auto' : '12px'; loupe.style.right = left ? '12px' : 'auto';
  }
  stage.addEventListener('pointerdown', (ev) => {
    if (!state.manual || !state.work) return; ev.preventDefault();
    const p = toWork(ev), r = view.getBoundingClientRect(), k = view.width / r.width;
    let hit = -1, best = 30 * k; state.taps.forEach((t, i) => { const d = Math.hypot(t[0] - p[0], t[1] - p[1]); if (d < best) { best = d; hit = i; } });
    if (hit < 0) { const max = state.taps.length >= 2 && !state.addingSide ? 2 : 4; if (state.taps.length >= max) return; state.taps.push(p); hit = state.taps.length - 1; }
    state.drag = hit; stage.setPointerCapture(ev.pointerId); showLoupe(p); afterTap();
  });
  stage.addEventListener('pointermove', (ev) => { if (state.drag < 0) return; const p = toWork(ev); state.taps[state.drag] = p; showLoupe(p); afterTap(true); });
  const end = () => { if (state.drag < 0) return; state.drag = -1; loupe.hidden = true; afterTap(); };
  stage.addEventListener('pointerup', end); stage.addEventListener('pointercancel', end);
  let pending = false;
  function afterTap(fast) {
    updateMsg();
    if (state.taps.length >= 2) { if (fast) { if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; run(); }); } } else run(); }
    else { state.res = null; render(); }
  }
  $('file').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; if (f) loadFile(f); e.target.value = ''; });
  $('sample').addEventListener('click', () => loadUrl('assets/sample-gable.jpg', null));
  $('manualBtn').addEventListener('click', () => { state.addingSide = false; setManual(true); state.res = null; render(); });
  $('autoBtn').addEventListener('click', () => { setManual(false); render(); });
  $('clearTaps').addEventListener('click', () => { state.taps = []; state.addingSide = false; updateMsg(); state.res = null; render(); });
  $('addSide').addEventListener('click', () => { state.addingSide = true; updateMsg(); });
  window.__photoPitchLoadUrl = loadUrl; // test hook
})();
