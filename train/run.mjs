import fs from 'node:fs';
import path from 'node:path';
import { Model, WEEKS, log, T0, OUT, ONLY, COINS, loadAll } from './lib.mjs';

import { Ctx } from './lib.mjs';
import { riskTable, trainRisk, backtest } from './risk.mjs';
import { fetchBiz } from './biz.mjs';
import { chartTest } from './chart.mjs';
/* 시장 대비 점수: 같은 날 종목들 사이 순위 → H일 뒤 나스닥(QQQ)보다 더 올랐는지 */
function spear(a, b) { const r = v => { const o = v.map((x, i) => [x, i]).sort((p, q) => p[0] - q[0]), out = new Array(v.length); o.forEach((x, k) => out[x[1]] = k); return out; }; const ra = r(a), rb = r(b), n = a.length, m = (n - 1) / 2; let s = 0, sa = 0, sb = 0; for (let i = 0; i < n; i++) { s += (ra[i] - m) * (rb[i] - m); sa += (ra[i] - m) ** 2; sb += (rb[i] - m) ** 2; } return sa && sb ? s / Math.sqrt(sa * sb) : 0; }
function quants(ls) { const s = ls.slice().sort((a, b) => a - b), q = []; for (let k = 0; k <= 100; k++) q.push(+s[Math.round(k / 100 * (s.length - 1))].toPrecision(6)); return q; }
function trainRel(items, W, MK, meta, inIdx) {
  const H = W * 5, Q = Ctx.done(MK.us), qIdx = new Map(Q.map((x, i) => [x.d, i])), Qc = Q.map(x => x.c), RK = Model.RK;
  const byD = new Map(), lastRows = [];
  for (const it of items) {
    const rows = Model.feats(it.b, H, it.ctx); if (!rows.length) continue; lastRows.push(rows[rows.length - 1]);
    const sym = it.id.slice(3);
    for (const r of rows) {
      const qi = qIdx.get(r.d); if (qi == null || qi % 5) continue;
      if (inIdx && !inIdx(sym, r.d)) continue;
      let yr = null, ex = null; if (r.y != null && qi + H < Qc.length) { const qf = Qc[qi + H] / Qc[qi] - 1; yr = r.f > qf ? 1 : 0; ex = r.f - qf; }
      const o = { d: r.d, s: sym, x: RK.map(j => r.x[j]), yr, ex }; (byD.get(r.d) || byD.set(r.d, []).get(r.d)).push(o);
    }
  }
  const dates = [...byD.keys()].sort(), qd = [], all = [];
  for (const d of dates) { const L = byD.get(d); if (L.length < 30) continue; const Qd = RK.map((j, t) => Model.qOf(L.map(o => o.x[t]), 20)); qd.push([d, Qd]); L.forEach(o => { o.rx = o.x.map((v, t) => Model.rankIn(Qd[t], v)); if (o.yr != null) all.push(o); }); }
  if (all.length < 20000) return null;
  const end = all[all.length - 1].d, FOLDS = [['2014-01-01', '2016-12-31'], ['2017-01-01', '2019-12-31'], ['2020-01-01', '2022-12-31'], ['2023-01-01', end]];
  const evalLam = lam => {
    const bins = [0, 1, 2, 3, 4].map(() => ({ n: 0, w: 0, f: 0 })), folds = []; let N = 0, Wn = 0;
    for (const [a, b] of FOLDS) {
      const cut = new Date(Date.parse(a) - H * 1.5 * 864e5).toISOString().slice(0, 10), tr = all.filter(o => o.d < cut), te = all.filter(o => o.d >= a && o.d <= b);
      if (tr.length < 10000 || te.length < 3000) continue;
      const m = Model.fitX(tr.map(o => o.rx), tr.map(o => o.yr), lam), q = quants(tr.map(o => Model.relLogit(m, o.rx)));
      const g = new Map(); let fo = { n: 0, w: 0, f: 0 }, pr = [];
      te.forEach(o => { const l = Model.relLogit(m, o.rx), sc = Model.pctlQ(q, l), bi = bins[Math.min(4, Math.floor(sc / 20))]; bi.n++; bi.w += o.yr; bi.f += o.ex; N++; Wn += o.yr; fo.n++; fo.w += o.yr; fo.f += o.ex; pr.push([l, o.yr]); (g.get(o.d) || g.set(o.d, []).get(o.d)).push([l, o.ex, o.yr]); });
      const ics = []; let tn = 0, tw = 0, tf = 0;
      for (const [, L] of g) { if (L.length < 30) continue; ics.push(spear(L.map(x => x[0]), L.map(x => x[1]))); L.sort((p, q2) => q2[0] - p[0]).slice(0, Math.floor(L.length * 0.2)).forEach(x => { tn++; tw += x[2]; tf += x[1]; }); }
      folds.push({ from: te[0].d, to: b > end ? end : b, auc: Model.auc(pr), ic: ics.reduce((s, x) => s + x, 0) / ics.length, all: fo.w / fo.n, fa: fo.f / fo.n, top: tn ? tw / tn : null, ta: tn ? tf / tn : null });
    }
    return { bins, folds, all: N ? Wn / N : null, n: N, ic: folds.length ? folds.reduce((s, f) => s + f.ic, 0) / folds.length : -1 };
  };
  const tries = [0.01, 0.1, 1].map(l => Object.assign(evalLam(l), { lam: l })).sort((a, b) => b.ic - a.ic), best = tries[0];
  const nSym = meta.nSym, Kq = 8;
  best.bins.forEach(g => { g.r = g.n ? g.w / g.n : null; g.fa = g.n ? g.f / g.n : null; g.lift = g.n && best.all != null ? g.r - best.all : 0; g.ind = g.n * 5 / H; g.eff = g.n * 5 / (H * Math.sqrt(nSym)); g.liftS = g.lift * g.eff / (g.eff + Kq); });
  /* 기간마다 그 전 기록으로만 매긴 점수 (포트폴리오 백테스트용) */
  const oos = new Map();
  for (const [a, b] of FOLDS) { const cut = new Date(Date.parse(a) - H * 1.5 * 864e5).toISOString().slice(0, 10), tr = all.filter(o => o.d < cut); if (tr.length < 10000) continue; const m = Model.fitX(tr.map(o => o.rx), tr.map(o => o.yr), best.lam), q2 = quants(tr.map(o => Model.relLogit(m, o.rx))); for (const d of dates) { if (d < a || d > b) continue; const L = byD.get(d); if (L) L.forEach(o => { if (o.rx) oos.set(o.s + '|' + d, Model.pctlQ(q2, Model.relLogit(m, o.rx))); }); } }
  const rm = Model.fitX(all.map(o => o.rx), all.map(o => o.yr), best.lam), q = quants(all.map(o => Model.relLogit(rm, o.rx)));
  const lastD = lastRows.reduce((m2, r) => r.d > m2 ? r.d : m2, ''), recent = lastRows.filter(r => (Date.parse(lastD) - Date.parse(r.d)) / 864e5 <= 5);
  const qt = { d: lastD, Q: RK.map(j => Model.qOf(recent.map(r => r.x[j]), 20)) };
  const from3 = new Date(Date.parse(lastD) - 3.2 * 365 * 864e5).toISOString().slice(0, 10);
  const posFolds = best.folds.filter(f => f.ta != null && f.ta - f.fa > 0).length;
  const posIc = best.folds.filter(f => f.ic > 0).length, need = Math.ceil(best.folds.length * 0.75);
  const weak = best.ic < 0.02 || posFolds < need || posIc < need;
  return { v: 4, kind: 'rel', fe: meta.fe, at: meta.at, cls: 'stock', w: W, H, lam: best.lam, nSym, from: meta.from, to: meta.to, rm, q, cal: { bins: best.bins, all: best.all, folds: best.folds, H, ic: best.ic }, qt, qd: qd.filter(x => x[0] >= from3), weak, posFolds, posIc, pit: !!meta.pit, tries: tries.map(t => ({ lam: t.lam, ic: +t.ic.toFixed(4) })), _oos: oos };
}

