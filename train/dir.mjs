/* 방향 점수 시험: 어떤 항목이 "앞으로 1년(3달) 동안 다른 종목보다 더 오를 종목"을 실제로 골라냈나.
   - 재무는 SEC 공시(그 날짜까지 실제로 공개된 숫자만)로, 실적 발표일은 SEC 8-K(2.02)로 계산 → 미래 정보 안 씀
   - 매달 S&P500(그 날짜 실제 구성 종목) 안에서 항목 순위와 그 뒤 수익 순위가 얼마나 맞는지(IC), 상위20%-하위20% 차이
   - 합친 점수는 각 기간보다 앞선 기록으로만 항목을 골라 매김(걸어가는 시험) */
import fs from 'node:fs';
import path from 'node:path';
import { log, OUT, loadAll } from './lib.mjs';

const ROOT = process.cwd(), DATA = path.join(ROOT, '.data', 'sec');
fs.mkdirSync(DATA, { recursive: true });
const UA_SEC = 'invest-timing research ' + (process.env.SEC_EMAIL || 'dkssudgktpdyalswo-sudo@users.noreply.github.com');
const UA_Y = 'Mozilla/5.0 (invest-timing trainer)';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(u, ua, tries = 4) {
  for (let k = 0; k < tries; k++) {
    try {
      const r = await fetch(u, { headers: { 'User-Agent': ua, Accept: 'application/json' } });
      if (r.status === 404) return null;
      if (r.status === 429 || r.status >= 500) { await sleep(2500 * (k + 1)); continue; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) { if (k === tries - 1) throw e; await sleep(1500 * (k + 1)); }
  }
  return null;
}
async function pool(list, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const k = i++; try { await fn(list[k], k); } catch (e) { /* 한 종목 실패는 건너뜀 */ } } })); }
const DAY = 864e5, dd = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;

/* ---- SEC: 분기 매출·순이익, 발행 주식 수, 실적 발표일 ---- */
const REV = ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'SalesRevenueNet', 'RevenueFromContractWithCustomerIncludingAssessedTax', 'SalesRevenueGoodsNet', 'SalesRevenueServicesNet', 'RevenuesNetOfInterestExpense'];
const NI = ['NetIncomeLoss', 'ProfitLoss', 'NetIncomeLossAvailableToCommonStockholdersBasic'];
function durFacts(gaap, tags) {
  const m = new Map();
  tags.forEach((t, pri) => {
    const u = gaap[t] && gaap[t].units && gaap[t].units.USD; if (!u) return;
    u.forEach(f => {
      if (!f.start || !f.end || !f.filed || !/^10-[QK]/.test(f.form || '')) return;
      const k = f.start + '|' + f.end, o = m.get(k);
      /* 같은 기간은 처음 공개된 숫자(나중 수정치 말고), 태그는 앞 순위 우선 */
      if (!o || f.filed < o.filed || (f.filed === o.filed && pri < o.pri)) m.set(k, { s: f.start, e: f.end, v: f.val, f: f.filed, pri });
    });
  });
  return [...m.values()];
}
/* 3달짜리 분기 + (1년 - 9달)로 4분기 만들기 */
function quarters(F) {
  const Q = new Map(), add = (e, v, f) => { const o = Q.get(e); if (!o || f < o.f) Q.set(e, { e, v, f }); };
  F.forEach(x => { const d = dd(x.s, x.e); if (d >= 80 && d <= 100) add(x.e, x.v, x.f); });
  F.forEach(x => {
    const d = dd(x.s, x.e); if (d < 350 || d > 380) return;
    const nine = F.find(y => Math.abs(dd(y.s, x.s)) <= 6 && dd(y.s, y.e) >= 260 && dd(y.s, y.e) <= 285);
    if (nine) { add(x.e, x.v - nine.v, x.f > nine.f ? x.f : nine.f); return; }
    const qs = [...Q.values()].filter(q => dd(x.s, q.e) > 60 && dd(q.e, x.e) > 60);
    if (qs.length === 3) add(x.e, x.v - qs.reduce((s, q) => s + q.v, 0), x.f);
  });
  return [...Q.values()].sort((a, b) => a.e < b.e ? -1 : 1);
}
function shareFacts(facts) {
  const u = facts.dei && facts.dei.EntityCommonStockSharesOutstanding && facts.dei.EntityCommonStockSharesOutstanding.units && facts.dei.EntityCommonStockSharesOutstanding.units.shares;
  if (!u) return [];
  const g = new Map(); u.forEach(f => { if (!f.end || !f.filed) return; const k = f.accn + '|' + f.end; const o = g.get(k) || { e: f.end, f: f.filed, v: 0 }; o.v += f.val; g.set(k, o); });
  return [...g.values()].filter(x => x.v > 0).sort((a, b) => a.f < b.f ? -1 : 1);
}
async function secFor(sym, cik) {
  const cf = path.join(DATA, sym.replace(/[^A-Z0-9-]/gi, '_') + '.json');
  try { const c = JSON.parse(fs.readFileSync(cf, 'utf8')); if (c.at && Date.now() - Date.parse(c.at) < 6 * DAY) return c; } catch (e) { /* 없음 */ }
  const C = String(cik).padStart(10, '0');
  const facts = await get('https://data.sec.gov/api/xbrl/companyfacts/CIK' + C + '.json', UA_SEC); await sleep(120);
  const out = { at: new Date().toISOString(), rev: [], ni: [], sh: [], earn: [] };
  if (facts && facts.facts) {
    const gaap = facts.facts['us-gaap'] || {};
    out.rev = quarters(durFacts(gaap, REV)); out.ni = quarters(durFacts(gaap, NI)); out.sh = shareFacts(facts.facts);
  }
  /* 실적 발표일: 8-K 중 2.02(실적 발표) */
  const sub = await get('https://data.sec.gov/submissions/CIK' + C + '.json', UA_SEC); await sleep(120);
  if (sub && sub.filings) {
    const take = r => { if (!r || !r.form) return; r.form.forEach((f, i) => { if (/^8-K/.test(f) && /2\.02/.test(r.items[i] || '')) out.earn.push(r.filingDate[i]); }); };
    take(sub.filings.recent);
    for (const fl of (sub.filings.files || []).slice(0, 4)) { take(await get('https://data.sec.gov/submissions/' + fl.name, UA_SEC)); await sleep(120); }
    out.earn = [...new Set(out.earn)].sort();
  }
  fs.writeFileSync(cf, JSON.stringify(out));
  return out;
}
async function splitsFor(sym) {
  const u = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(sym.replace(/\./g, '-')) + '?period1=0&period2=' + Math.floor(Date.now() / 1000) + '&interval=3mo&events=split';
  const j = await get(u, UA_Y), r = j && j.chart && j.chart.result && j.chart.result[0], sp = r && r.events && r.events.splits;
  return sp ? Object.values(sp).map(s => ({ d: new Date(s.date * 1000).toISOString().slice(0, 10), r: s.numerator / s.denominator })).filter(s => s.r > 0) : [];
}

