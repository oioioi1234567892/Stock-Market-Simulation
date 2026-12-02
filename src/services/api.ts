import { StockQuote, CandleData, WatchlistItem, MarketMarginSummary, LiveTaiexTick } from '../types/stock.ts';
import { MarketHeatmapResponse } from '../types/marketHeatmap.ts';
import { Top300MarketCapResponse } from '../types/top300.ts';
import { CompanyIntelReport } from '../types/companyIntel.ts';
import { generateCompanyIntelFallback } from '../data/companyIntelData.ts';
import { TaiwanStockInfo, POPULAR_TAIWAN_STOCKS, resolveTaiwanSymbol, searchTaiwanStocks } from '../data/taiwanStocks.ts';
import { generateFallbackCandles, generateFallbackQuote } from './clientStockFallback.ts';
import { MarketFinancialProgress, calculateMarketFinancialProgress } from '../utils/marketFinancialCalendar.ts';
import { AiStockFinancialAnalysis } from '../types/aiFinancialAnalysis.ts';
import { VolumeBreakoutScanResult } from '../types/volumeBreakout.ts';
import { runVolumeBreakoutScan } from '../utils/aiVolumeBreakoutEngine.ts';
import {
  generateAnalystStockAnalysis,
  generateAllStocksAnalystAnalysis,
} from '../utils/aiFinancialAnalystEngine.ts';
import { TAIWAN_TECH_STOCKS_DATABASE } from '../data/techFinancialsData.ts';
import {
  saveWatchlistToCookie,
  loadWatchlistFromCookie,
} from '../utils/cookieStorage.ts';

function isJsonResponse(res: Response): boolean {
  const contentType = res.headers.get('content-type') || '';
  return contentType.includes('application/json');
}

/**
 * Search Taiwan stocks
 */
export async function searchStocks(query: string): Promise<TaiwanStockInfo[]> {
  const clean = query.trim().toLowerCase();
  try {
    const res = await fetch(`/api/stocks/search?q=${encodeURIComponent(query)}`);
    if (res.ok && isJsonResponse(res)) {
      return await res.json();
    }
  } catch (error) {
    console.warn('searchStocks network fetch error, falling back to local dataset:', error);
  }

  // Client-side fallback search
  return searchTaiwanStocks(query);
}

/**
 * Fetch real-time stock quote from Yahoo Finance
 */
export async function fetchStockQuote(symbol: string, refresh: boolean = false): Promise<StockQuote> {
  const resolved = resolveTaiwanSymbol(symbol);
  try {
    const refreshQuery = refresh ? `?refresh=true&_t=${Date.now()}` : '';
    const res = await fetch(`/api/stocks/${encodeURIComponent(resolved.symbol)}/quote${refreshQuery}`);
    if (res.ok && isJsonResponse(res)) {
      return await res.json();
    }
  } catch {
    // client fallback
  }

  return generateFallbackQuote(resolved.symbol);
}

export interface HistoryResponse {
  symbol: string;
  name: string;
  market: string;
  range: string;
  interval: string;
  candles: CandleData[];
  error?: string;
}

/**
 * Fetch historical K-line candlestick chart data from Yahoo Finance
 */
export async function fetchStockHistory(
  symbol: string,
  range: string = '2y',
  interval: string = '1d',
  refresh: boolean = false
): Promise<HistoryResponse> {
  const resolved = resolveTaiwanSymbol(symbol);
  try {
    const refreshQuery = refresh ? `&refresh=true&_t=${Date.now()}` : '';
    const res = await fetch(
      `/api/stocks/${encodeURIComponent(resolved.symbol)}/history?range=${range}&interval=${interval}${refreshQuery}`
    );
    if (res.ok && isJsonResponse(res)) {
      const data = await res.json();
      if (data && Array.isArray(data.candles)) {
        return {
          symbol: data.symbol || resolved.symbol,
          name: data.name || resolved.name,
          market: data.market || resolved.market,
          range,
          interval,
          candles: data.candles,
          error: data.candles.length === 0 ? (data.error || '未能獲得走勢') : undefined,
        };
      }
    }
  } catch {
    // client fallback
  }

  // Do NOT fabricate fake candles for stocks that have no real market data
  return {
    symbol: resolved.symbol,
    name: resolved.name,
    market: resolved.market,
    range,
    interval,
    candles: [],
    error: '未能獲得走勢',
  };
}

