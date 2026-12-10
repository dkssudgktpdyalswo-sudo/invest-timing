/* 위험 점수 학습 + "점수대로 비중을 조절했다면" 포트폴리오 백테스트 */
import { Model, Ctx, log } from './lib.mjs';

function quants(ls) { const s = ls.slice().sort((a, b) => a - b), q = []; for (let k = 0; k <= 100; k++) q.push(+s[Math.round(k / 100 * (s.length - 1))].toPrecision(6)); return q; }
const sig = t => 1 / (1 + Math.exp(-t));
/* 점수 구간이 올라갈수록 위험 비율이 줄지 않게 다듬기 */
function iso(bins) { const b = bins.map(g => ({ n: g.n, w: g.w })); let ok = false; while (!ok) { ok = true; for (let i = 0; i < b.length - 1; i++) { const r1 = b[i].n ? b[i].w / b[i].n : 0, r2 = b[i + 1].n ? b[i + 1].w / b[i + 1].n : 0; if (r1 > r2 + 1e-12) { const n = b[i].n + b[i + 1].n, w = b[i].w + b[i + 1].w; b[i] = { n: n / 2, w: w / 2 }; b[i + 1] = { n: n / 2, w: w / 2 }; ok = false; } } } return b.map(g => g.n ? g.w / g.n : null); }