async function main() {
  const { uni, usRaw, coinRaw, mkItems, failed, MK, inIdx, pit } = await loadAll();
  const classes = [['stock', mkItems(uni, usRaw, false), 7, 5], ['coin', mkItems(COINS, coinRaw, true), 2, 7]];
  let REL52 = null;
  const index = { at: new Date().toISOString(), v: 3, fe: Model.FE.map(f => f.k).join(','), failed: failed.slice(0, 80), nFailed: failed.length, cls: {} };
  for (const [c, items, stride, dpw] of classes) {
    const from = items.reduce((m, x) => x.b[0].d < m ? x.b[0].d : m, '9999'), to = items.reduce((m, x) => x.b[x.b.length - 1].d > m ? x.b[x.b.length - 1].d : m, '');
    index.cls[c] = { nSym: items.length, from, to, ws: [] };
    log(c, items.length, '종목', from, '-', to);
    for (const w of WEEKS) {
      if (ONLY.length && !ONLY.includes(w)) continue;
      if (Date.now() - T0 > 4.5 * 3600e3) { log('시간 초과로 멈춤'); break; }
      const H = Math.max(3, Math.round(w * dpw));
      if (c === 'stock') {
        const R = trainRel(items, w, MK, { nSym: items.length, fe: index.fe, at: index.at, from, to, pit }, inIdx);
        if (!R) { log(c, w, '실패'); continue; }
        const oos = R._oos; delete R._oos; if (w === 52) REL52 = oos;
        fs.writeFileSync(path.join(OUT, 'stockrel_' + w + '.json'), JSON.stringify(R));
        index.cls[c].ws.push({ w, H, lam: R.lam, ic: +R.cal.ic.toFixed(4), weak: R.weak, posFolds: R.posFolds, folds: R.cal.folds.map(f => ({ from: f.from, to: f.to, ic: +f.ic.toFixed(3), auc: +f.auc.toFixed(3), all: +f.all.toFixed(3), top: f.top == null ? null : +f.top.toFixed(3), fa: +f.fa.toFixed(4), ta: f.ta == null ? null : +f.ta.toFixed(4) })) });
        log('stock 시장대비', w + '주', 'lam', R.lam, 'IC', R.cal.ic.toFixed(3), R.weak ? '약함' : '쓸만함', R.cal.folds.map(f => f.from.slice(0, 4) + ':' + f.ic.toFixed(3) + '/' + ((f.ta - f.fa) * 100).toFixed(1) + '%p').join(' '));
        fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index));
        continue;
      }
      const at = items.map(x => Object.assign({}, x, { H, tr: stride * 2 }));
      const tn = Model.tune(at, [0.01, 0.03, 0.1, 0.3]).sort((a, b) => b.auc - a.auc), lam = tn[0].lam;
      const res = Model.build(items.map(x => Object.assign({}, x, { H, tr: stride })), lam);
      if (!res.ok) { log(c, w, '실패', res.why); continue; }
      const out = { v: 3, fe: index.fe, at: index.at, cls: c, w, H, lam, tune: tn, nSym: items.length, from, to, saved: res.saved };
      fs.writeFileSync(path.join(OUT, c + '_' + w + '.json'), JSON.stringify(out));
      const v = res.val, cal = res.cal;
      index.cls[c].ws.push({ w, H, lam, auc: v ? +v.auc.toFixed(3) : null, top: v ? +v.top.toFixed(3) : null, bot: v ? +v.bot.toFixed(3) : null, all: v ? +v.all.toFixed(3) : null, folds: cal ? cal.folds.map(f => ({ from: f.from, to: f.to, auc: +f.auc.toFixed(3), all: +f.all.toFixed(3), top: f.top == null ? null : +f.top.toFixed(3), fa: +f.fa.toFixed(4), ta: f.ta == null ? null : +f.ta.toFixed(4) })) : [], flip: res.flip, drop: (res.groups || []).filter(g => !g.kept).map(g => g.k) });
      log(c, w + '주', 'H', H, 'lam', lam, 'AUC', v && v.auc.toFixed(3), 'folds', cal && cal.folds.map(f => f.auc.toFixed(3)).join('/'));
      fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index));
    }
  }
  /* 위험 점수 + 비중 조절 백테스트 */
  for (const [c, items] of classes) {
    if (process.env.SKIP_RISK) break;
    const tab = riskTable(items, c, MK, c === 'stock' ? inIdx : null), best = { s: -9 }, bts = [];
    try { fs.writeFileSync(path.join(OUT, 'chart_' + c + '.json'), JSON.stringify(chartTest(tab, c))); } catch (e) { log('차트 점수 실패', e.message); }
    for (const [W, X] of c === 'stock' ? [[4, 0.15], [13, 0.2]] : [[4, 0.25], [13, 0.35]]) {
      const R = trainRisk(tab, c, W, X, { fe: index.fe, at: index.at }); if (!R) continue;
      fs.writeFileSync(path.join(OUT, 'risk_' + c + '_' + W + '.json'), JSON.stringify(R.out));
      const bt = backtest(tab, c, R, c === 'stock' ? REL52 : null); bts.push(bt);
      const sh = bt.folds.reduce((a, f) => a + f.RISK.sharpe - f.EW.sharpe, 0) / Math.max(1, bt.folds.length);
      if (sh > best.s) { best.s = sh; best.W = W; }
    }
    fs.writeFileSync(path.join(OUT, 'backtest_' + c + '.json'), JSON.stringify({ at: index.at, use: best.W, runs: bts }));
    index.cls[c].risk = { use: best.W };
    log('위험 기간 선택', c, best.W + '주');
  }
  try { fs.writeFileSync(path.join(OUT, 'biz.json'), JSON.stringify(await fetchBiz(uni))); index.biz = true; } catch (e) { log('기업 점수 실패', e.message); }
  fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index));
  log('끝', '실패', failed.length);
}
main().catch(e => { console.error(e); process.exit(1); });
