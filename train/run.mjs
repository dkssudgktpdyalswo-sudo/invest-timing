/* 서버 학습: 미국 주식 수백 종목·코인 수십 개로 기간별 점수 기준을 배우고 앞으로 걸어가는 시험(백테스트)을 돌려 out/에 저장.
   점수 계산 코드는 index.html 안의 core·model·ctx를 그대로 씀 (앱과 똑같은 계산). */
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const ROOT = process.cwd(), DATA = path.join(ROOT, '.data'), OUT = path.join(ROOT, 'out');
fs.mkdirSync(DATA, { recursive: true }); fs.mkdirSync(OUT, { recursive: true });
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const G = {}; vm.createContext(G);
for (const id of ['core', 'model', 'ctx']) vm.runInContext(html.match(new RegExp('<script id="' + id + '">([\\s\\S]*?)</script>'))[1], G);
const { Core, Model, Ctx } = G;
const grab = re => JSON.parse(html.match(re)[1].replace(/'/g, '"'));
const CRYPTO = grab(/const CRYPTO_STOCKS = (\[[^\]]*\]);/), WEEKS = grab(/const WEEKS = (\[[^\]]*\]);/);
const T0 = Date.now(), log = (...a) => console.log(((Date.now() - T0) / 1000).toFixed(0) + 's', ...a);
const ONLY = (process.env.ONLY_W || '').split(',').filter(Boolean).map(Number);
const MAX_SYM = +process.env.MAX_SYM || 0;

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getJSON(u, tries = 4) {
  for (let k = 0; k < tries; k++) {
    try {
      const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (invest-timing trainer)', Accept: 'application/json' } });
      if (r.status === 429 || r.status >= 500) { await sleep(2000 * (k + 1)); continue; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) { if (k === tries - 1) throw e; await sleep(1500 * (k + 1)); }
  }
  throw new Error('failed ' + u);
}
async function getText(u) { const r = await fetch(u); if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }
const pack = raw => raw.map(x => [x.d, x.o, x.h, x.l, x.c, x.v]);
const unpack = a => a.map(x => ({ d: x[0], o: x[1], h: x[2], l: x[3], c: x[4], v: x[5] }));
function readCache(k) { try { return unpack(JSON.parse(fs.readFileSync(path.join(DATA, k + '.json'), 'utf8'))); } catch (e) { return null; } }
function writeCache(k, raw) { fs.writeFileSync(path.join(DATA, k + '.json'), JSON.stringify(pack(raw))); }
/* 겹치는 날 가격이 15% 넘게 다르면(분할 등) 전부 다시 받음 */
function merge(old, neu) {
  if (!old || !old.length) return neu;
  const m = new Map(old.map(x => [x.d, x])); let bad = false;
  neu.forEach(x => { const o = m.get(x.d); if (o && Math.abs(x.c / o.c - 1) > 0.15) bad = true; });
  if (bad) return null;
  neu.forEach(x => m.set(x.d, x));
  return [...m.values()].sort((a, b) => a.d < b.d ? -1 : 1);
}
const todayUTC = () => new Date().toISOString().slice(0, 10);
async function yahoo(sym, from) {
  const ys = sym.replace(/\./g, '-'), u = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(ys) + '?period1=' + from + '&period2=' + Math.floor(Date.now() / 1000) + '&interval=1d&events=split';
  const j = await getJSON(u), r = j && j.chart && j.chart.result && j.chart.result[0];
  if (!r || !r.timestamp) throw new Error('no data');
  const off = (r.meta && r.meta.gmtoffset) || 0, q = r.indicators.quote[0];
  const raw = r.timestamp.map((t, i) => ({ d: new Date((t + off) * 1000).toISOString().slice(0, 10), o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume[i] || 0 }))
    .filter(x => x.c != null && x.o != null && x.h != null && x.l != null && x.c > 0);
  return Core.clean(raw);
}
async function usBars(sym) {
  const k = 'us_' + sym.replace(/[^A-Z0-9.-]/gi, '_'), old = readCache(k);
  let raw = null;
  if (old && old.length > 300) {
    const from = Math.floor(Date.parse(old[old.length - 1].d) / 1000) - 10 * 86400;
    try { raw = merge(old, await yahoo(sym, from)); } catch (e) { raw = old; }
  }
  if (!raw) raw = await yahoo(sym, 0);
  /* 미국 장 마감(21:00 UTC) 전이면 오늘 막대는 아직 안 끝난 것 */
  if (new Date().getUTCHours() < 21 && raw.length && raw[raw.length - 1].d === todayUTC()) raw = raw.slice(0, -1);
  raw = raw.slice(-5000); writeCache(k, raw); return raw;
}
async function binBars(sym) {
  const k = 'bn_' + sym, old = readCache(k);
  let all = [], end = '';
  const inc = old && old.length > 300;
  for (let p = 0; p < (inc ? 1 : 4); p++) {
    const j = await getJSON('https://data-api.binance.vision/api/v3/klines?symbol=' + sym + '&interval=1d&limit=' + (inc ? 60 : 1000) + end);
    if (!Array.isArray(j) || !j.length) break;
    all = j.concat(all); if (j.length < 1000) break; end = '&endTime=' + (j[0][0] - 1);
  }
  all = all.filter(x => x[0] + 864e5 <= Date.now());
  let raw = Core.clean(all.map(x => ({ d: new Date(x[0]).toISOString().slice(0, 10), o: +x[1], h: +x[2], l: +x[3], c: +x[4], v: +x[5] })));
  if (inc) raw = merge(old, raw) || raw;
  writeCache(k, raw); return raw;
}
async function pool(list, n, fn) { const out = new Array(list.length); let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const k = i++; try { out[k] = await fn(list[k], k); } catch (e) { out[k] = { err: String(e.message || e) }; } } })); return out; }
const dOf = ms => new Date(ms).toISOString().slice(0, 10);