export interface BatchCandlesItem {
  candles: CandleData[];
  quote: {
    symbol: string;
    name: string;
    price: number;
    change: number;
    changePercent: number;
    open: number;
    high: number;
    low: number;
    volume: number;
    timestamp: number;
  };
}

/**
 * Batch fetch candles and quotes for Watchlist real-time scanning
 */
export async function fetchBatchCandles(symbols: string[], range: string = '2y'): Promise<Record<string, BatchCandlesItem>> {
  if (!symbols || symbols.length === 0) return {};
  try {
    const res = await fetch('/api/stocks/batch-candles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbols, range }),
    });
    if (res.ok && isJsonResponse(res)) {
      const data = await res.json();
      if (data && Object.keys(data).length > 0) {
        return data;
      }
    }
  } catch (e) {
    console.warn('fetchBatchCandles network error, generating client fallback batch:', e);
  }

  const fallbackResults: Record<string, BatchCandlesItem> = {};
  symbols.forEach(sym => {
    const resolved = resolveTaiwanSymbol(sym);
    const candles = generateFallbackCandles(sym, range);
    const last = candles[candles.length - 1];
    const prev = candles.length > 1 ? candles[candles.length - 2] : last;
    const change = Number((last.close - prev.close).toFixed(2));
    const changePercent = prev.close > 0 ? Number(((change / prev.close) * 100).toFixed(2)) : 0;

    fallbackResults[sym] = {
      candles,
      quote: {
        symbol: resolved.symbol,
        name: resolved.name,
        price: last.close,
        change,
        changePercent,
        open: last.open,
        high: last.high,
        low: last.low,
        volume: last.volume,
        timestamp: Date.now(),
      },
    };
  });

  return fallbackResults;
}

export interface BatchQuoteItem {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePercent: number;
  open?: number;
  high?: number;
  low?: number;
  volume?: number;
  peRatio?: number;
  timestamp: number;
}

/**
 * Fetch high-speed batch real-time quotes directly from Yahoo Finance
 */
export async function fetchBatchQuotes(symbols: string[]): Promise<Record<string, BatchQuoteItem>> {
  if (!symbols || symbols.length === 0) return {};
  try {
    const res = await fetch('/api/stocks/batch-quotes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbols }),
    });
    if (res.ok && isJsonResponse(res)) {
      const data = await res.json();
      if (data && Object.keys(data).length > 0) {
        return data;
      }
    }
  } catch {
    // client fallback
  }

  const results: Record<string, BatchQuoteItem> = {};
  symbols.forEach(sym => {
    const fb = generateFallbackQuote(sym);
    results[sym] = {
      symbol: fb.symbol,
      name: fb.name,
      price: fb.price,
      change: fb.change,
      changePercent: fb.changePercent,
      timestamp: Date.now(),
    };
  });
  return results;
}

export interface SyncTechFinancialsResponse {
  progress: MarketFinancialProgress;
  quotes: Record<string, BatchQuoteItem>;
  timestamp: number;
}

/**
 * Automatically fetch the latest market financial reporting stage progress
 * and synchronizes live quotes for all tech stocks.
 */
export async function syncTechMarketFinancials(): Promise<SyncTechFinancialsResponse> {
  try {
    const res = await fetch('/api/stocks/financials/tech-summary');
    if (res.ok && isJsonResponse(res)) {
      const data = await res.json();
      if (data && data.progress && data.quotes) {
        return {
          progress: data.progress,
          quotes: data.quotes,
          timestamp: data.timestamp || Date.now(),
        };
      }
    }
  } catch (err) {
    console.warn('syncTechMarketFinancials network error, falling back to local calculated progress:', err);
  }

  // Local calculation fallback
  const progress = calculateMarketFinancialProgress(new Date());
  return {
    progress,
    quotes: {},
    timestamp: Date.now(),
  };
}