/* ---- 항목 계산 (그 날짜 d에 알 수 있던 것만) ---- */
const lastIdx = (A, d) => { let lo = 0, hi = A.length - 1, r = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (A[m].f < d) { r = m; lo = m + 1; } else hi = m - 1; } return r; };
function known(Q, d) { return Q.filter(q => q.f < d); }
function findQ(K, end, back) { const t = Date.parse(end) - back * DAY; return K.find(q => Math.abs(Date.parse(q.e) - t) <= 25 * DAY) || null; }
function ttm(K, end) { const qs = [0, 91, 182, 273].map(b => findQ(K, end, b)); return qs.every(Boolean) ? qs.reduce((s, q) => s + q.v, 0) : null; }
function fundAt(S, d, price, splitAdj) {
  const o = {}; if (!S) return o;
  const R = known(S.rev, d); if (R.length) {
    const L = R[R.length - 1];
    if (dd(L.e, d) <= 200) {
      const y = findQ(R, L.e, 365); if (y && y.v > 0 && L.v > 0) o.revg = L.v / y.v - 1;
      const P = findQ(R, L.e, 91), Py = P && findQ(R, P.e, 365); if (o.revg != null && P && Py && Py.v > 0 && P.v > 0) o.revacc = o.revg - (P.v / Py.v - 1);
      const tr = ttm(R, L.e), N = known(S.ni, d), tn = N.length ? ttm(N, L.e) : null;
      if (tr && tr > 0 && tn != null) {
        o.margin = Math.max(-1, Math.min(1, tn / tr));
        const L4 = findQ(R, L.e, 365), tr4 = L4 && ttm(R, L4.e), tn4 = L4 && ttm(N, L4.e);
        if (tr4 && tr4 > 0 && tn4 != null) o.mchg = o.margin - Math.max(-1, Math.min(1, tn4 / tr4));
      }
      const si = lastIdx(S.sh, d);
      if (tr && tr > 0 && si >= 0 && dd(S.sh[si].e, d) <= 200) { const sh = S.sh[si].v * splitAdj(S.sh[si].e); if (sh > 0) o.sy = tr / (sh * price); }
    }
  }
  return o;
}

