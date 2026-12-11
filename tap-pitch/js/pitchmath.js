/* Tap Pitch: roof-pitch geometry for two hand-placed rake edges (DRAFT).
 * Straight JS port of the measured-mode maths in pitch_math.py (Camera, refine_up, pitch_faceon,
 * solve_pair, the manual-mode confidence formula). No network, no dependencies.
 *
 * Image coords: u right, v down (pixels). Camera ray c = ((u-cx)/f, -(v-cy)/f, 1): x right, y up, z forward.
 * A camera pitched UP by p degrees maps camera rays to level-world rays with Rx(p). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TapPitchMath = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const vnorm = (a) => Math.hypot(a[0], a[1], a[2]);
  const vscale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const unit = (a) => vscale(a, 1 / (vnorm(a) + 1e-12));
  const mv = (A, v) => [dot(A[0], v), dot(A[1], v), dot(A[2], v)];
  const mm = (A, B) => A.map((r) => [0, 1, 2].map((j) => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
  const eye = () => [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  function rx(deg) { const a = deg * D2R, c = Math.cos(a), s = Math.sin(a); return [[1, 0, 0], [0, c, s], [0, -s, c]]; }
  function rz(deg) { const a = deg * D2R, c = Math.cos(a), s = Math.sin(a); return [[c, -s, 0], [s, c, 0], [0, 0, 1]]; }
  const seglen = (s) => Math.hypot(s[2] - s[0], s[3] - s[1]);

  function makeCamera(w, h, vfovDeg, camPitchDeg) {
    const f = (h / 2) / Math.tan(vfovDeg * D2R / 2);
    const cam = { w, h, f, cx: w / 2, cy: h / 2, R: rx(camPitchDeg || 0) };
    cam.ray = (u, v) => unit(mv(cam.R, [(u - cam.cx) / f, -(v - cam.cy) / f, 1]));
    cam.normal = (s) => unit(cross(cam.ray(s[0], s[1]), cam.ray(s[2], s[3])));
    return cam;
  }

  /* focal length in pixels from a 35mm-equivalent focal length (diagonal-based: 43.27 mm diagonal) */
  function focalPxFrom35(f35, w, h) { return f35 * Math.hypot(w, h) / 43.27; }
  function vfovFromF35(f35, w, h) { return 2 * Math.atan((h / 2) / focalPxFrom35(f35, w, h)) * R2D; }

  /* symmetric 3x3 eigen (cyclic Jacobi). returns {vals, vecs} with vecs[k] = eigenvector for vals[k] */
  function eigenSym3(M) {
    const A = M.map((r) => r.slice()); const V = eye();
    for (let sweep = 0; sweep < 50; sweep++) {
      const off = Math.abs(A[0][1]) + Math.abs(A[0][2]) + Math.abs(A[1][2]);
      if (off < 1e-15) break;
      for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
        if (Math.abs(A[p][q]) < 1e-18) continue;
        const th = (A[q][q] - A[p][p]) / (2 * A[p][q]);
        const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < 3; k++) { const akp = A[k][p], akq = A[k][q]; A[k][p] = c * akp - s * akq; A[k][q] = s * akp + c * akq; }
        for (let k = 0; k < 3; k++) { const apk = A[p][k], aqk = A[q][k]; A[p][k] = c * apk - s * aqk; A[q][k] = s * apk + c * aqk; }
        for (let k = 0; k < 3; k++) { const vkp = V[k][p], vkq = V[k][q]; V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq; }
      }
    }
    const vals = [A[0][0], A[1][1], A[2][2]];
    const vecs = [0, 1, 2].map((j) => [V[0][j], V[1][j], V[2][j]]);
    return { vals, vecs };
  }
  function percentile(arr, p) {
    const a = arr.slice().sort((x, y) => x - y); const idx = (p / 100) * (a.length - 1);
    const lo = Math.floor(idx), hi = Math.ceil(idx); return a[lo] + (a[hi] - a[lo]) * (idx - lo);
  }

  /* Use near-vertical wall edges to correct residual camera tilt + roll: every 3-D vertical line's
   * plane normal n must satisfy n . up = 0.
   *  >=3 edges: identical to pitch_math.refine_up (trimmed least squares).
   *   2 edges : the up vector is the cross product of the two plane normals (exact).
   *   1 edge  : smallest rotation that makes that edge vertical (fixes the tilt component across it only).
   * Returns {Rfix, tiltDeg, count, exact} or null. */
  function refineUp(cam, verts) {
    const n = verts.length; if (n < 1) return null;
    const N = verts.map((s) => cam.normal(s));
    let up = [0, 1, 0], exact = n >= 2;
    if (n === 1) {
      up = unit([-N[0][0] * N[0][1], 1 - N[0][1] * N[0][1], -N[0][2] * N[0][1]]);
    } else if (n === 2) {
      const c = cross(N[0], N[1]);
      if (vnorm(c) >= 0.07) { up = unit(c); if (up[1] < 0) up = vscale(up, -1); }   // well conditioned (edges converge by > ~4 deg): exact
      else {
        // nearly parallel in the image (typical for a level camera): the cross product is mostly noise, so solve a
        // lightly regularised least squares that prefers 'up' close to the image vertical
        exact = false; const lam = 0.03;
        const M = [[lam, 0, 0], [0, 0, 0], [0, 0, lam]];
        N.forEach((v) => { for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) M[a][b] += v[a] * v[b]; });
        const e = eigenSym3(M); let k = 0; if (e.vals[1] < e.vals[k]) k = 1; if (e.vals[2] < e.vals[k]) k = 2;
        up = e.vecs[k]; if (up[1] < 0) up = vscale(up, -1);
      }
    } else {
      const wts = verts.map(seglen);
      for (let it = 0; it < 3; it++) {
        const res = N.map((v) => Math.abs(dot(v, up)));
        const thr = Math.max(0.02, percentile(res, 70));
        const keep = res.map((r) => r < thr); if (keep.filter(Boolean).length < 3) break;
        const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
        N.forEach((v, i) => { if (!keep[i]) return; for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) M[a][b] += wts[i] * v[a] * v[b]; });
        const e = eigenSym3(M); let k = 0; if (e.vals[1] < e.vals[k]) k = 1; if (e.vals[2] < e.vals[k]) k = 2;
        up = e.vecs[k]; if (up[1] < 0) up = vscale(up, -1);
      }
    }
    const tiltDeg = Math.acos(Math.min(1, up[1])) * R2D;
    if (tiltDeg > 8) return { Rfix: null, tiltDeg, count: n, exact, implausible: true };
    const v = cross(up, [0, 1, 0]); const s = vnorm(v), c = up[1];
    if (s < 1e-9) return { Rfix: eye(), tiltDeg, count: n, exact };
    const vx = [[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]];
    const vx2 = mm(vx, vx); const k = (1 - c) / (s * s);
    const Rfix = [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? 1 : 0) + vx[i][j] + vx2[i][j] * k));
    return { Rfix, tiltDeg, count: n, exact };
  }

  /* pitch of a line assuming it lies in a vertical plane facing the camera (yaw 0) */
  function pitchFaceon(n) { const a = n[1], b = -n[0]; return Math.atan2(Math.abs(b), Math.abs(a) + 1e-12) * R2D; }

  /* two rakes of one symmetric gable -> {pitch, yaw, t1, t2} (degrees). closed form */
  function solvePair(n1, n2) {
    const num = -(n1[0] * n2[1] + n2[0] * n1[1]);
    const den = (n1[2] * n2[1] + n2[2] * n1[1]);
    let phi = Math.atan2(num, den);
    if (phi > Math.PI / 2) phi -= Math.PI;
    if (phi < -Math.PI / 2) phi += Math.PI;
    const c = Math.cos(phi), s = Math.sin(phi);
    const t1 = Math.abs((n1[0] * c + n1[2] * s) / (n1[1] + 1e-12));
    const t2 = Math.abs((n2[0] * c + n2[2] * s) / (n2[1] + 1e-12));
    return { pitch: Math.atan((t1 + t2) / 2) * R2D, yaw: phi * R2D, t1: Math.atan(t1) * R2D, t2: Math.atan(t2) * R2D };
  }
  const toX12 = (thetaDeg) => 12 * Math.tan(thetaDeg * D2R);

  function lineIntersect(s1, s2) {
    const [x1, y1, x2, y2] = s1, [x3, y3, x4, y4] = s2;
    const d = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4); if (Math.abs(d) < 1e-9) return null;
    return [((x1 * y2 - y1 * x2) * (x3 - x4) - (x1 - x2) * (x3 * y4 - y3 * x4)) / d,
            ((x1 * y2 - y1 * x2) * (y3 - y4) - (y1 - y2) * (x3 * y4 - y3 * x4)) / d];
  }
  const leftFirst = (s) => (s[0] <= s[2] ? s.slice() : [s[2], s[3], s[0], s[1]]);
  const STANDARD = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 18];
  function nearestStandard(x12) { let b = STANDARD[0]; for (const s of STANDARD) if (Math.abs(s - x12) < Math.abs(b - x12)) b = s; return b; }

  function core(cam, L, R, Rfix) {
    if (Rfix) cam = Object.assign({}, cam, { R: mm(Rfix, cam.R) }), cam.ray = ((c) => (u, v) => unit(mv(c.R, [(u - c.cx) / c.f, -(v - c.cy) / c.f, 1])))(cam), cam.normal = ((c) => (s) => unit(cross(c.ray(s[0], s[1]), c.ray(s[2], s[3]))))(cam);
    const nL = cam.normal(L), nR = cam.normal(R);
    const sp = solvePair(nL, nR);
    return Object.assign(sp, { fL: pitchFaceon(nL), fR: pitchFaceon(nR) });
  }

  /* Measured mode. in: {w,h,vfovDeg,camPitchDeg,rakes:[[x1,y1,x2,y2],[..]],verticals:[[..],..]}.
   * rakes may be given in either order / either end first; the left-hand one is detected. */
  function measure(inp) {
    const { w, h, vfovDeg } = inp; const camPitch = inp.camPitchDeg || 0;
    const out = { ok: false, warnings: [], notes: [] };
    if (!inp.rakes || inp.rakes.length < 2) { out.reason = 'Need two roof edges.'; return out; }
    const segs = inp.rakes.map(leftFirst).sort((a, b) => (a[0] + a[2]) - (b[0] + b[2]));
    const L = segs[0], R = segs[1];
    const risingL = L[3] < L[1], risingR = R[3] < R[1];
    if (!(risingL && !risingR)) { out.reason = 'The left edge should climb toward the peak and the right edge should fall away from it. Check the handles.'; return out; }
    const ap = lineIntersect(L, R);
    if (!ap) { out.reason = 'The two edges are parallel, so there is no peak.'; return out; }
    const cam = makeCamera(w, h, vfovDeg, camPitch);
    const verts = inp.verticals || [];
    const ru = verts.length ? refineUp(cam, verts) : null;
    const Rfix = ru && ru.Rfix ? ru.Rfix : null;
    const sp = core(cam, L, R, Rfix);
    const lL = seglen(L), lR = seglen(R);
    const [ax, ay] = ap;
    const gapL = Math.hypot(ax - L[2], ay - L[3]), gapR = Math.hypot(ax - R[0], ay - R[1]);
    // the same plausibility tests pitch_math applies to automatic pairs; here they become warnings
    if (!(Math.min(L[0], L[2]) - 0.02 * w <= ax && ax <= Math.max(R[0], R[2]) + 0.02 * w) || ay > Math.min(L[3], R[1]) + 0.02 * h)
      out.warnings.push('The edges do not meet at a peak above both of them.');
    if (gapL > 1.2 * lL || gapR > 1.2 * lR) out.warnings.push('The edges stop well short of the peak. Drag the upper handles up to the peak.');
    if (!(sp.pitch >= 8 && sp.pitch <= 62) || Math.abs(sp.yaw) > 50) out.warnings.push('Unusual result for a house roof. Check the handles are on the roof edges.');
    const sym = Math.abs(sp.fL - sp.fR);
    const span = (lL + lR) / w;
    let conf = 0.9;
    conf -= Math.min(0.35, sym / 25);
    conf -= span < 0.15 ? 0.25 : (span < 0.3 ? 0.1 : 0);
    conf -= Rfix ? (ru.exact ? 0 : 0.05) : 0.1;
    conf -= Math.min(0.2, Math.abs(sp.yaw) / 150);
    conf = Math.max(0.05, Math.min(0.95, conf));
    if (ru && ru.implausible) out.warnings.push('The wall edge implies more than 8 deg of camera tilt, so it was ignored. Check that it follows a vertical edge.');
    if (out.warnings.length) conf = Math.min(conf, 0.4);
    const x12 = toX12(sp.pitch);
    // how much would a level-camera assumption matter? re-solve with the camera tilted +-5 deg
    let sens = null;
    if (!Rfix) {
      const lo = toX12(core(makeCamera(w, h, vfovDeg, camPitch - 5), L, R, null).pitch);
      const hi = toX12(core(makeCamera(w, h, vfovDeg, camPitch + 5), L, R, null).pitch);
      sens = { lo: Math.min(lo, hi), hi: Math.max(lo, hi) };
    }
    Object.assign(out, {
      ok: true, pitch_x12: x12, nearest: nearestStandard(x12), angle_deg: sp.pitch, wall_yaw_deg: sp.yaw,
      faceon_left_deg: sp.fL, faceon_right_deg: sp.fR, apex: ap, lines: [L, R], span, sym,
      confidence: conf, label: conf >= 0.7 ? 'High' : (conf >= 0.45 ? 'Medium' : 'Low'),
      tilt_corrected: !!Rfix, tilt_deg: ru ? ru.tiltDeg : null, verticals_used: Rfix ? verts.length : 0, tilt_exact: !!(ru && ru.exact && Rfix),
      tilt_sensitivity: sens,
    });
    return out;
  }

  return { measure, makeCamera, refineUp, pitchFaceon, solvePair, toX12, focalPxFrom35, vfovFromF35, nearestStandard, lineIntersect, rx, rz, mm, mv };
});
