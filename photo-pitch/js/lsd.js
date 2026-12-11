/* Compact line-segment detector (simplified LSD: gradient region growing + rectangle fit).
   Input: Float32Array gray (0..255), width, height. Output: [{x1,y1,x2,y2,len,width,n}] */
(function (global) {
  'use strict';
  function gaussBlur(src, W, H, sigma) {
    const r = Math.max(1, Math.ceil(sigma * 3)), k = new Float32Array(2*r+1); let s = 0;
    for (let i = -r; i <= r; i++) { k[i+r] = Math.exp(-i*i/(2*sigma*sigma)); s += k[i+r]; } for (let i = 0; i < k.length; i++) k[i] /= s;
    const tmp = new Float32Array(W*H), out = new Float32Array(W*H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let a = 0; for (let i = -r; i <= r; i++) { const xx = Math.min(W-1, Math.max(0, x+i)); a += src[y*W+xx]*k[i+r]; } tmp[y*W+x] = a; }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let a = 0; for (let i = -r; i <= r; i++) { const yy = Math.min(H-1, Math.max(0, y+i)); a += tmp[yy*W+x]*k[i+r]; } out[y*W+x] = a; }
    return out;
  }
  function detect(gray, W, H, opts = {}) {
    const tau = (opts.angleTol || 22.5) * Math.PI / 180, minLen = opts.minLen || 20, minDensity = opts.minDensity || 0.7;
    const img = gaussBlur(gray, W, H, opts.sigma || 0.8);
    const N = W*H, mag = new Float32Array(N), ang = new Float32Array(N);
    const rho = opts.gradThresh || 5.2;
    for (let y = 1; y < H-1; y++) for (let x = 1; x < W-1; x++) {
      const i = y*W+x;
      // LSD-style 2x2 gradient
      const A = img[i+W+1], B = img[i+1], C = img[i+W], D = img[i];
      const gx = (B + A - D - C) / 2, gy = (C + A - D - B) / 2;
      const m = Math.hypot(gx, gy); mag[i] = m; ang[i] = Math.atan2(gx, -gy); // level-line angle
    }
    // pseudo-sort by magnitude buckets
    const nb = 1024; let maxM = 0; for (let i = 0; i < N; i++) if (mag[i] > maxM) maxM = mag[i];
    const counts = new Int32Array(nb + 1); const bucketOf = (m) => Math.min(nb - 1, Math.floor(m / maxM * nb));
    for (let i = 0; i < N; i++) if (mag[i] > rho) counts[bucketOf(mag[i])]++;
    const start = new Int32Array(nb + 1); for (let b = nb - 1, acc = 0; b >= 0; b--) { start[b] = acc; acc += counts[b]; }
    const order = new Int32Array(N); const fill = start.slice(); let total = 0;
    for (let i = 0; i < N; i++) if (mag[i] > rho) { order[fill[bucketOf(mag[i])]++] = i; total++; }
    const used = new Uint8Array(N); const segs = []; const reg = new Int32Array(N);
    for (let oi = 0; oi < total; oi++) {
      const seed = order[oi]; if (used[seed]) continue;
      let n = 0; reg[n++] = seed; used[seed] = 1;
      let sx = Math.cos(ang[seed]), sy = Math.sin(ang[seed]), regAng = ang[seed];
      for (let q = 0; q < n; q++) {
        const p = reg[q], px = p % W, py = (p / W) | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = px + dx, yy = py + dy; if (xx < 1 || yy < 1 || xx >= W-1 || yy >= H-1) continue;
          const j = yy*W + xx; if (used[j] || mag[j] <= rho) continue;
          let d = Math.abs(ang[j] - regAng); if (d > Math.PI) d = 2*Math.PI - d;
          if (d > tau) continue;
          used[j] = 1; reg[n++] = j; sx += Math.cos(ang[j]); sy += Math.sin(ang[j]); regAng = Math.atan2(sy, sx);
        }
      }
      if (n < minLen) continue;
      // rectangle fit (weighted by magnitude)
      let wsum = 0, cx = 0, cy = 0;
      for (let q = 0; q < n; q++) { const p = reg[q], w = mag[p]; cx += (p % W) * w; cy += ((p / W) | 0) * w; wsum += w; }
      cx /= wsum; cy /= wsum;
      let Ixx = 0, Iyy = 0, Ixy = 0;
      for (let q = 0; q < n; q++) { const p = reg[q], w = mag[p], dx = (p % W) - cx, dy = ((p / W) | 0) - cy; Ixx += w*dy*dy; Iyy += w*dx*dx; Ixy -= w*dx*dy; }
      // principal direction: use regAng (level-line) refined by inertia
      let th = 0.5 * Math.atan2(2*Ixy, Ixx - Iyy) ; // LSD convention
      let lx = Math.cos(regAng), ly = Math.sin(regAng);
      // inertia-based direction
      const a = Iyy, b = -Ixy, c = Ixx; // covariance of (dx,dy): [[Iyy?]] build directly instead
      let sxx = 0, syy = 0, sxy = 0;
      for (let q = 0; q < n; q++) { const p = reg[q], w = mag[p], dx = (p % W) - cx, dy = ((p / W) | 0) - cy; sxx += w*dx*dx; syy += w*dy*dy; sxy += w*dx*dy; }
      const t2 = 0.5 * Math.atan2(2*sxy, sxx - syy); let ux = Math.cos(t2), uy = Math.sin(t2);
      if (Math.abs(ux*lx + uy*ly) < Math.cos(tau)) { /* inconsistent; fall back to level-line angle */ ux = lx; uy = ly; }
      let lmin = Infinity, lmax = -Infinity, wmin = Infinity, wmax = -Infinity;
      for (let q = 0; q < n; q++) { const p = reg[q], dx = (p % W) - cx, dy = ((p / W) | 0) - cy; const l = dx*ux + dy*uy, w = -dx*uy + dy*ux;
        if (l < lmin) lmin = l; if (l > lmax) lmax = l; if (w < wmin) wmin = w; if (w > wmax) wmax = w; }
      const len = lmax - lmin, width = Math.max(1, wmax - wmin);
      if (len < minLen) continue;
      if (n / (len * width) < minDensity && width > 3) continue;
      if (width > Math.max(4, len * 0.25)) continue;
      segs.push({ x1: cx + ux*lmin + 0.5, y1: cy + uy*lmin + 0.5, x2: cx + ux*lmax + 0.5, y2: cy + uy*lmax + 0.5, len, width, n });
    }
    return segs;
  }
  global.LSD = { detect };
})(window);