/* 같은 날 종목들 사이 순위 상관 (스피어만) */
function rk(a) { const o = a.map((x, i) => [x, i]).sort((p, q) => p[0] - q[0]), R = new Array(a.length); o.forEach((x, j) => R[x[1]] = j); return R; }
function spear(a, b) { const A = rk(a), B = rk(b), m = (a.length - 1) / 2; let s = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { s += (A[i] - m) * (B[i] - m); x += (A[i] - m) ** 2; y += (B[i] - m) ** 2; } return x && y ? s / Math.sqrt(x * y) : 0; }

const FAC = [
  { k: 'mom12', t: '최근 12달 흐름 (직전 1달 빼고)', g: 'price' },
  { k: 'mom6', t: '최근 6달 흐름 (직전 1달 빼고)', g: 'price' },
  { k: 'hi52', t: '1년 최고가와 가까운 정도', g: 'price' },
  { k: 'rev1', t: '최근 1달 덜 오른 정도 (되돌림)', g: 'price' },
  { k: 'lowvol', t: '덜 흔들리는 정도', g: 'price' },
  { k: 'ear', t: '실적 발표 때 주가 반응 (시장 대비)', g: 'earn' },
  { k: 'revg', t: '매출 성장 (1년 전 같은 분기 대비)', g: 'fund' },
  { k: 'revacc', t: '매출 성장이 빨라지는 정도', g: 'fund' },
  { k: 'margin', t: '순이익률 (최근 1년)', g: 'fund' },
  { k: 'mchg', t: '순이익률 개선 (1년 전 대비)', g: 'fund' },
  { k: 'sy', t: '싼 정도 (매출 ÷ 시가총액)', g: 'fund' }
];
const FOLDS = [['2014-01-01', '2016-12-31'], ['2017-01-01', '2019-12-31'], ['2020-01-01', '2022-12-31'], ['2023-01-01', '2099-12-31']];

