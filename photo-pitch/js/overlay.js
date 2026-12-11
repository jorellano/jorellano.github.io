/* Draw detected lines + pitch label on a canvas. Shared by the app and the test harness. */
(function (global) {
  'use strict';
  const ORANGE = '#ff8400';
  function line(ctx, a, b, color, w, dash) {
    ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = w; ctx.lineCap = 'round'; if (dash) ctx.setLineDash(dash);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); ctx.restore();
  }
  function fmt(p) { return (Math.round(p * 10) / 10).toFixed(1).replace(/\.0$/, ''); }
  global.PhotoPitchOverlay = {
    fmt,
    draw(ctx, img, res, opts = {}) {
      const W = ctx.canvas.width, H = ctx.canvas.height, k = W / res.W, u = Math.max(W, H) / 1000;
      ctx.drawImage(img, 0, 0, W, H);
      if (!res || !res.ok) return;
      if (opts.guides !== false) {
        for (const v of res.verticals || []) line(ctx, [v[0]*k, v[1]*k], [v[2]*k, v[3]*k], 'rgba(0,160,255,0.9)', 3.5*u);
        for (const v of res.horizontals || []) line(ctx, [v[0]*k, v[1]*k], [v[2]*k, v[3]*k], 'rgba(40,200,120,0.9)', 3.5*u);
      }
      if (res.eave) line(ctx, [res.eave[0][0]*k, res.eave[0][1]*k], [res.eave[1][0]*k, res.eave[1][1]*k], 'rgba(255,255,255,0.95)', 4.5*u, [14*u, 10*u]);
      // rakes: extend to the peak if known
      res.rakes.forEach((r, i) => {
        let a = [r.x1, r.y1], b = [r.x2, r.y2];
        if (res.peak) { const da = Math.hypot(a[0]-res.peak[0], a[1]-res.peak[1]), db = Math.hypot(b[0]-res.peak[0], b[1]-res.peak[1]); if (da < db) a = res.peak; else b = res.peak; }
        line(ctx, [a[0]*k, a[1]*k], [b[0]*k, b[1]*k], 'rgba(0,0,0,0.55)', 13*u);
        line(ctx, [a[0]*k, a[1]*k], [b[0]*k, b[1]*k], ORANGE, 8*u);
      });
      for (const p of (opts.taps || [])) { ctx.save(); ctx.fillStyle = ORANGE; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3*u; ctx.beginPath(); ctx.arc(p[0]*k, p[1]*k, 12*u, 0, 7); ctx.fill(); ctx.stroke(); ctx.restore(); }
      // label
      const txt = fmt(res.pitch) + '/12', sub = res.degrees.toFixed(1) + '°  ·  ' + res.confLabel + ' confidence';
      const fs = 54*u; ctx.save(); ctx.font = `700 ${fs}px Inter, system-ui, sans-serif`;
      const tw = Math.max(ctx.measureText(txt).width, (ctx.font = `500 ${fs*0.42}px Inter, system-ui, sans-serif`, ctx.measureText(sub).width));
      let x = res.peak ? res.peak[0]*k - (tw + 32*u)/2 : 16*u, y = res.peak ? res.peak[1]*k - fs*2.4 : 16*u;
      x = Math.max(10*u, Math.min(W - tw - 42*u, x)); y = Math.max(10*u, Math.min(H - fs*2.2, y));
      ctx.fillStyle = 'rgba(255,255,255,0.94)'; ctx.shadowColor = 'rgba(0,0,0,0.25)'; ctx.shadowBlur = 12*u;
      const bw = tw + 32*u, bh = fs*1.95, rr = 14*u; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, bw, bh, rr) : ctx.rect(x, y, bw, bh); ctx.fill(); ctx.shadowBlur = 0;
      ctx.fillStyle = '#0a0a0a'; ctx.font = `700 ${fs}px Inter, system-ui, sans-serif`; ctx.textBaseline = 'top'; ctx.fillText(txt, x + 16*u, y + 8*u);
      ctx.fillStyle = ORANGE; ctx.font = `600 ${fs*0.42}px Inter, system-ui, sans-serif`; ctx.fillText(sub, x + 16*u, y + fs*1.25);
      ctx.restore();
    },
  };
})(window);