/* ---- 종목 목록 ---- */
function parseCSV(t) { const rows = []; let row = [], cur = '', q = false; for (let i = 0; i < t.length; i++) { const ch = t[i]; if (q) { if (ch === '"' && t[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === ',') { row.push(cur); cur = ''; } else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; } else if (ch !== '\r') cur += ch; } if (cur || row.length) { row.push(cur); rows.push(row); } return rows; }
const GICS = { 'Information Technology': 'XLK', 'Financials': 'XLF', 'Energy': 'XLE', 'Health Care': 'XLV', 'Consumer Discretionary': 'XLY', 'Industrials': 'XLI', 'Utilities': 'XLU', 'Real Estate': 'XLRE', 'Communication Services': 'XLC', 'Materials': 'XLB', 'Consumer Staples': 'XLP' };
const EXTRA = { PLTR: 'XLK', CRCL: 'XLF', CRDO: 'SMH', IREN: null, RKLB: 'XLI', ARM: 'SMH', ASML: 'SMH', TSM: 'SMH', MRVL: 'SMH', ALAB: 'SMH', SHOP: 'XLK', MELI: 'XLY', PDD: 'XLY', SNOW: 'XLK', NET: 'XLK', DDOG: 'XLK', ZS: 'XLK', MDB: 'XLK', TEAM: 'XLK', WDAY: 'XLK', TTD: 'XLC', APP: 'XLK', ASTS: 'XLC', SOFI: 'XLF', AFRM: 'XLF', HOOD: 'XLF', COIN: 'XLF', MSTR: 'XLK', MARA: null, RIOT: null, CLSK: null, HUT: null, CIFR: null, WULF: null, CORZ: null, BTDR: null, GLXY: 'XLF', IONQ: 'XLK', RGTI: 'XLK', OKLO: 'XLU', SMR: 'XLI', NBIS: 'XLK', CRWV: 'XLK', RDDT: 'XLC', RBLX: 'XLC', U: 'XLK', SE: 'XLY', NU: 'XLF', BABA: 'XLY', JD: 'XLY', BIDU: 'XLC', DUOL: 'XLK', CELH: 'XLP' };
const ETFS = ['QQQ', 'HYG', 'IEF', 'IWM', 'UUP', 'SPY', 'RSP', 'VIXY', 'SMH', 'XLK', 'XLF', 'XLE', 'XLV', 'XLY', 'XLI', 'XLU', 'XLRE', 'XLC', 'XLB', 'XLP'];
const COINS = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'TRXUSDT', 'AVAXUSDT', 'LINKUSDT', 'DOTUSDT', 'LTCUSDT', 'BCHUSDT', 'XLMUSDT', 'ATOMUSDT', 'ETCUSDT', 'FILUSDT', 'NEARUSDT', 'APTUSDT', 'ARBUSDT', 'OPUSDT', 'SUIUSDT', 'INJUSDT', 'AAVEUSDT', 'UNIUSDT', 'HBARUSDT', 'ICPUSDT', 'VETUSDT', 'ALGOUSDT', 'SHIBUSDT'];

