/* 시험: Yahoo 재무 데이터(quoteSummary)가 서버에서 받아지는지 */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const r0 = await fetch('https://fc.yahoo.com', { headers: { 'User-Agent': UA }, redirect: 'manual' });
const ck = (r0.headers.getSetCookie ? r0.headers.getSetCookie() : [r0.headers.get('set-cookie')]).filter(Boolean).map(x => x.split(';')[0]).join('; ');
console.log('cookie', r0.status, ck.slice(0, 30));
const cr = await (await fetch('https://query2.finance.yahoo.com/v1/test/getcrumb', { headers: { 'User-Agent': UA, Cookie: ck } })).text();
console.log('crumb', cr.slice(0, 20));
for (const s of ['PLTR', 'AAPL', 'IREN', 'BRK-B']) {
  const u = 'https://query2.finance.yahoo.com/v10/finance/quoteSummary/' + s + '?modules=financialData,defaultKeyStatistics,summaryDetail,earningsHistory,recommendationTrend&crumb=' + encodeURIComponent(cr);
  const r = await fetch(u, { headers: { 'User-Agent': UA, Cookie: ck } }); const j = await r.json().catch(() => null);
  const q = j && j.quoteSummary && j.quoteSummary.result && j.quoteSummary.result[0];
  console.log(s, r.status, q ? JSON.stringify({ rg: q.financialData?.revenueGrowth?.raw, pm: q.financialData?.profitMargins?.raw, pe: q.summaryDetail?.trailingPE?.raw, eh: (q.earningsHistory?.history || []).map(h => [h.epsActual?.raw, h.epsEstimate?.raw]), rec: (q.recommendationTrend?.trend || [])[0] }) : JSON.stringify(j).slice(0, 200));
}
