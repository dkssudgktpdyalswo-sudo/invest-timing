/* 실험: 위험 비중 조절 방식 비교 (현금 비중 하한 50% / 75% / 100%=현금 안 늘림) */
import { log, loadAll } from './lib.mjs';
import { riskTable, trainRisk, backtest } from './risk.mjs';
const { uni, usRaw, coinRaw, mkItems, MK, inIdx } = await loadAll();
const COINS = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'TRXUSDT', 'AVAXUSDT', 'LINKUSDT', 'DOTUSDT', 'LTCUSDT', 'BCHUSDT', 'XLMUSDT', 'ATOMUSDT', 'ETCUSDT', 'FILUSDT', 'NEARUSDT', 'APTUSDT', 'ARBUSDT', 'OPUSDT', 'SUIUSDT', 'INJUSDT', 'AAVEUSDT', 'UNIUSDT', 'HBARUSDT', 'ICPUSDT', 'VETUSDT', 'ALGOUSDT', 'SHIBUSDT'];
for (const [c, items, W, X] of [['stock', mkItems(uni, usRaw, false), 4, 0.15], ['coin', mkItems(COINS, coinRaw, true), 4, 0.25]]) {
  const tab = riskTable(items, c, MK, c === 'stock' ? inIdx : null), R = trainRisk(tab, c, W, X, { fe: '', at: '' });
  const bt = backtest(tab, c, R, null);
  bt.folds.forEach(f => log(c, f.from, Object.keys(f).filter(k => f[k] && f[k].cagr != null).map(k => k + ' 연' + (f[k].cagr * 100).toFixed(1) + '% 손실' + (f[k].mdd * 100).toFixed(0) + '% 샤프' + f[k].sharpe.toFixed(2)).join(' | ')));
}
log('실험 끝');