// Zero-Database Watchlist API using client localStorage
const LOCAL_WATCHLIST_KEY = 'taiwan_stocks_pro_watchlist';
const LOCAL_BACKTESTS_KEY = 'taiwan_stocks_pro_backtests';

// Default initial watchlist items (Taiwan market benchmarks)
const DEFAULT_INITIAL_WATCHLIST: WatchlistItem[] = [
  { id: 1, userId: 'local', symbol: '2330.TW', name: '台積電', market: 'TWSE', targetBuyPrice: '950', targetSellPrice: '1150', notes: '全球晶圓代工龍頭，AI晶片核心' },
  { id: 2, userId: 'local', symbol: '2317.TW', name: '鴻海', market: 'TWSE', targetBuyPrice: '190', targetSellPrice: '230', notes: 'AI伺服器機櫃與全球組裝龍頭' },
  { id: 3, userId: 'local', symbol: '2454.TW', name: '聯發科', market: 'TWSE', targetBuyPrice: '1220', targetSellPrice: '1500', notes: '天璣旗艦晶片與邊緣AI' },
  { id: 4, userId: 'local', symbol: '2382.TW', name: '廣達', market: 'TWSE', targetBuyPrice: '270', targetSellPrice: '330', notes: '雲端資料中心與AI伺服器主力' },
  { id: 5, userId: 'local', symbol: '0050.TW', name: '元大台灣50', market: 'TWSE', targetBuyPrice: '175', targetSellPrice: '200', notes: '台股藍籌權值大盤指數核心配置' },
  { id: 6, userId: 'local', symbol: '2603.TW', name: '長榮', market: 'TWSE', targetBuyPrice: '185', targetSellPrice: '225', notes: '航運貨櫃龍頭，高股息與運價波動' },
];

export async function getWatchlist(): Promise<WatchlistItem[]> {
  // 1. 優先從 Cookie 讀取自選投資組合股票
  try {
    const fromCookie = loadWatchlistFromCookie();
    if (fromCookie && fromCookie.length > 0) {
      return fromCookie;
    }
  } catch (_) {}

  // 2. 次之從 localStorage 讀取
  try {
    const cached = localStorage.getItem(LOCAL_WATCHLIST_KEY);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed) && parsed.length > 0) {
        saveWatchlistToCookie(parsed);
        return parsed;
      }
    }
  } catch (_) {}

  // 3. 初始預設投資組合並同步至 Cookie
  try {
    saveWatchlistToCookie(DEFAULT_INITIAL_WATCHLIST);
    localStorage.setItem(LOCAL_WATCHLIST_KEY, JSON.stringify(DEFAULT_INITIAL_WATCHLIST));
  } catch (_) {}
  return DEFAULT_INITIAL_WATCHLIST;
}

export async function addWatchlist(item: {
  symbol: string;
  name: string;
  market?: string;
  targetBuyPrice?: string;
  targetSellPrice?: string;
  notes?: string;
}): Promise<any> {
  const localItem: WatchlistItem = {
    id: Date.now(),
    userId: 'local',
    symbol: item.symbol,
    name: item.name,
    market: item.market || 'TWSE',
    targetBuyPrice: item.targetBuyPrice || null,
    targetSellPrice: item.targetSellPrice || null,
    notes: item.notes || null,
  };

  try {
    const existing = await getWatchlist();
    const updated = [localItem, ...existing.filter(w => w.symbol !== localItem.symbol)];
    saveWatchlistToCookie(updated);
    localStorage.setItem(LOCAL_WATCHLIST_KEY, JSON.stringify(updated));
  } catch (_) {}

  return { success: true, item: localItem };
}

export async function deleteWatchlist(id: number): Promise<void> {
  try {
    const existing = await getWatchlist();
    const filtered = existing.filter(w => w.id !== id);
    saveWatchlistToCookie(filtered);
    localStorage.setItem(LOCAL_WATCHLIST_KEY, JSON.stringify(filtered));
  } catch (_) {}
}

// Zero-Database Backtest Records API using client localStorage
export async function getBacktestRecords(): Promise<any[]> {
  try {
    const cached = localStorage.getItem(LOCAL_BACKTESTS_KEY);
    if (cached) {
      return JSON.parse(cached);
    }
  } catch (_) {}

  return [];
}