async function main() {
  const { uni, usRaw, MK, inIdx, pit } = await loadAll();
  const Qb = MK.us.raw, qd = Qb.map(x => x.d), qc = Qb.map(x => x.c), qIdx = new Map(qd.map((d, i) => [d, i]));
  const SD = qd.map((d, i) => [d, i]).filter(([d, i]) => d >= '2011-01-01' && i % 21 === 0).map(x => x[0]);
  log('시험 날짜', SD.length, SD[0], '-', SD[SD.length - 1]);

  /* SEC 번호 */
  /* SEC가 막히면 재무·발표일 항목 없이 주가 항목만 시험 */
  let tk = null; const CIK = {};
  try { tk = await get('https://www.sec.gov/files/company_tickers.json', UA_SEC); } catch (e) { log('SEC 목록 실패 → 재무 항목 빼고 진행', e.message); }
  Object.values(tk || {}).forEach(x => { CIK[x.ticker.toUpperCase()] = x.cik_str; });
  const SEC = {}, SPL = {}; let nOk = 0;
  await pool(uni.map((u, k) => ({ u, k })), 4, async ({ u, k }) => {
    const c = CIK[u.sym.replace(/\./g, '-').toUpperCase()]; if (!c) return;
    SEC[u.sym] = await secFor(u.sym, c); nOk++; if (k % 100 === 0) log('SEC', k, '/', uni.length);
  });
  await pool(uni, 4, async u => { SPL[u.sym] = await splitsFor(u.sym); await sleep(80); });
  const withRev = Object.values(SEC).filter(s => s.rev.length >= 8).length, withE = Object.values(SEC).filter(s => s.earn.length >= 8).length;
  log('SEC 받음', nOk, '매출 8분기+', withRev, '발표일 8개+', withE);

  /* 날짜별 행 */
  const byD = new Map(SD.map(d => [d, []]));
  uni.forEach((u, k) => {
    const b = usRaw[k]; if (!b || b.err || !Array.isArray(b) || b.length < 300) return;
    const c = b.map(x => x.c), h = b.map(x => x.h), idx = new Map(b.map((x, i) => [x.d, i])), S = SEC[u.sym], sp = SPL[u.sym] || [];
    const splitAdj = e => sp.reduce((m, s) => s.d > e ? m * s.r : m, 1);
    const E = S && S.earn.length ? S.earn : null;
    for (const d of SD) {
      const i = idx.get(d); if (i == null || i < 260) continue;
      if (!inIdx(u.sym, d)) continue;
      const f12 = i + 252 < c.length ? c[i + 252] / c[i] - 1 : null, f3 = i + 63 < c.length ? c[i + 63] / c[i] - 1 : null;
      if (f12 == null && f3 == null) continue;
      let hm = 0; for (let t = i - 251; t <= i; t++) if (h[t] > hm) hm = h[t];
      let s1 = 0, s2 = 0; for (let t = i - 251; t <= i; t++) { const r = Math.log(c[t] / c[t - 1]); s1 += r; s2 += r * r; }
      const sd = Math.sqrt(Math.max(0, s2 / 252 - (s1 / 252) ** 2));
      const o = { s: u.sym, f12, f3, vol: sd, mom12: c[i - 21] / c[i - 252] - 1, mom6: c[i - 21] / c[i - 126] - 1, hi52: hm ? c[i] / hm : null, rev1: -(c[i] / c[i - 21] - 1), lowvol: -sd };
      if (E) {
        /* 그 날 전 마지막 발표(최근 70거래일 안): 발표 전날 종가 → 발표 다음 날 종가, 나스닥 같은 기간 빼기 */
        let e = null; for (let t = E.length - 1; t >= 0; t--) if (E[t] < d) { e = E[t]; break; }
        if (e) { let ke = i; while (ke > 0 && b[ke - 1].d >= e) ke--; if (b[ke].d >= e && ke >= 1 && ke + 1 < i && i - ke <= 70) { const q0 = qIdx.get(b[ke - 1].d), q1 = qIdx.get(b[ke + 1].d); if (q0 != null && q1 != null) o.ear = Math.log(c[ke + 1] / c[ke - 1]) - Math.log(qc[q1] / qc[q0]); } }
      }
      Object.assign(o, fundAt(S, d, c[i], splitAdj));
      byD.get(d).push(o);
    }
  });
  const cover = {}; FAC.forEach(f => { let n = 0, t = 0; byD.forEach(L => { t += L.length; n += L.filter(o => o[f.k] != null && isFinite(o[f.k])).length; }); cover[f.k] = +(n / Math.max(1, t)).toFixed(3); });
  log('채워진 비율', JSON.stringify(cover));

  /* 항목별: 날짜마다 IC, 상위-하위 차이 (전체 / 많이 흔들리는 종목만) */
  function evalKey(get, sub, H) {
    const per = [];
    for (const [d, L0] of byD) {
      let L = L0.filter(o => o[H] != null); if (sub) { const vs = L.map(o => o.vol).sort((a, b) => a - b), cut = vs[Math.floor(vs.length * 0.7)]; L = L.filter(o => o.vol >= cut); }
      const V = L.map(o => [get(o), o[H]]).filter(x => x[0] != null && isFinite(x[0]));
      if (V.length < (sub ? 25 : 60)) continue;
      const ic = spear(V.map(x => x[0]), V.map(x => x[1])), srt = V.slice().sort((a, b) => b[0] - a[0]), n5 = Math.floor(V.length / 5);
      const top = srt.slice(0, n5).reduce((s, x) => s + x[1], 0) / n5, bot = srt.slice(-n5).reduce((s, x) => s + x[1], 0) / n5;
      per.push({ d, ic, sp: top - bot });
    }
    return per;
  }
  const summ = per => {
    const fo = FOLDS.map(([a, b]) => { const L = per.filter(x => x.d >= a && x.d <= b); return L.length ? { from: a.slice(0, 4), n: L.length, ic: +(L.reduce((s, x) => s + x.ic, 0) / L.length).toFixed(4), sp: +(L.reduce((s, x) => s + x.sp, 0) / L.length).toFixed(4) } : null; }).filter(Boolean);
    const L = per.filter(x => x.d >= FOLDS[0][0]);
    return { n: L.length, ic: L.length ? +(L.reduce((s, x) => s + x.ic, 0) / L.length).toFixed(4) : null, sp: L.length ? +(L.reduce((s, x) => s + x.sp, 0) / L.length).toFixed(4) : null, pos: L.length ? +(L.filter(x => x.ic > 0).length / L.length).toFixed(3) : null, folds: fo };
  };
  const res = {};
  for (const f of FAC) {
    const g = o => o[f.k];
    res[f.k] = { t: f.t, g: f.g, cover: cover[f.k], y1: summ(evalKey(g, false, 'f12')), y1hv: summ(evalKey(g, true, 'f12')), m3: summ(evalKey(g, false, 'f3')), _p: evalKey(g, false, 'f12') };
    const r = res[f.k];
    log(f.k, '1년 IC', r.y1.ic, '차이', r.y1.sp, '기간별', r.y1.folds.map(x => x.from + ':' + x.ic).join(' '), '| 흔들리는 종목 IC', r.y1hv.ic, r.y1hv.folds.map(x => x.from + ':' + x.ic).join(' '), '| 3달 IC', r.m3.ic);
  }

  /* 합친 점수: 각 기간 시작 1년 전까지의 기록으로만 항목·방향을 고름 → 그 기간에 시험 */
  const pct = (L, k) => { const V = L.map((o, j) => [o[k], j]).filter(x => x[0] != null && isFinite(x[0])).sort((a, b) => a[0] - b[0]); const out = new Array(L.length).fill(null); V.forEach((x, r) => out[x[1]] = V.length > 1 ? r / (V.length - 1) : 0.5); return out; };
  const P = new Map(); for (const [d, L] of byD) { const M = {}; FAC.forEach(f => { M[f.k] = pct(L, f.k); }); P.set(d, M); }
  function combo(pick) { /* pick: [{k, sgn}] */
    return o => { const L = byD.get(o._d), M = P.get(o._d), j = o._j; let s = 0, n = 0; pick.forEach(p => { const v = M[p.k][j]; if (v != null) { s += p.sgn > 0 ? v : 1 - v; n++; } }); return n >= Math.ceil(pick.length / 2) ? s / n : null; };
  }
  for (const [d, L] of byD) L.forEach((o, j) => { o._d = d; o._j = j; });
  const walk = { folds: [], picks: [] }, wper = [], wperHv = [];
  for (const [a, b] of FOLDS) {
    const cut = new Date(Date.parse(a) - 380 * DAY).toISOString().slice(0, 10);
    const pick = FAC.map(f => { const L = res[f.k]._p.filter(x => x.d < cut); if (L.length < 18) return null; const ic = L.reduce((s, x) => s + x.ic, 0) / L.length, pos = L.filter(x => x.ic > 0).length / L.length; return Math.abs(ic) >= 0.02 && (ic > 0 ? pos : 1 - pos) >= 0.55 ? { k: f.k, sgn: Math.sign(ic), ic: +ic.toFixed(3) } : null; }).filter(Boolean);
    walk.picks.push({ from: a.slice(0, 4), pick });
    if (!pick.length) continue;
    const g = combo(pick), keep = x => x.d >= a && x.d <= b;
    wper.push(...evalKey(g, false, 'f12').filter(keep)); wperHv.push(...evalKey(g, true, 'f12').filter(keep));
  }
  walk.y1 = summ(wper); walk.y1hv = summ(wperHv);
  log('합친 점수(걸어가는 시험) 고른 항목', JSON.stringify(walk.picks));
  log('합친 점수 1년 IC', walk.y1.ic, '차이', walk.y1.sp, walk.y1.folds.map(x => x.from + ':' + x.ic + '/' + (x.sp * 100).toFixed(1) + '%p').join(' '), '| 흔들리는 종목', walk.y1hv.ic, walk.y1hv.folds.map(x => x.from + ':' + x.ic).join(' '));

  /* 정해 둔 조합(학습 없이 연구에서 알려진 방향)도 같이 */
  const FIX = { price: [{ k: 'mom12', sgn: 1 }, { k: 'hi52', sgn: 1 }], all: [{ k: 'mom12', sgn: 1 }, { k: 'hi52', sgn: 1 }, { k: 'ear', sgn: 1 }, { k: 'revacc', sgn: 1 }, { k: 'mchg', sgn: 1 }, { k: 'margin', sgn: 1 }, { k: 'sy', sgn: 1 }] };
  const fixed = {};
  for (const [nm, pk] of Object.entries(FIX)) { const g = combo(pk); fixed[nm] = { y1: summ(evalKey(g, false, 'f12')), y1hv: summ(evalKey(g, true, 'f12')), m3: summ(evalKey(g, false, 'f3')) }; log('정해 둔 조합', nm, '1년 IC', fixed[nm].y1.ic, '차이', fixed[nm].y1.sp, fixed[nm].y1.folds.map(x => x.from + ':' + x.ic).join(' '), '| 흔들리는', fixed[nm].y1hv.ic, '| 3달', fixed[nm].m3.ic); }

  FAC.forEach(f => delete res[f.k]._p);
  const out = { v: 1, at: new Date().toISOString(), pit, nSym: uni.length, nDates: SD.length, secOk: nOk, withRev, withE, fac: res, walk, fixed };
  fs.writeFileSync(path.join(OUT, 'dir_test.json'), JSON.stringify(out, null, 1));
  log('끝');
}
main().catch(e => { console.error(e); process.exit(1); });
