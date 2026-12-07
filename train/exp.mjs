/* 실험: 같은 데이터로 여러 방식을 '달력 기준' 앞으로 걸어가는 시험으로 비교 (결과는 로그로만) */
import { Model, Ctx, log, loadAll } from './lib.mjs';
const { uni, usRaw, mkItems, MK } = await loadAll();
const items = mkItems(uni, usRaw, false);
const Q = Ctx.done(MK.us), qIdx = new Map(Q.map((x, i) => [x.d, i])), Qc = Q.map(x => x.c);
const RK = [2, 3, 13, 8, 0, 4, 5, 1, 7]; // mom, rs, hi52, vol, pos, rsi, dist, slope, wk
const FOLDS = [['2014-01-01', '2016-12-31'], ['2017-01-01', '2019-12-31'], ['2020-01-01', '2022-12-31'], ['2023-01-01', '2025-12-31']];
function fitLR(X, Y, lam, iters = 200) {
  const N = Y.length, D = X[0].length, mu = new Float64Array(D), sd = new Float64Array(D).fill(1);
  for (const x of X) for (let j = 0; j < D; j++) mu[j] += x[j] / N;
  const ss = new Float64Array(D); for (const x of X) for (let j = 0; j < D; j++) ss[j] += (x[j] - mu[j]) ** 2;
  for (let j = 0; j < D; j++) sd[j] = Math.sqrt(ss[j] / N) || 1;
  const Z = new Float64Array(N * D); X.forEach((x, k) => { for (let j = 0; j < D; j++) Z[k * D + j] = Math.max(-4, Math.min(4, (x[j] - mu[j]) / sd[j])); });
  let yb = Y.reduce((a, b) => a + b, 0) / N, b0 = Math.log(yb / (1 - yb)); const w = new Float64Array(D), g = new Float64Array(D);
  for (let it = 0; it < iters; it++) { g.fill(0); let gb = 0; for (let k = 0, o = 0; k < N; k++, o += D) { let t = b0; for (let j = 0; j < D; j++) t += w[j] * Z[o + j]; const e = 1 / (1 + Math.exp(-t)) - Y[k]; gb += e; for (let j = 0; j < D; j++) g[j] += e * Z[o + j]; } b0 -= 0.5 * gb / N; for (let j = 0; j < D; j++) w[j] -= 0.5 * (g[j] / N + lam * w[j]); }
  return x => { let t = b0; for (let j = 0; j < D; j++) t += w[j] * Math.max(-4, Math.min(4, (x[j] - mu[j]) / sd[j])); return t; };
}
function auc(p) { p = p.slice().sort((a, b) => a[0] - b[0]); let pos = 0, neg = 0, rs = 0; for (let i = 0; i < p.length;) { let j = i; while (j < p.length && p[j][0] === p[i][0]) j++; const rk = (i + j + 1) / 2; for (let k = i; k < j; k++) if (p[k][1]) { rs += rk; pos++; } else neg++; i = j; } return pos && neg ? (rs - pos * (pos + 1) / 2) / (pos * neg) : 0.5; }
function spear(a, b) { const r = v => { const o = v.map((x, i) => [x, i]).sort((p, q) => p[0] - q[0]), out = new Array(v.length); o.forEach((x, k) => out[x[1]] = k); return out; }; const ra = r(a), rb = r(b), n = a.length, ma = (n - 1) / 2; let s = 0, sa = 0, sb = 0; for (let i = 0; i < n; i++) { s += (ra[i] - ma) * (rb[i] - ma); sa += (ra[i] - ma) ** 2; sb += (rb[i] - ma) ** 2; } return s / Math.sqrt(sa * sb); }
for (const W of [2, 4, 13, 26, 52]) {
  const H = W * 5, rows = [];
  for (const it of items) {
    for (const r of Model.feats(it.b, H, it.ctx)) {
      if (r.y == null) continue; const qi = qIdx.get(r.d); if (qi == null || qi % 5 !== 0 || qi + H >= Qc.length) continue;
      const qf = Qc[qi + H] / Qc[qi] - 1;
      rows.push({ d: r.d, x: r.x.map(v => v == null || !isFinite(v) ? 0 : v), y: r.y, yr: r.f > qf ? 1 : 0, f: r.f, ex: r.f - qf });
    }
  }
  /* 같은 날 종목들 사이 순위(0-1) */
  const byD = new Map(); rows.forEach(r => { (byD.get(r.d) || byD.set(r.d, []).get(r.d)).push(r); });
  for (const [, L] of byD) { RK.forEach((j, q) => { const s = L.map((r, k) => [r.x[j], k]).sort((a, b) => a[0] - b[0]); s.forEach(([, k], i) => { (L[k].rk || (L[k].rk = new Array(RK.length)))[q] = L.length > 1 ? i / (L.length - 1) : 0.5; }); }); }
  const V = { A_abs: [r => r.x, 'y'], B_rel: [r => r.x, 'yr'], C_rel_rank: [r => r.x.concat(r.rk), 'yr'], D_rank_only: [r => r.rk, 'yr'], E_abs_rank: [r => r.x.concat(r.rk), 'y'] };
  log('=== ' + W + '주 (H ' + H + ') rows ' + rows.length);
  for (const [name, [fx, yk]] of Object.entries(V)) {
    const res = [];
    for (const [a, b] of FOLDS) {
      const cut = new Date(Date.parse(a) - H * 1.5 * 864e5).toISOString().slice(0, 10);
      const tr = rows.filter(r => r.d < cut), te = rows.filter(r => r.d >= a && r.d <= b);
      if (tr.length < 5000 || te.length < 2000) continue;
      const f = fitLR(tr.map(fx), tr.map(r => r[yk]), 0.1), sc = te.map(r => f(fx(r)));
      const A = auc(te.map((r, k) => [sc[k], r[yk]]));
      /* 날마다 종목들 사이 점수 순위와 시장 대비 수익의 상관 (rank IC), 상위 20% 시장 대비 평균 */
      const g = new Map(); te.forEach((r, k) => { (g.get(r.d) || g.set(r.d, []).get(r.d)).push([sc[k], r.ex, r.f]); });
      let ics = [], topEx = 0, topN = 0, allEx = 0, allN = 0, topF = 0, allF = 0;
      for (const [, L] of g) { if (L.length < 30) continue; ics.push(spear(L.map(x => x[0]), L.map(x => x[1]))); const s = L.slice().sort((p, q) => q[0] - p[0]), n = Math.floor(L.length * 0.2); s.slice(0, n).forEach(x => { topEx += x[1]; topF += x[2]; topN++; }); L.forEach(x => { allEx += x[1]; allF += x[2]; allN++; }); }
      const ic = ics.reduce((s, x) => s + x, 0) / ics.length;
      res.push(a.slice(0, 4) + '-' + b.slice(2, 4) + ' AUC ' + A.toFixed(3) + ' IC ' + ic.toFixed(3) + ' 상위20% 시장대비 ' + (topEx / topN * 100).toFixed(2) + '% (전체 ' + (allEx / allN * 100).toFixed(2) + '%)');
    }
    log(name.padEnd(12), res.join(' | '));
  }
}
log('실험 끝');