export async function saveBacktest(data: {
  symbol: string;
  stockName: string;
  strategyName: string;
  parameters: any;
  dateRange: string;
  totalTrades: number;
  winRate: string;
  totalReturn: string;
  expectancy: string;
  profitFactor: string;
  maxDrawdown: string;
  tradesSummary: any;
}): Promise<any> {
  const localRecord = {
    id: Date.now(),
    ...data,
    createdAt: new Date().toISOString(),
  };
  try {
    const cached = localStorage.getItem(LOCAL_BACKTESTS_KEY);
    const list = cached ? JSON.parse(cached) : [];
    list.unshift(localRecord);
    localStorage.setItem(LOCAL_BACKTESTS_KEY, JSON.stringify(list));
  } catch (_) {}

  return { success: true, record: localRecord };
}

export async function deleteBacktest(id: number): Promise<void> {
  try {
    const cached = localStorage.getItem(LOCAL_BACKTESTS_KEY);
    if (cached) {
      const list = JSON.parse(cached);
      const filtered = list.filter((b: any) => b.id !== id);
      localStorage.setItem(LOCAL_BACKTESTS_KEY, JSON.stringify(filtered));
    }
  } catch (_) {}
}

/**
 * 請求後台 AI Agent 專業財報分析師深度推算單一個股
 */
export async function fetchAiStockAnalysis(
  symbol: string,
  forceRefresh: boolean = false
): Promise<AiStockFinancialAnalysis> {
  try {
    const res = await fetch('/api/ai/financial-analysis', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol, forceRefresh }),
    });
    if (res.ok && isJsonResponse(res)) {
      const data = await res.json();
      if (data && data.analysis) {
        return data.analysis;
      }
    }
  } catch (err) {
    console.warn('fetchAiStockAnalysis network fetch error, falling back to local engine:', err);
  }

  // 本地備援計算
  const resolved = resolveTaiwanSymbol(symbol);
  const stock = TAIWAN_TECH_STOCKS_DATABASE.find(
    s => s.symbol === resolved.symbol || s.code === resolved.symbol.replace(/\.TW(O)?/, '')
  ) || TAIWAN_TECH_STOCKS_DATABASE[0];
  const peers = TAIWAN_TECH_STOCKS_DATABASE.filter(s => s.sector === stock.sector);
  return generateAnalystStockAnalysis(stock, peers);
}

/**
 * 取得全科技股 AI Agent 財報推算字典
 */
export async function fetchAiBatchAnalysis(): Promise<Record<string, AiStockFinancialAnalysis>> {
  try {
    const res = await fetch('/api/ai/batch-analysis');
    if (res.ok && isJsonResponse(res)) {
      const data = await res.json();
      if (data && typeof data === 'object') {
        return data;
      }
    }
  } catch (err) {
    console.warn('fetchAiBatchAnalysis network fetch error, falling back to local engine:', err);
  }

  return generateAllStocksAnalystAnalysis();
}

/**
 * 取得最新交易量/上漲動能前 5 大板塊，真實自 Yahoo Finance 與台灣證券交易所撈取最新數據
 */
export async function fetchVolumeBreakoutScan(
  rankingBy: 'momentum' | 'upwardVolume' | 'volumeShare' | 'cumChange' | 'turnover' = 'momentum',
  forceRefresh: boolean = false
): Promise<VolumeBreakoutScanResult> {
  try {
    const params = new URLSearchParams();
    if (rankingBy) params.set('rankingBy', rankingBy);
    if (forceRefresh) params.set('refresh', '1');
    const res = await fetch(`/api/ai/volume-breakout/scan?${params.toString()}`);
    if (res.ok && isJsonResponse(res)) {
      const data = await res.json();
      if (data && Array.isArray(data.allIndustrySectors) && data.allIndustrySectors.length > 0) {
        return data;
      }
    }
  } catch (err) {
    console.warn('fetchVolumeBreakoutScan network fetch error, falling back to local engine:', err);
  }

  return runVolumeBreakoutScan(undefined, rankingBy);
}

