/* 차트 점수 시험: 규칙으로 매긴 점수(학습 없음)가 높았던 종목이 그 뒤 실제로 어땠나 */
import { Model, log } from './lib.mjs';
const EDGES = [[0, 39], [40, 59], [60, 79], [80, 100]];
function outc(L) {
  const a = L.filter(v => v != null).sort((p, q) => p - q), n = a.length; if (n < 50) return null;
  const at = k => +a[Math.min(n - 1, Math.floor(k * n))].toFixed(4);
  return { n, up: +(a.filter(v => v > 0).length / n).toFixed(3), med: at(0.5), lo: at(0.25), hi: at(0.75) };
}
const rate = L => { const a = L.filter(v => v != null); return a.length >= 50 ? +(a.filter(v => v > 0).length / a.length).toFixed(3) : null; };
export function chartTest(tab, cls) {
  const M1 = cls === 'stock' ? 21 : 30, M12 = cls === 'stock' ? 252 : 365, rows = [];
  for (const s of tab.T) {
    const S = Model.chartSeries(s.b);
    for (const [d, o] of s.mp) { const z = S[o.i]; if (!z) continue; const c0 = s.c[o.i]; rows.push({ d, sc: z.score, f1: o.i + M1 < s.c.length ? s.c[o.i + M1] / c0 - 1 : null, f12: o.i + M12 < s.c.length ? s.c[o.i + M12] / c0 - 1 : null }); }
  }
  /* 같은 날 다른 종목들보다 나았나 (시장 전체 오르내림을 빼고 보기) */
  const byD = new Map(); rows.forEach(r => { (byD.get(r.d) || byD.set(r.d, []).get(r.d)).push(r); });
  let icS = 0, icN = 0;
  for (const L of byD.values()) {
    ['f1', 'f12'].forEach(k => { const v = L.filter(r => r[k] != null).map(r => r[k]).sort((a, b) => a - b); if (v.length < 10) return; const md = v[v.length >> 1]; L.forEach(r => { if (r[k] != null) r['x' + k] = r[k] - md; }); });
    const v = L.filter(r => r.f12 != null); if (v.length < 20) continue;
    const rk = a => { const o = a.map((x, i) => [x, i]).sort((p, q) => p[0] - q[0]), R = new Array(a.length); o.forEach((x, j) => R[x[1]] = j); return R; };
    const A = rk(v.map(r => r.sc)), B = rk(v.map(r => r.f12)), m = (v.length - 1) / 2; let sab = 0, saa = 0, sbb = 0;
    for (let i = 0; i < v.length; i++) { const a = A[i] - m, b = B[i] - m; sab += a * b; saa += a * a; sbb += b * b; }
    if (saa && sbb) { icS += sab / Math.sqrt(saa * sbb); icN++; }
  }
  const bin = r => EDGES.findIndex(([a, b]) => r.sc >= a && r.sc <= b);
  const B = EDGES.map(([lo, hi]) => { const L = rows.filter(r => r.sc >= lo && r.sc <= hi); return { lo, hi, n: L.length, m1: outc(L.map(r => r.f1)), m12: outc(L.map(r => r.f12)), beat1: rate(L.map(r => r.xf1)), beat12: rate(L.map(r => r.xf12)) }; });
  const P = cls === 'stock' ? [['2014-01-01', '2016-12-31'], ['2017-01-01', '2019-12-31'], ['2020-01-01', '2022-12-31'], ['2023-01-01', '2100-01-01']] : [['2020-01-01', '2021-12-31'], ['2022-01-01', '2023-12-31'], ['2024-01-01', '2100-01-01']];
  const folds = P.map(([a, b]) => { const L = rows.filter(r => r.d >= a && r.d <= b), hi = L.filter(r => r.sc >= 80), lo = L.filter(r => r.sc < 40); return { p: a.slice(0, 4) + '-' + (b > '2099' ? '' : b.slice(2, 4)), hi12: rate(hi.map(r => r.f12)), lo12: rate(lo.map(r => r.f12)), all12: rate(L.map(r => r.f12)), hiB: rate(hi.map(r => r.xf12)), loB: rate(lo.map(r => r.xf12)) }; });
  const out = { v: 1, at: new Date().toISOString(), cls, n: rows.length, bins: B, all: { m1: outc(rows.map(r => r.f1)), m12: outc(rows.map(r => r.f12)) }, ic: icN ? +(icS / icN).toFixed(4) : null, folds };
  log('차트 점수', cls, 'n', rows.length, 'IC', out.ic, B.map(x => x.lo + '-' + x.hi + ':' + x.n + ' 1년↑' + (x.m12 && Math.round(x.m12.up * 100)) + '% 중간' + (x.m12 && Math.round(x.m12.med * 100)) + ' 이김' + Math.round((x.beat12 || 0) * 100) + '% 1달↑' + (x.m1 && Math.round(x.m1.up * 100))).join(' | '));
  log('차트 점수 기간별', cls, JSON.stringify(folds));
  return out;
}