async function main() {
  const failed = [];
  let uni = [];
  try {
    const rows = parseCSV(await getText('https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv')), hd = rows[0];
    const iS = hd.indexOf('Symbol'), iG = hd.indexOf('GICS Sector'), iSub = hd.indexOf('GICS Sub-Industry');
    rows.slice(1).forEach(r => { if (r[iS]) uni.push({ sym: r[iS].trim(), se: /semiconductor/i.test(r[iSub] || '') ? 'SMH' : GICS[r[iG]] || null }); });
  } catch (e) { log('S&P 목록 실패', e.message); }
  Object.keys(EXTRA).forEach(sy => { if (!uni.some(x => x.sym === sy)) uni.push({ sym: sy, se: EXTRA[sy] }); });
  if (MAX_SYM) uni = uni.slice(0, MAX_SYM);
  log('미국 주식', uni.length, '종목');

  const etf = {};
  await pool(ETFS, 3, async sy => { etf[sy] = await usBars(sy); });
  const btc = await binBars('BTCUSDT');
  const EXT = {};
  try { const j = await getJSON('https://api.alternative.me/fng/?limit=0&format=json'); EXT.fng = Core.clean((j.data || []).map(x => ({ d: dOf(+x.timestamp * 1000), c: Math.max(0.5, +x.value), o: 0, h: 0, l: 0 }))); } catch (e) { log('fng 실패'); }
  try { const j = await getJSON('https://stablecoins.llama.fi/stablecoincharts/all'); EXT.stable = Core.clean((Array.isArray(j) ? j : []).map(x => ({ d: dOf(+x.date * 1000), c: (x.totalCirculatingUSD && x.totalCirculatingUSD.peggedUSD) || 0 }))); } catch (e) { log('stable 실패'); }
  try { const j = await getJSON('https://api.blockchain.info/charts/hash-rate?timespan=10years&sampled=false&format=json'); EXT.hash = Core.clean((j.values || []).map(x => ({ d: dOf(x.x * 1000), c: +x.y }))); } catch (e) { log('hash 실패'); }
  log('기준 데이터', Object.keys(etf).filter(k => etf[k] && etf[k].length).length, 'ETF · BTC', btc.length, '· EXT', Object.keys(EXT).join(','));

  const W = d => ({ raw: d, partial: false });
  const MK = { us: W(etf.QQQ), binance: W(btc) };
  ETFS.forEach(sy => { if (etf[sy] && etf[sy].length) MK['etf_' + sy] = W(etf[sy]); });

  const usRaw = await pool(uni, 4, async (u, k) => { const b = await usBars(u.sym); if (k % 50 === 0) log('주식 받는 중', k, '/', uni.length); return b; });
  const coinRaw = await pool(COINS, 3, sy => binBars(sy));
  log('받기 끝');

  const ROWS = 4000;
  const mkItems = (list, raws, coin) => list.map((u, k) => {
    const r = raws[k]; if (!r || r.err || !Array.isArray(r)) { failed.push((coin ? u : u.sym) + (r && r.err ? ': ' + r.err : '')); return null; }
    const it = coin ? { id: 'binance:' + u, sym: u, src: 'binance' } : { id: 'us:' + u.sym, sym: u.sym, src: 'us' };
    const bars = Ctx.trimGap(r, coin).bars; if (bars.length < 400) return null;
    const cx = Ctx.build(it, bars, { MK, EXT, XB: {}, coin, linked: !coin && CRYPTO.includes(u.sym), se: coin ? null : u.se, earn: null });
    const off = Math.max(0, bars.length - ROWS), b = bars.slice(off);
    Object.keys(cx).forEach(k2 => { if (k2 !== 'earn' && cx[k2]) cx[k2] = cx[k2].slice(off); });
    return { id: it.id, b, ctx: cx, lite: true };
  }).filter(Boolean);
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