/* 종목별 위험 데이터: 주(5일)마다 한 줄 */
export function riskTable(items, cls, MK, inIdx) {
  const ref = cls === 'stock' ? Ctx.done(MK.us) : Ctx.done(MK.binance), qIdx = new Map(ref.map((x, i) => [x.d, i]));
  const T = [];
  for (const it of items) {
    const sym = it.id.split(':')[1], F = Model.riskFeat(it.b, it.ctx), c = it.b.map(x => x.c), lo = it.b.map(x => x.l), mp = new Map();
    for (let i = 0; i < it.b.length; i++) {
      const d = it.b[i].d, qi = qIdx.get(d); if (qi == null || qi % 5 || !F[i]) continue;
      if (cls === 'stock' && inIdx && !inIdx(sym, d)) continue;
      mp.set(d, { i, x: F[i] });
    }
    T.push({ sym, c, lo, b: it.b, mp });
  }
  return { T, ref, qIdx };
}
function rowsFor(tab, H, X, cls) {
  const rows = [], M1 = cls === 'stock' ? 21 : 30, M12 = cls === 'stock' ? 252 : 365;
  for (const s of tab.T) for (const [d, o] of s.mp) {
    if (o.i + H >= s.c.length) continue;
    let mn = Infinity; for (let k = o.i + 1; k <= o.i + H; k++) if (s.lo[k] < mn) mn = s.lo[k];
    const c0 = s.c[o.i];
    rows.push({ d, s: s.sym, x: o.x, y: mn / c0 - 1 <= -X ? 1 : 0, f1: o.i + M1 < s.c.length ? s.c[o.i + M1] / c0 - 1 : null, f12: o.i + M12 < s.c.length ? s.c[o.i + M12] / c0 - 1 : null });
  }
  return rows;
}
/* 실제로 그 뒤 어떻게 됐나: 오른 비율·중간값·가운데 절반 범위 */
function outc(L) {
  const a = L.filter(v => v != null).sort((p, q) => p - q), n = a.length; if (n < 50) return null;
  const at = k => +a[Math.min(n - 1, Math.floor(k * n))].toFixed(4);
  return { n, up: +(a.filter(v => v > 0).length / n).toFixed(3), med: at(0.5), lo: at(0.25), hi: at(0.75), mean: +(a.reduce((p, q) => p + q, 0) / n).toFixed(4) };
}
const FOLDS_S = [['2014-01-01', '2016-12-31'], ['2017-01-01', '2019-12-31'], ['2020-01-01', '2022-12-31'], ['2023-01-01', '2099-12-31']];
const FOLDS_C = [['2020-01-01', '2021-12-31'], ['2022-01-01', '2023-12-31'], ['2024-01-01', '2099-12-31']];
export function trainRisk(tab, cls, W, X, meta) {
  const dpw = cls === 'stock' ? 5 : 7, H = Math.round(W * dpw), rows = rowsFor(tab, H, X, cls), FOLDS = cls === 'stock' ? FOLDS_S : FOLDS_C;
  if (rows.length < 5000) return null;
  const NB = 20, bins = Array.from({ length: NB }, () => ({ n: 0, w: 0 })), folds = [], fm = [], O = Array.from({ length: NB }, () => ({ a: [], b: [], y: [] })), OA = { a: [], b: [], y: [] };
  for (const [a, b] of FOLDS) {
    const cut = new Date(Date.parse(a) - H * 1.6 * 864e5).toISOString().slice(0, 10), tr = rows.filter(r => r.d < cut), te = rows.filter(r => r.d >= a && r.d <= b);
    if (tr.length < 3000 || te.length < 800) continue;
    const m = Model.fitX(tr.map(r => r.x), tr.map(r => r.y), 0.01), q = quants(tr.map(r => Model.relLogit(m, r.x))), pr = [];
    let tn = 0, tw = 0, bn = 0, bw = 0;
    const sc = te.map(r => { const l = Model.relLogit(m, r.x), s = Model.pctlQ(q, l); const bi = Math.min(NB - 1, Math.floor(s / (100 / NB))), g = bins[bi]; g.n++; g.w += r.y; O[bi].a.push(r.f1); O[bi].b.push(r.f12); O[bi].y.push(r.y); OA.a.push(r.f1); OA.b.push(r.f12); OA.y.push(r.y); pr.push([l, r.y]); return s; });
    te.forEach((r, k) => { if (sc[k] >= 80) { tn++; tw += r.y; } if (sc[k] < 20) { bn++; bw += r.y; } });
    folds.push({ from: te[0].d, to: te.reduce((m2, r) => r.d > m2 ? r.d : m2, ''), auc: +Model.auc(pr).toFixed(3), all: +(te.reduce((s2, r) => s2 + r.y, 0) / te.length).toFixed(4), top: tn ? +(tw / tn).toFixed(4) : null, bot: bn ? +(bw / bn).toFixed(4) : null });
    fm.push({ a, b, m, base: tr.reduce((s2, r) => s2 + r.y, 0) / tr.length });
  }
  const r = iso(bins), all = rows.reduce((s2, x) => s2 + x.y, 0) / rows.length;
  const rm = Model.fitX(rows.map(x => x.x), rows.map(x => x.y), 0.01), q = quants(rows.map(x => Model.relLogit(rm, x.x)));
  const out = { v: 5, kind: 'risk', fe: meta.fe, at: meta.at, cls, w: W, H, X, nSym: tab.T.length, rm, q, cal: { bins: bins.map((g, k) => ({ n: g.n, r: r[k] })), all, folds }, out: { bins: O.map(o => ({ m1: outc(o.a), m12: outc(o.b) })), all: { m1: outc(OA.a), m12: outc(OA.b) } } };
  log('위험', cls, W + '주 -' + Math.round(X * 100) + '%', '평소', (all * 100).toFixed(1) + '%', 'AUC', folds.map(f => f.auc).join('/'), '상위/하위20%', folds.map(f => ((f.top || 0) * 100).toFixed(0) + '/' + ((f.bot || 0) * 100).toFixed(0)).join(' '));
  log('그 뒤 결과', cls, W + '주', out.out.bins.map((o, k) => k + ':' + (o.m1 ? Math.round(o.m1.up * 100) : '-') + '/' + (o.m12 ? Math.round(o.m12.up * 100) + '%,' + Math.round(o.m12.med * 100) : '-')).join(' '), '전체', JSON.stringify(out.out.all));
  return { out, fm, H };
}