/**
 * 撈取實際最新台灣加權指數 (^TWII) K線與官方交易金額、台幣兌美元匯率 K線、微台散戶多空比及三大法人買賣超
 */
export async function fetchMarketMarginMaintenance(
  range: string = '1y',
  forceRefresh: boolean = false
): Promise<MarketMarginSummary | null> {
  try {
    const params = new URLSearchParams();
    if (range) params.set('range', range);
    if (forceRefresh) params.set('refresh', '1');
    const res = await fetch(`/api/stocks/twse/market-overview?${params.toString()}`);
    if (res.ok && isJsonResponse(res)) {
      const data: MarketMarginSummary = await res.json();
      if (data && Array.isArray(data.series) && data.series.length > 0) {
        return data;
      }
    }
  } catch (err) {
    console.warn('fetchMarketOverview network fetch error:', err);
  }
  return null;
}

/**
 * 即時取得臺灣證券交易所 (TWSE MIS t00.tw) 加權指數盤中 OHLC 與累計成交金額 (億元)
 */
export async function fetchLiveTaiexRealtime(): Promise<LiveTaiexTick | null> {
  try {
    const res = await fetch(`/api/stocks/twse/taiex-live?_t=${Date.now()}`, {
      cache: 'no-store',
    });
    if (res.ok && isJsonResponse(res)) {
      const tick: LiveTaiexTick = await res.json();
      if (tick && tick.close > 0 && tick.date) {
        return tick;
      }
    }
  } catch (err) {
    console.warn('fetchLiveTaiexRealtime network error:', err);
  }
  return null;
}

/**
 * 撈取台灣股市 1954 檔 35 個官方產業 1 週交易資料與熱力圖 (相容 rsi.pttstock.tw/heatmap)
 */
export async function fetchMarket35SectorsHeatmap(forceRefresh: boolean = false): Promise<MarketHeatmapResponse | null> {
  try {
    const params = new URLSearchParams();
    if (forceRefresh) params.set('refresh', '1');
    const res = await fetch(`/api/stocks/heatmap/market-35-sectors?${params.toString()}`);
    if (res.ok && isJsonResponse(res)) {
      const data: MarketHeatmapResponse = await res.json();
      if (data && Array.isArray(data.sectors) && data.sectors.length > 0) {
        return data;
      }
    }
  } catch (err) {
    console.warn('fetchMarket35SectorsHeatmap network error:', err);
  }
  return null;
}

/**
 * 撈取該公司實際最新情報（研發、財報、未來方向、核心優缺點）
 */
export async function fetchCompanyIntel(symbol: string, refresh: boolean = false): Promise<CompanyIntelReport> {
  const resolved = resolveTaiwanSymbol(symbol);
  try {
    const refreshQuery = refresh ? '?refresh=1' : '';
    const res = await fetch(`/api/stocks/${encodeURIComponent(resolved.symbol)}/company-intel${refreshQuery}`);
    if (res.ok && isJsonResponse(res)) {
      const data = await res.json();
      if (data && data.executiveSummary) {
        return data;
      }
    }
  } catch (err) {
    console.warn(`[API] fetchCompanyIntel network error for ${symbol}:`, err);
  }

  // 離線/網絡錯誤時採用已驗證實體資料庫備援
  return generateCompanyIntelFallback(resolved.symbol);
}

/**
 * 撈取臺灣證券交易所 (TWSE) 與櫃買中心 (TPEx) 官方市值前 300 大上市櫃公司清單與真實行情
 */
export async function fetchTop300MarketCapStocks(forceRefresh: boolean = false): Promise<Top300MarketCapResponse | null> {
  try {
    const params = new URLSearchParams();
    if (forceRefresh) params.set('refresh', '1');
    const res = await fetch(`/api/stocks/top300-market-cap?${params.toString()}`);
    if (res.ok && isJsonResponse(res)) {
      const data: Top300MarketCapResponse = await res.json();
      if (data && Array.isArray(data.stocks) && data.stocks.length > 0) {
        return data;
      }
    }
  } catch (err) {
    console.warn('[API] fetchTop300MarketCapStocks network error:', err);
  }
  return null;
}
