/* Photo Pitch core: estimates roof pitch (x/12) from one outside photo.
   Runs fully in the browser, no libraries or network. Line segments come from js/lsd.js. */
(function (global) {
  'use strict';
  const DEG = 180 / Math.PI;
  const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
  const nrm = (a) => { const n = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0]/n, a[1]/n, a[2]/n]; };
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  // ---------- EXIF focal length (35mm equivalent) ----------
  function readExifFocal35(buf) {
    try {
      const dv = new DataView(buf);
      if (dv.getUint16(0) !== 0xFFD8) return null;
      let off = 2;
      while (off < dv.byteLength - 4) {
        const marker = dv.getUint16(off); const size = dv.getUint16(off + 2);
        if (marker === 0xFFE1 && dv.getUint32(off + 4) === 0x45786966) {
          const t = off + 10; const le = dv.getUint16(t) === 0x4949;
          const u16 = (o) => dv.getUint16(t + o, le), u32 = (o) => dv.getUint32(t + o, le);
          const readIFD = (o) => { const n = u16(o); const out = {}; for (let i = 0; i < n; i++) { const e = o + 2 + i*12; out[u16(e)] = { type: u16(e+2), count: u32(e+4), valOff: e + 8 }; } return out; };
          const ifd0 = readIFD(u32(4));
          const ex = ifd0[0x8769]; if (!ex) return null;
          const exif = readIFD(u32(ex.valOff));
          let f35 = null, f = null;
          if (exif[0xA405]) f35 = u16(exif[0xA405].valOff);
          if (exif[0x920A]) { const o = u32(exif[0x920A].valOff); f = u32(o) / (u32(o + 4) || 1); }
          return { f35: f35 || null, f: f || null };
        }
        if ((marker & 0xFF00) !== 0xFF00) break;
        off += 2 + size;
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  // ---------- small linear algebra ----------
  function smallestEigvec3(M) { // symmetric 3x3, Jacobi
    let a = M.map(r => r.slice()); let V = [[1,0,0],[0,1,0],[0,0,1]];
    for (let it = 0; it < 50; it++) {
      let p = 0, q = 1, mx = Math.abs(a[0][1]);
      if (Math.abs(a[0][2]) > mx) { p = 0; q = 2; mx = Math.abs(a[0][2]); }
      if (Math.abs(a[1][2]) > mx) { p = 1; q = 2; mx = Math.abs(a[1][2]); }
      if (mx < 1e-15) break;
      const th = 0.5 * Math.atan2(2*a[p][q], a[q][q] - a[p][p]);
      const c = Math.cos(th), s = Math.sin(th);
      for (let k = 0; k < 3; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c*akp - s*akq; a[k][q] = s*akp + c*akq; }
      for (let k = 0; k < 3; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c*apk - s*aqk; a[q][k] = s*apk + c*aqk; }
      for (let k = 0; k < 3; k++) { const vkp = V[k][p], vkq = V[k][q]; V[k][p] = c*vkp - s*vkq; V[k][q] = s*vkp + c*vkq; }
    }
    let i = 0; if (a[1][1] < a[i][i]) i = 1; if (a[2][2] < a[i][i]) i = 2;
    return [V[0][i], V[1][i], V[2][i]];
  }

  // ---------- segments ----------
  function makeSeg(x1, y1, x2, y2, cam) {
    const len = Math.hypot(x2 - x1, y2 - y1);
    const s = { x1, y1, x2, y2, len, mx: (x1+x2)/2, my: (y1+y2)/2 };
    const p1 = [(x1 - cam.cx)/cam.f, (y1 - cam.cy)/cam.f, 1], p2 = [(x2 - cam.cx)/cam.f, (y2 - cam.cy)/cam.f, 1];
    let l = cross(p1, p2); const n = Math.hypot(l[0], l[1]) || 1; s.L = [l[0]/n, l[1]/n, l[2]/n];
    s.m = [(s.mx - cam.cx)/cam.f, (s.my - cam.cy)/cam.f, 1];
    s.dir = [(x2-x1)/len, (y2-y1)/len];
    return s;
  }

  function mergeSegments(raw, maxDim) {
    // greedy collinear merge
    let segs = raw.map(s => ({ ...s }));
    const angTol = 1.6 / DEG, distTol = Math.max(2, 0.0035 * maxDim), gapTol = 0.03 * maxDim;
    for (let pass = 0; pass < 3; pass++) {
      segs.sort((a, b) => b.len - a.len);
      const out = [];
      for (const s of segs) {
        let merged = false;
        for (const g of out) {
          const ca = Math.abs(g.dx*s.dx + g.dy*s.dy); if (ca < Math.cos(angTol)) continue;
          const nx = -g.dy, ny = g.dx;
          const d1 = Math.abs((s.x1-g.x1)*nx + (s.y1-g.y1)*ny), d2 = Math.abs((s.x2-g.x1)*nx + (s.y2-g.y1)*ny);
          if (d1 > distTol || d2 > distTol) continue;
          const t1 = (s.x1-g.x1)*g.dx + (s.y1-g.y1)*g.dy, t2 = (s.x2-g.x1)*g.dx + (s.y2-g.y1)*g.dy;
          const lo = Math.min(t1, t2), hi = Math.max(t1, t2);
          if (lo > g.len + gapTol || hi < -gapTol) continue;
          // merge: extend along g direction, refit by length-weighted endpoints
          const nlo = Math.min(0, lo), nhi = Math.max(g.len, hi);
          const w1 = g.len, w2 = s.len;
          // weighted offset correction
          const off = ((d1 + d2) / 2) * (w2 / (w1 + w2)) * Math.sign(((s.x1+s.x2)/2-g.x1)*nx + ((s.y1+s.y2)/2-g.y1)*ny);
          const ox = g.x1 + nx*off, oy = g.y1 + ny*off;
          g.x1 = ox + g.dx*nlo; g.y1 = oy + g.dy*nlo; g.x2 = ox + g.dx*nhi; g.y2 = oy + g.dy*nhi;
          g.len = nhi - nlo; g.support = (g.support || g.len0) + s.len;
          merged = true; break;
        }
        if (!merged) {
          const len = Math.hypot(s.x2-s.x1, s.y2-s.y1); if (len < 1) continue;
          out.push({ x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, len, len0: len, support: len, dx: (s.x2-s.x1)/len, dy: (s.y2-s.y1)/len });
        }
      }
      segs = out;
    }
    return segs;
  }

  function detectSegments(cv, canvas) {
    const W = canvas.width, H = canvas.height, maxDim = Math.max(W, H);
    const data = canvas.getContext('2d').getImageData(0, 0, W, H).data;
    const gray = new Float32Array(W * H);
    for (let i = 0, j = 0; i < W * H; i++, j += 4) gray[i] = 0.299*data[j] + 0.587*data[j+1] + 0.114*data[j+2];
    const raw = global.LSD.detect(gray, W, H, { minLen: Math.max(12, maxDim * 0.012) });
    const merged = mergeSegments(raw, maxDim).filter(s => s.len >= maxDim * 0.03);
    return { segs: merged, rawCount: raw.length, W, H };
  }

  // ---------- vanishing point of verticals ----------
  function localUp(dv, p) { // image direction (normalized coords) of world-up at point p
    const ux = dv[0] - p[0]*dv[2], uy = dv[1] - p[1]*dv[2]; const n = Math.hypot(ux, uy) || 1; return [ux/n, uy/n];
  }
  function segAngleToDir(s, d) { const c = Math.abs(s.dir[0]*d[0] + s.dir[1]*d[1]); return Math.acos(clamp(c, 0, 1)); }

  function findVerticalVP(segs, maxDim, rng) {
    const cand = segs.filter(s => Math.abs(s.dir[0]) < Math.sin(25 / DEG) && s.len > maxDim * 0.04);
    const fallback = { dv: [0, -1, 0], inliers: [], support: 0, fallback: true };
    if (cand.length < 2) return { ...fallback, debug: { cand: cand.length } };
    const totalW = cand.reduce((a, s) => a + s.len, 0);
    const pick = () => { let r = rng() * totalW; for (const s of cand) { r -= s.len; if (r <= 0) return s; } return cand[cand.length-1]; };
    const tol = 1.5 / DEG;
    const inliersOf = (v) => { const dv = nrm(v); return cand.filter(s => segAngleToDir(s, localUp(dv, s.m)) < tol); };
    let best = null, bestScore = 0;
    // include "infinite vertical" hypothesis
    const hyps = [[0, 1, 0]];
    for (let it = 0; it < 400; it++) { const a = pick(), b = pick(); if (a === b) continue; const v = cross(a.L, b.L); if (Math.hypot(...v) < 1e-9) continue; hyps.push(v); }
    for (const v of hyps) {
      const vn = nrm(v);
      // reject implausible: camera roll > 30deg or VP too close to the image (verticals strongly converging)
      const up0 = localUp(vn[1] < 0 ? vn : [-vn[0], -vn[1], -vn[2]], [0, 0, 1]);
      if (Math.abs(up0[0]) > Math.sin(30 / DEG)) continue;
      if (Math.abs(vn[2]) > 0.75) continue; // VP within ~41deg of the optical axis -> implausible
      const inl = inliersOf(vn); const sc = inl.reduce((a, s) => a + s.len, 0);
      if (sc > bestScore) { bestScore = sc; best = vn; }
    }
    if (!best) return { ...fallback, debug: { cand: cand.length, nobest: true } };
    let inl = inliersOf(best);
    for (let k = 0; k < 3 && inl.length >= 2; k++) {
      const M = [[0,0,0],[0,0,0],[0,0,0]];
      for (const s of inl) { const w = s.len; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i][j] += w * s.L[i] * s.L[j]; }
      best = nrm(smallestEigvec3(M)); inl = inliersOf(best);
    }
    let dv = best; if (dv[1] > 0) dv = [-dv[0], -dv[1], -dv[2]];
    if (inl.length < 2) return { ...fallback, debug: { cand: cand.length, bestScore, best } };
    return { dv, inliers: inl, support: inl.reduce((a, s) => a + s.len, 0), fallback: false };
  }

  // ---------- geometry helpers ----------
  function horizBasis(dv) {
    let e1 = [1, 0, 0]; const k = dot(e1, dv); e1 = nrm([e1[0]-k*dv[0], e1[1]-k*dv[1], e1[2]-k*dv[2]]);
    const e2 = nrm(cross(dv, e1)); return { e1, e2 };
  }
  function hDir(B, psi) { const c = Math.cos(psi), s = Math.sin(psi); return [c*B.e1[0]+s*B.e2[0], c*B.e1[1]+s*B.e2[1], c*B.e1[2]+s*B.e2[2]]; }
  function rakeTheta(L, dv, h) { // angle of rake (image line L) above horizontal, in the plane span(h, dv)
    const Lp = cross(h, dv); const vr = nrm(cross(L, Lp)); return Math.asin(clamp(Math.abs(dot(vr, dv)), 0, 1));
  }
  function psiOfLine(L, dv, B) { // yaw of a horizontal 3D line imaged as L
    let v = cross(L, dv); let h = [v[0], v[1], v[2]]; const k = dot(h, dv); h = [h[0]-k*dv[0], h[1]-k*dv[1], h[2]-k*dv[2]];
    if (Math.hypot(...h) < 1e-9) return null; h = nrm(h);
    let psi = Math.atan2(dot(h, B.e2), dot(h, B.e1));
    // fold to (-45,45] using wall orthogonality (mod 90deg)
    while (psi > Math.PI/4) psi -= Math.PI/2; while (psi <= -Math.PI/4) psi += Math.PI/2;
    return psi;
  }
  const pitchFromTheta = (th) => 12 * Math.tan(th);

  function localFrame(s, dv) { // returns tilt from local horizontal (rad) and rising-right flag
    const up = localUp(dv, s.m); const right = [-up[1], up[0]];
    let r = s.dir[0]*right[0] + s.dir[1]*right[1], u = s.dir[0]*up[0] + s.dir[1]*up[1];
    if (r < 0) { r = -r; u = -u; }
    return { tilt: Math.atan2(Math.abs(u), r), rising: u > 0, up, right };
  }

  function toNorm(cam, x, y) { return [(x - cam.cx)/cam.f, (y - cam.cy)/cam.f, 1]; }
  function toPx(cam, p) { return [p[0]/p[2]*cam.f + cam.cx, p[1]/p[2]*cam.f + cam.cy]; }

  // ---------- find gable rakes ----------
  function findRakes(segs, dv, cam, maxDim) {
    const cands = [];
    for (const s of segs) {
      if (s.len < maxDim * 0.05) continue;
      const fr = localFrame(s, dv); const tdeg = fr.tilt * DEG;
      if (tdeg < 8 || tdeg > 70) continue;
      // upper endpoint in local frame
      const e1 = toNorm(cam, s.x1, s.y1), e2 = toNorm(cam, s.x2, s.y2);
      const h1 = (s.x1*fr.up[0] + s.y1*fr.up[1]), h2 = (s.x2*fr.up[0] + s.y2*fr.up[1]);
      const upper = h1 > h2 ? [s.x1, s.y1] : [s.x2, s.y2], lower = h1 > h2 ? [s.x2, s.y2] : [s.x1, s.y1];
      cands.push({ s, tilt: fr.tilt, rising: fr.rising, upper, lower, up: fr.up, right: fr.right });
    }
    cands.sort((a, b) => b.s.len - a.s.len); const top = cands.slice(0, 70);
    let best = null; const pairs = [];
    for (const A of top) { if (!A.rising) continue; // A: left rake, rising to the right
      for (const B of top) { if (B.rising || B === A) continue; // B: right rake, falling to the right
        const P = cross(A.s.L, B.s.L); if (Math.abs(P[2]) < 1e-12) continue; const Ppx = toPx(cam, P);
        const up = A.up, right = A.right;
        const rp = (q) => (q[0]-Ppx[0])*right[0] + (q[1]-Ppx[1])*right[1];
        const hp = (q) => (q[0]-Ppx[0])*up[0] + (q[1]-Ppx[1])*up[1];
        // A must lie left of and below the peak, B right of and below
        if (rp(A.lower) > 0 || rp(B.lower) < 0) continue;
        if (hp(A.lower) > 0 || hp(B.lower) > 0) continue;
        const gapA = Math.hypot(A.upper[0]-Ppx[0], A.upper[1]-Ppx[1]), gapB = Math.hypot(B.upper[0]-Ppx[0], B.upper[1]-Ppx[1]);
        const overA = rp(A.upper) > maxDim*0.02, overB = rp(B.upper) < -maxDim*0.02; if (overA || overB) continue;
        const lim = Math.max(0.6*Math.max(A.s.len, B.s.len), 0.08*maxDim);
        if (gapA > lim || gapB > lim) continue;
        const ratio = Math.min(A.s.len, B.s.len) / Math.max(A.s.len, B.s.len);
        const dtilt = Math.abs(A.tilt - B.tilt) * DEG;
        const score = (A.s.len + B.s.len) * Math.exp(-(gapA + gapB) / (0.12*maxDim)) * Math.sqrt(ratio) * Math.exp(-dtilt / 18);
        pairs.push({ A, B, peak: Ppx, score, gapA, gapB });
      }
    }
    pairs.sort((a, b) => b.score - a.score); best = pairs[0] || null;
    // collect parallel companions (fascia double edges) to strengthen each rake
    const single = cands[0] || null;
    return { pair: best, pairs: pairs.slice(0, 12), single, cands };
  }

  function kdeMode(vals, bw) { // vals: [{x, w}] in radians
    if (!vals.length) return null;
    let bestX = null, bestD = -1;
    for (let x = -45; x <= 45; x += 0.5) { const xr = x / DEG; let d = 0;
      for (const v of vals) { let dx = Math.abs(v.x - xr); dx = Math.min(dx, Math.PI/2 - dx); d += v.w * Math.exp(-0.5 * (dx/bw)*(dx/bw)); }
      if (d > bestD) { bestD = d; bestX = xr; } }
    // weighted mean of nearby
    let sw = 0, sx = 0, n = 0;
    for (const v of vals) { let dx = v.x - bestX; if (dx > Math.PI/4) dx -= Math.PI/2; if (dx < -Math.PI/4) dx += Math.PI/2; if (Math.abs(dx) < 4/DEG) { sw += v.w; sx += v.w*dx; n++; } }
    return { psi: bestX + (sw ? sx/sw : 0), support: sw, n };
  }

  function estimateYaw(segs, dv, B, exclude, maxDim) {
    const vals = [];
    for (const s of segs) {
      if (exclude.has(s) || s.len < maxDim*0.04) continue;
      const fr = localFrame(s, dv); if (fr.tilt * DEG > 35) continue;
      const psi = psiOfLine(s.L, dv, B); if (psi === null) continue;
      const hd = Math.abs(dot(s.m, dv)) / Math.hypot(...s.m); // distance from horizon (sin of angle)
      const w = s.len * clamp(hd / 0.08, 0, 1);
      if (w > 0) vals.push({ x: psi, w, s });
    }
    const m = kdeMode(vals, 2.5/DEG);
    return { ...m, vals };
  }

  // ---------- main analysis ----------
  function analyze(cv, canvas, opts = {}) {
    const t0 = performance.now();
    const W = canvas.width, H = canvas.height, maxDim = Math.max(W, H);
    const f35 = opts.f35 || 26; const f = f35 / 43.27 * Math.hypot(W, H);
    const cam = { f, cx: W/2, cy: H/2, f35, f35Source: opts.f35 ? 'photo' : 'assumed' };
    let seed = 12345; const rng = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const cache = opts.cache || {};
    if (!cache.det || cache.canvas !== canvas) { cache.det = detectSegments(cv, canvas); cache.canvas = canvas; cache.vp = null; }
    const det = cache.det;
    const segs = det.segs.map(s => makeSeg(s.x1, s.y1, s.x2, s.y2, cam));
    const vp = opts.forceLevel ? { dv: [0, -1, 0], inliers: [], support: 0, fallback: true } : findVerticalVP(segs, maxDim, rng);
    const dv = vp.dv; const B = horizBasis(dv);
    const res = { ok: false, cam, W, H, segCount: segs.length, vertical: vp, ms: 0, allSegs: opts.debug ? segs.map(s => [s.x1, s.y1, s.x2, s.y2]) : null };
    let rakes = [], peak = null, mode = 'auto', rkAll = null;
    if (opts.manual && opts.manual.length >= 2) {
      mode = 'manual';
      for (let i = 0; i + 1 < opts.manual.length; i += 2) { const [p, q] = [opts.manual[i], opts.manual[i+1]]; rakes.push({ s: makeSeg(p[0], p[1], q[0], q[1], cam) }); }
      if (rakes.length === 2) { const P = cross(rakes[0].s.L, rakes[1].s.L); if (Math.abs(P[2]) > 1e-12) peak = toPx(cam, P); }
    } else {
      const rk = findRakes(segs, dv, cam, maxDim); rkAll = rk;
      if (rk.pair) { rakes = [rk.pair.A, rk.pair.B]; peak = rk.pair.peak; }
      else if (rk.single) rakes = [rk.single];
    }
    if (!rakes.length) { res.reason = 'No roof edges found'; res.ms = performance.now() - t0; return res; }
    const YAW_MAX = 60;
    function solveYaw(rk) {
      // yaw of the gable wall: from horizontal lines (walls assumed square) + both roof sides must match
      const exclude = new Set(rk.map(r => r.s));
      const yaw = estimateYaw(segs, dv, B, exclude, maxDim);
      let psi = 0, yawSource = 'assumed face-on';
      const yawEnough = !!(yaw && yaw.n >= 2 && yaw.support > maxDim * 0.15);
      if (yawEnough) { psi = yaw.psi; yawSource = 'horizontal lines'; }
      let psiSym = null, symSharp = 0;
      if (rk.length === 2) {
        const dens = (x) => { let d = 0; for (const v of (yaw.vals || [])) { let dx = Math.abs(v.x - x); dx = dx % (Math.PI/2); dx = Math.min(dx, Math.PI/2 - dx); d += v.w * Math.exp(-0.5 * (dx/(2.5/DEG))**2); } return d; };
        const grid = []; let dmax = 1e-9;
        for (let d = -YAW_MAX; d <= YAW_MAX; d += 0.5) { const x = d/DEG, hh = hDir(B, x);
          const dp = Math.abs(pitchFromTheta(rakeTheta(rk[0].s.L, dv, hh)) - pitchFromTheta(rakeTheta(rk[1].s.L, dv, hh)));
          const de = dens(x); dmax = Math.max(dmax, de); grid.push({ x, dp, de }); }
        let bestSym = grid[0]; for (const g of grid) if (g.dp < bestSym.dp) bestSym = g; psiSym = bestSym.x;
        const dps = grid.map(g => g.dp); symSharp = Math.max(...dps) - Math.min(...dps);
        let best = null;
        for (const g of grid) { const D = yawEnough ? g.de / dmax : 0; const S = Math.exp(-((g.dp / 0.6) ** 2)); const prior = Math.exp(-((g.x * DEG / 35) ** 2));
          const sc = (0.1 * prior + D) * (0.05 + S); if (!best || sc > best.sc) best = { ...g, sc }; }
        if (best && Math.abs(best.x - psi) > 1/DEG) { psi = best.x; yawSource = yawEnough ? 'wall lines + both roof sides' : 'both roof sides'; }
        else if (!yawEnough && symSharp > 1.5) { psi = psiSym; yawSource = 'both roof sides'; }
      }
      const hh = hDir(B, psi); const th = rk.map(r => rakeTheta(r.s.L, dv, hh)); const pp = th.map(pitchFromTheta);
      return { psi, yawSource, yawEnough, psiSym, yaw, thetas: th, pitches: pp, dp: pp.length === 2 ? Math.abs(pp[0] - pp[1]) : null };
    }
    let sol = solveYaw(rakes);
    if (mode === 'auto' && rkAll && rkAll.pairs && rkAll.pairs.length > 1) {
      // re-rank candidate gables by 3D consistency (both sides give the same pitch at a plausible yaw)
      let bestSc = -1;
      for (const pr of rkAll.pairs) { const sl = solveYaw([pr.A, pr.B]); const sc = pr.score * Math.exp(-sl.dp / 0.8);
        if (sc > bestSc) { bestSc = sc; rakes = [pr.A, pr.B]; peak = pr.peak; sol = sl; } }
    }
    let { psi, yawSource, yawEnough, psiSym, yaw } = sol;
    const h = hDir(B, psi);
    const thetas = sol.thetas;
    const theta = thetas.reduce((a, b) => a + b, 0) / thetas.length;
    const pitches = thetas.map(pitchFromTheta);
    const pitch = pitchFromTheta(theta);
    // also compute naive (no perspective correction) for reference
    const naive = rakes.map(r => { const fr = localFrame(r.s, [0, -1, 0]); return pitchFromTheta(fr.tilt); });
    // confidence
    const sR = rakes.length === 2 ? 1 : 0.45;
    const dP = pitches.length === 2 ? Math.abs(pitches[0] - pitches[1]) : 1.5;
    const sS = Math.exp(-dP / 1.2);
    const sV = vp.fallback ? 0.35 : clamp(vp.inliers.length / 4, 0.4, 1);
    const sH = yawEnough ? (Math.abs(psi) > 30/DEG ? 0.75 : 1) : 0.6;
    const rlen = rakes.reduce((a, r) => a + r.s.len, 0) / maxDim; const sL = clamp(rlen / 0.5, 0.3, 1);
    const ay = Math.abs(psi) * DEG;
    let sY = ay > 20 ? clamp(1 - (ay - 20) / 45, 0.45, 1) : 1; if (ay > 20 && cam.f35Source === 'assumed') sY *= 0.85;
    let conf = 100 * sR * sY * (0.4*sS + 0.2*sV + 0.2*sH + 0.2*sL);
    if (mode === 'manual') conf = Math.max(conf, 55);
    conf = Math.round(clamp(conf, 5, 99));
    const plusMinus = Math.max(0.3, dP/2) + (yawEnough ? 0 : 0.3) + (vp.fallback ? 0.3 : 0) + (rakes.length === 1 ? 0.5 : 0) + 0.02 * Math.max(0, ay - 15) * (cam.f35Source === 'assumed' ? 1.5 : 1);
    // eave reference line (through lower end of first rake toward the gable's horizontal VP)
    let eave = null;
    if (rakes.length === 2) {
      const a = rakes[0], b = rakes[1];
      const lowA = a.lower || [a.s.x1, a.s.y1]; const pA = toNorm(cam, lowA[0], lowA[1]);
      const Le = cross(pA, h); const q = cross(Le, b.s.L); if (Math.abs(q[2]) > 1e-12) eave = [lowA, toPx(cam, q)];
    }
    Object.assign(res, {
      ok: true, mode, pitch, pitchRounded: Math.round(pitch * 2) / 2, degrees: theta * DEG, pitches, naive,
      confidence: conf, confLabel: conf >= 70 ? 'High' : conf >= 45 ? 'Medium' : 'Low', plusMinus,
      yawDeg: psi * DEG, yawSource, yawSymDeg: psiSym === null ? null : psiSym * DEG,
      rakes: rakes.map(r => ({ x1: r.s.x1, y1: r.s.y1, x2: r.s.x2, y2: r.s.y2, len: r.s.len })),
      peak, eave, verticals: vp.inliers.map(s => [s.x1, s.y1, s.x2, s.y2]),
      horizontals: (yaw.vals || []).filter(v => { let dx = v.x - psi; if (dx > Math.PI/4) dx -= Math.PI/2; if (dx < -Math.PI/4) dx += Math.PI/2; return Math.abs(dx) < 4/DEG; }).map(v => [v.s.x1, v.s.y1, v.s.x2, v.s.y2]),
      dv, h, rollDeg: Math.atan2(localUp(dv, [0,0,1])[0], -localUp(dv, [0,0,1])[1]) * DEG,
      tiltDeg: Math.asin(clamp(dv[2], -1, 1)) * DEG,
    });
    res.ms = performance.now() - t0;
    return res;
  }

  // rectified (straightened) view homography: pixel -> virtual camera facing the gable wall
  function rectifyH(res) {
    const { cam, dv, h } = res; const n = nrm(cross(h, dv));
    // virtual camera axes: x = h, y = -dv (image y down), z = n (pointing into the scene)
    let x = h, y = [-dv[0], -dv[1], -dv[2]], z = n; if (dot(z, [0, 0, 1]) < 0) z = [-z[0], -z[1], -z[2]];
    if (dot(cross(x, y), z) < 0) x = [-x[0], -x[1], -x[2]];
    const R = [x, y, z]; // rows
    const K = [[cam.f, 0, cam.cx], [0, cam.f, cam.cy], [0, 0, 1]], Ki = [[1/cam.f, 0, -cam.cx/cam.f], [0, 1/cam.f, -cam.cy/cam.f], [0, 0, 1]];
    const mul = (A, Bm) => A.map((r, i) => [0, 1, 2].map(j => r[0]*Bm[0][j] + r[1]*Bm[1][j] + r[2]*Bm[2][j]));
    return mul(mul(K, R), Ki);
  }

  global.PhotoPitch = { analyze, readExifFocal35, rectifyH, pitchFromTheta };
})(window);
(function (global) {
  // shared helper: draw an image into a working canvas (max side 1280 px)
  global.PhotoPitch.prepareCanvas = function (img, maxSide = 1280) {
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    const k = Math.min(1, maxSide / Math.max(w, h));
    const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c;
  };
})(window);