/* 포트폴리오 백테스트: 무작위 K종목 묶음을 매달 다시 맞추며 비교 */
function stats(rs, ppy) {
  let eq = 1, pk = 1, mdd = 0; rs.forEach(x => { eq *= 1 + x; if (eq > pk) pk = eq; mdd = Math.min(mdd, eq / pk - 1); });
  const n = rs.length, mu = rs.reduce((a, b) => a + b, 0) / n, sd = Math.sqrt(rs.reduce((a, b) => a + (b - mu) ** 2, 0) / Math.max(1, n - 1));
  return { cagr: Math.pow(eq, ppy / n) - 1, mdd, sharpe: sd ? mu / sd * Math.sqrt(ppy) : 0 };
}
function rnd(seed) { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; }
export function backtest(tab, cls, R, relOOS) {
  const step = cls === 'stock' ? 20 : 30, ppy = cls === 'stock' ? 252 / 20 : 365 / 30, K = cls === 'stock' ? 8 : 4, NP = 300;
  const res = { cls, K, step, riskW: R.out.w, folds: [] }, rand = rnd(42);
  for (const f of R.fm) {
    /* 이 기간 리밸런스 날짜 */
    const dates = tab.ref.map(x => x.d).filter((d, i) => i % step === 0 && d >= f.a && d <= f.b);
    if (dates.length < 6) continue;
    const pool = tab.T.filter(s => { return dates.filter(d => { const o = s.mp.get(d); return o && o.i + step < s.c.length; }).length >= dates.length * 0.9; });
    if (pool.length < K * 2) continue;
    const VAR = [0.5, 0.75, 1], acc = { EW: [], VOL: [], RISK: [], RANK: [] }; VAR.forEach(v => acc['F' + v * 100] = []);
    for (let p = 0; p < NP; p++) {
      const pick = []; const used = new Set(); while (pick.length < K) { const s = pool[Math.floor(rand() * pool.length)]; if (!used.has(s.sym)) { used.add(s.sym); pick.push(s); } }
      const R4 = { EW: [], VOL: [], RISK: [], RANK: [] }; VAR.forEach(v => R4['F' + v * 100] = []);
      for (const d of dates) {
        const L = pick.map(s => { const o = s.mp.get(d); if (!o || o.i + step >= s.c.length) return null; return { s, f: s.c[o.i + step] / s.c[o.i] - 1, p: sig(Model.relLogit(f.m, o.x)), v: Math.exp(o.x[0]), rk: relOOS ? relOOS.get(s.sym + '|' + d) : null }; }).filter(Boolean);
        if (!L.length) { Object.keys(R4).forEach(k => R4[k].push(0)); continue; }
        const wts = L.map(x => 1 / Math.max(0.01, x.p)), wsum = wts.reduce((a, b) => a + b, 0), pmv = L.reduce((a, x) => a + x.p, 0) / L.length, raw = L.reduce((a, x, k) => a + x.f * wts[k] / wsum, 0);
        VAR.forEach(v => R4['F' + v * 100].push(Math.max(v, Math.min(1, f.base / pmv)) * raw));
        const ew = L.reduce((a, x) => a + x.f, 0) / L.length;
        const iv = L.map(x => 1 / x.v), ivs = iv.reduce((a, b) => a + b, 0), vol = L.reduce((a, x, k) => a + x.f * iv[k] / ivs, 0);
        const pr = L.map(x => 1 / Math.max(0.01, x.p)), prs = pr.reduce((a, b) => a + b, 0), pm = L.reduce((a, x) => a + x.p, 0) / L.length, ex = Math.max(0.5, Math.min(1, f.base / pm));
        const risk = ex * L.reduce((a, x, k) => a + x.f * pr[k] / prs, 0);
        const rr = L.map((x, k) => pr[k] * (0.5 + (x.rk == null ? 50 : x.rk) / 100)), rrs = rr.reduce((a, b) => a + b, 0), rank = ex * L.reduce((a, x, k) => a + x.f * rr[k] / rrs, 0);
        R4.EW.push(ew); R4.VOL.push(vol); R4.RISK.push(risk); R4.RANK.push(rank);
      }
      Object.keys(R4).forEach(k => acc[k].push(stats(R4[k], ppy)));
    }
    const avg = (L, k) => L.reduce((a, x) => a + x[k], 0) / L.length, fo = { from: dates[0], to: dates[dates.length - 1], n: NP };
    for (const k of Object.keys(acc)) { if (cls !== 'stock' && k === 'RANK') continue; fo[k] = { cagr: +avg(acc[k], 'cagr').toFixed(4), mdd: +avg(acc[k], 'mdd').toFixed(4), sharpe: +avg(acc[k], 'sharpe').toFixed(3) }; }
    fo.winSharpe = +(acc.RISK.filter((x, i) => x.sharpe > acc.EW[i].sharpe).length / NP).toFixed(3);
    fo.winMdd = +(acc.RISK.filter((x, i) => x.mdd > acc.EW[i].mdd).length / NP).toFixed(3);
    res.folds.push(fo);
    log('백테스트', cls, fo.from, '-', fo.to, Object.keys(acc).filter(k => fo[k]).map(k => k + ' 연' + (fo[k].cagr * 100).toFixed(1) + '% 최대손실' + (fo[k].mdd * 100).toFixed(0) + '% 샤프' + fo[k].sharpe.toFixed(2)).join(' | '), '위험방식 샤프 이긴 비율', fo.winSharpe, '손실 덜함', fo.winMdd);
  }
  return res;
}
