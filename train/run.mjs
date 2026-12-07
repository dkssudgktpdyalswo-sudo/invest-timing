import fs from 'node:fs';
import path from 'node:path';
import { Model, WEEKS, log, T0, OUT, ONLY, COINS, loadAll } from './lib.mjs';

async function main() {
  const { uni, usRaw, coinRaw, mkItems, failed } = await loadAll();
  const classes = [['stock', mkItems(uni, usRaw, false), 7, 5], ['coin', mkItems(COINS, coinRaw, true), 2, 7]];
  const index = { at: new Date().toISOString(), v: 3, fe: Model.FE.map(f => f.k).join(','), failed: failed.slice(0, 80), nFailed: failed.length, cls: {} };
  for (const [c, items, stride, dpw] of classes) {
    const from = items.reduce((m, x) => x.b[0].d < m ? x.b[0].d : m, '9999'), to = items.reduce((m, x) => x.b[x.b.length - 1].d > m ? x.b[x.b.length - 1].d : m, '');
    index.cls[c] = { nSym: items.length, from, to, ws: [] };
    log(c, items.length, '종목', from, '-', to);
    for (const w of WEEKS) {
      if (ONLY.length && !ONLY.includes(w)) continue;
      if (Date.now() - T0 > 4.5 * 3600e3) { log('시간 초과로 멈춤'); break; }
      const H = Math.max(3, Math.round(w * dpw));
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
  fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index));
  log('끝', '실패', failed.length);
}
main().catch(e => { console.error(e); process.exit(1); });
