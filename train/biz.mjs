/* 기업 점수: Yahoo 재무 데이터로 전 종목 점수를 매겨 평균·분포를 만듦 (점수 계산은 index.html의 Ctx.bizScore 그대로) */
import { Ctx, log } from './lib.mjs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const raw = v => v && typeof v === 'object' ? (v.raw != null && isFinite(v.raw) ? +v.raw : null) : null;
export async function fetchBiz(uni) {
  const r0 = await fetch('https://fc.yahoo.com', { headers: { 'User-Agent': UA }, redirect: 'manual' });
  const ck = (r0.headers.getSetCookie ? r0.headers.getSetCookie() : [r0.headers.get('set-cookie')]).filter(Boolean).map(x => x.split(';')[0]).join('; ');
  const cr = await (await fetch('https://query2.finance.yahoo.com/v1/test/getcrumb', { headers: { 'User-Agent': UA, Cookie: ck } })).text();
  if (!cr || cr.length > 40) throw new Error('crumb 실패');
  const one = async sym => {
    const u = 'https://query2.finance.yahoo.com/v10/finance/quoteSummary/' + encodeURIComponent(sym.replace(/\./g, '-')) + '?modules=financialData,summaryDetail,earningsHistory,recommendationTrend&crumb=' + encodeURIComponent(cr);
    for (let k = 0; k < 3; k++) {
      const r = await fetch(u, { headers: { 'User-Agent': UA, Cookie: ck } });
      if (r.status === 429 || r.status >= 500) { await sleep(3000 * (k + 1)); continue; }
      const j = await r.json().catch(() => null), q = j && j.quoteSummary && j.quoteSummary.result && j.quoteSummary.result[0];
      if (!q) return null;
      const fd = q.financialData || {}, sd = q.summaryDetail || {};
      const eps = (q.earningsHistory && q.earningsHistory.history || []).map(h => { const a = raw(h.epsActual), e = raw(h.epsEstimate); return { a, e, sp: a != null && e != null && e !== 0 ? (a - e) / Math.abs(e) * 100 : null }; }).filter(x => x.a != null && x.e != null).reverse();
      const rec = (q.recommendationTrend && q.recommendationTrend.trend || []).map(t => ({ strongBuy: t.strongBuy, buy: t.buy, hold: t.hold, sell: t.sell, strongSell: t.strongSell }));
      const met = {}, rg = raw(fd.revenueGrowth), pm = raw(fd.profitMargins), pe = raw(sd.trailingPE);
      if (rg != null) met.revenueGrowthTTMYoy = rg * 100; if (pm != null) met.netProfitMarginTTM = pm * 100; if (pe != null) met.peTTM = pe;
      if (pe == null && pm != null && pm < 0) met.peTTM = -1;
      return { eps, rec, met };
    }
    return null;
  };
  const S = {}, out = []; let k = 0, fail = 0;
  const q = uni.slice(), work = async () => { while (q.length) { const u = q.shift(); k++; try { const f = await one(u.sym); const b = f && Ctx.bizScore(f); if (b) { S[u.sym] = { s: b.score, se: u.se || null, f }; out.push(b.score); } else fail++; } catch (e) { fail++; } if (k % 100 === 0) log('기업 정보', k, '/', uni.length); await sleep(150); } };
  await Promise.all([work(), work(), work()]);
  if (out.length < 100) throw new Error('기업 점수 너무 적음 ' + out.length);
  const srt = out.slice().sort((a, b) => a - b), Q = []; for (let i = 0; i <= 100; i++) Q.push(srt[Math.round(i / 100 * (srt.length - 1))]);
  const avg = out.reduce((a, b) => a + b, 0) / out.length, sec = {};
  Object.values(S).forEach(x => { if (!x.se) return; const g = sec[x.se] || (sec[x.se] = { n: 0, t: 0 }); g.n++; g.t += x.s; });
  Object.keys(sec).forEach(k2 => { sec[k2] = { n: sec[k2].n, avg: +(sec[k2].t / sec[k2].n).toFixed(1) }; });
  log('기업 점수', out.length, '종목', '평균', avg.toFixed(1), '실패', fail);
  return { at: new Date().toISOString(), n: out.length, avg: +avg.toFixed(1), q: Q, sec, s: S };
}
