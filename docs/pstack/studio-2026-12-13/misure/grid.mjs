// Copia fedele di generateGrid (background/area-search.js:3824-3870) in piano tangente (km).
const TILE = 4, MIN = 6.9;
function grid(r, sUi) {
  const s = Math.max(sUi, MIN), h = s * Math.sqrt(3) / 2, pts = [];
  for (let y = -r; y <= r; y += h) {
    const k = Math.round(y / h), off = (k % 2) * (s / 2);
    for (let x = -r; x <= r; x += s) {
      const px = x + off, d = Math.hypot(px, y);
      if (d + TILE <= r) pts.push([px, y]);
    }
  }
  if (!pts.length) pts.push([0, 0]);
  return pts;
}
function cover(r, pts, N = 200000) {
  let inDisc = 0, cov = 0, mult = 0, seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let i = 0; i < N; i++) {
    const x = (rnd() * 2 - 1) * r, y = (rnd() * 2 - 1) * r;
    if (x * x + y * y > r * r) continue;
    inDisc++;
    let m = 0; for (const [px, py] of pts) if ((x - px) ** 2 + (y - py) ** 2 <= TILE * TILE) m++;
    if (m) { cov++; mult += m; }
  }
  return { coverage: cov / inDisc, overlap: cov ? mult / cov : 0 };
}
console.log('r_km\ts_ui\tpunti\tstima_modal\tcopertura_disco\tsovrapposizione_media');
for (const r of [10, 25, 50, 100]) for (const s of [5, 8, 12, 15]) {
  const p = grid(r, s), c = cover(r, p);
  console.log(`${r}\t${s}\t${p.length}\t${Math.ceil(Math.PI * (r / s) ** 2)}\t${(c.coverage * 100).toFixed(1)}%\t${c.overlap.toFixed(2)}`);
}
