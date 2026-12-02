import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  MarketMarginSummary,
  DailyMarketMarginPoint,
  DailyFxCandlePoint,
  DailyMarketInstitutionalMoney,
} from '../types/stock.ts';
import { fetchMarketMarginMaintenance, fetchLiveTaiexRealtime } from '../services/api.ts';
import {
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  RefreshCw,
  CandlestickChart,
  DollarSign,
  Calendar,
  Users,
  ArrowDown,
  ArrowUp,
  BarChart3,
  Radio,
  Maximize2,
  Minimize2,
} from 'lucide-react';

interface MarketMarginMaintenanceProps {
  onSelectStock?: (symbol: string, name: string) => void;
}

type InstParty = 'total' | 'foreign' | 'trust' | 'dealer';
type PartyKey = 'foreign' | 'trust' | 'dealer';

const PARTY_COLORS: Record<PartyKey, { label: string; color: string }> = {
  foreign: { label: '外資', color: '#3b82f6' },
  trust: { label: '投信', color: '#f97316' },
  dealer: { label: '自營商', color: '#a855f7' },
};

export const MarketMarginMaintenance: React.FC<MarketMarginMaintenanceProps> = () => {
  const [data, setData] = useState<MarketMarginSummary | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Section anchor references for fast mobile navigation
  const taiexSectionRef = useRef<HTMLDivElement>(null);
  const fxSectionRef = useRef<HTMLDivElement>(null);
  const retailSectionRef = useRef<HTMLDivElement>(null);

  // Hover / Touch / Zoom / Pan / Long-Press Lock state for TAIEX K-line + Turnover chart (matches InteractiveChart.tsx)
  const [taiexVisibleCount, setTaiexVisibleCount] = useState<number>(75);
  const [taiexOffsetRight, setTaiexOffsetRight] = useState<number>(0);
  const [taiexHoverIndex, setTaiexHoverIndex] = useState<number | null>(null);
  const [isTaiexCrosshairLocked, setIsTaiexCrosshairLocked] = useState<boolean>(false);
  const [taiexLongPressRing, setTaiexLongPressRing] = useState<{
    x: number;
    y: number;
    progress: number;
    exiting: boolean;
  } | null>(null);
  const [isTaiexFullscreen, setIsTaiexFullscreen] = useState<boolean>(false);
  const taiexChartSvgRef = useRef<SVGSVGElement>(null);

  const isTaiexCrosshairLockedRef = useRef<boolean>(false);
  useEffect(() => {
    isTaiexCrosshairLockedRef.current = isTaiexCrosshairLocked;
  }, [isTaiexCrosshairLocked]);

  const taiexIsDraggingRef = useRef<boolean>(false);
  const taiexStartXRef = useRef<number>(0);
  const taiexStartOffsetRef = useRef<number>(0);

  // Hover / Touch tracking for USD/TWD FX K-line chart
  const [fxHoverIndex, setFxHoverIndex] = useState<number | null>(null);
  const fxChartSvgRef = useRef<SVGSVGElement>(null);

  // Hover / Touch tracking for interactive crosshair on retail sentiment chart
  const [activeRetailIndex, setActiveRetailIndex] = useState<number | null>(null);
  const retailChartSvgRef = useRef<SVGSVGElement>(null);

  // 30-day Institutional Net Buy/Sell Stacked Bar Chart controls
  const [instParty, setInstParty] = useState<InstParty>('total');
  const [activeInstDate, setActiveInstDate] = useState<string | null>(null);
  const instBarSvgRef = useRef<SVGSVGElement>(null);

  // Real-time live polling state for TAIEX K-line & Turnover chart
  const [isAutoLive, setIsAutoLive] = useState<boolean>(true);
  const [liveCountdown, setLiveCountdown] = useState<number>(5);
  const [liveTime, setLiveTime] = useState<string | null>(null);
  const [isMarketOpenLive, setIsMarketOpenLive] = useState<boolean>(false);
  const [liveFlashDir, setLiveFlashDir] = useState<'up' | 'down' | null>(null);
  const [isSyncingTick, setIsSyncingTick] = useState<boolean>(false);
  const lastLiveCloseRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);

  const loadData = useCallback(async (forceRefresh: boolean = false) => {
    try {
      if (forceRefresh) setIsRefreshing(true);
      else setIsLoading(true);
      setError(null);

      const res = await fetchMarketMarginMaintenance('1y', forceRefresh);
      if (res && res.series && res.series.length > 0) {
        setData(res);
        lastLiveCloseRef.current = res.currentTaiex;
        setTaiexOffsetRight(0);
        setTaiexHoverIndex(null);
        setIsTaiexCrosshairLocked(false);
        isTaiexCrosshairLockedRef.current = false;
        setFxHoverIndex(null);
        setActiveRetailIndex(null);
      } else {
        setError('未能取得大盤K線、匯率與籌碼資料，請稍候重試');
      }
    } catch (e: any) {
      console.error('Failed to load market overview data:', e);
      setError('連線失敗，請檢查網路連線');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  const syncLiveTaiexTick = useCallback(async () => {
    try {
      setIsSyncingTick(true);
      const tick = await fetchLiveTaiexRealtime();
      if (!tick) return;

      setLiveTime(tick.time);
      setIsMarketOpenLive(Boolean(tick.isMarketOpen && !tick.isSettled));

      const prevTrackedClose = lastLiveCloseRef.current;
      if (prevTrackedClose !== null && tick.close !== prevTrackedClose) {
        setLiveFlashDir(tick.close > prevTrackedClose ? 'up' : 'down');
        if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = window.setTimeout(() => setLiveFlashDir(null), 900);
      }
      lastLiveCloseRef.current = tick.close;

      setData((prevData) => {
        if (!prevData || !prevData.series || prevData.series.length === 0) return prevData;

        const nextSeries = [...prevData.series];
        const lastIdx = nextSeries.length - 1;
        const lastPt = nextSeries[lastIdx];

        let updatedLastPt: DailyMarketMarginPoint;
        if (lastPt.date === tick.date) {
          updatedLastPt = {
            ...lastPt,
            taiexOpen: tick.open || lastPt.taiexOpen,
            taiexHigh: Math.max(lastPt.taiexHigh, tick.high),
            taiexLow: lastPt.taiexLow > 0 ? Math.min(lastPt.taiexLow, tick.low) : tick.low,
            taiexClose: tick.close,
            taiexChange: tick.change,
            taiexChangePct: tick.changePct,
            taiexTurnoverYi: tick.turnoverYi > 0 ? tick.turnoverYi : lastPt.taiexTurnoverYi,
          };
          nextSeries[lastIdx] = updatedLastPt;
        } else if (tick.date > lastPt.date) {
          updatedLastPt = {
            date: tick.date,
            taiexOpen: tick.open,
            taiexHigh: tick.high,
            taiexLow: tick.low,
            taiexClose: tick.close,
            taiexChange: tick.change,
            taiexChangePct: tick.changePct,
            taiexTurnoverYi: tick.turnoverYi,
            retailRatio: lastPt.retailRatio,
            retailLong: lastPt.retailLong,
            retailShort: lastPt.retailShort,
            retailNet: lastPt.retailNet,
            retailTotalOI: lastPt.retailTotalOI,
          };
          nextSeries.push(updatedLastPt);
        } else {
          return prevData;
        }

        // Recalculate MA5 & MA20 for the updated latest candle
        const idxNow = nextSeries.length - 1;
        const sub5 = nextSeries.slice(Math.max(0, idxNow - 4), idxNow + 1);
        const sub20 = nextSeries.slice(Math.max(0, idxNow - 19), idxNow + 1);
        nextSeries[idxNow] = {
          ...nextSeries[idxNow],
          taiexMa5: Number((sub5.reduce((s, p) => s + p.taiexClose, 0) / sub5.length).toFixed(2)),
          taiexMa20: Number((sub20.reduce((s, p) => s + p.taiexClose, 0) / sub20.length).toFixed(2)),
        };

        const validTurnovers = nextSeries.filter((s) => s.taiexTurnoverYi > 0);
        const latestT = validTurnovers[validTurnovers.length - 1];
        const prevT = validTurnovers.length > 1 ? validTurnovers[validTurnovers.length - 2] : latestT;
        const currentTurnoverYi = latestT ? latestT.taiexTurnoverYi : prevData.currentTurnoverYi;
        const turnoverChangeYi =
          latestT && prevT
            ? Number((latestT.taiexTurnoverYi - prevT.taiexTurnoverYi).toFixed(2))
            : prevData.turnoverChangeYi;
        const last5T = validTurnovers.slice(-5);
        const avg5dTurnoverYi =
          last5T.length > 0
            ? Number((last5T.reduce((sum, s) => sum + s.taiexTurnoverYi, 0) / last5T.length).toFixed(2))
            : prevData.avg5dTurnoverYi;

        return {
          ...prevData,
          latestDate: nextSeries[idxNow].date,
          currentTaiex: tick.close,
          taiexChange: tick.change,
          taiexChangePct: tick.changePct,
          currentTurnoverYi,
          turnoverChangeYi,
          avg5dTurnoverYi,
          series: nextSeries,
        };
      });
    } finally {
      setIsSyncingTick(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Initial sync of TWSE MIS real-time tick once market-overview data finishes loading
  useEffect(() => {
    if (!isLoading && data && !liveTime) {
      syncLiveTaiexTick();
    }
  }, [isLoading, data, liveTime, syncLiveTaiexTick]);

  // Real-time 5-second auto-update loop for TAIEX K-line & turnover chart
  useEffect(() => {
    if (!isAutoLive || isLoading) return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setLiveCountdown((prev) => {
        if (prev <= 1) {
          syncLiveTaiexTick();
          return 5;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isAutoLive, isLoading, syncLiveTaiexTick]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  // Visible window slice for TAIEX K-line & Turnover Chart (mirrors InteractiveChart.tsx)
  const taiexWindow = useMemo(() => {
    const full = data?.series || [];
    const total = full.length;
    if (total === 0) {
      return {
        visibleSeries: [] as DailyMarketMarginPoint[],
        total: 0,
        clampedVisible: 0,
        clampedOffset: 0,
        isLatestVisible: true,
      };
    }
    const minVis = Math.min(15, total);
    const clampedVisible = Math.max(minVis, Math.min(total, taiexVisibleCount));
    const maxOffset = Math.max(0, total - clampedVisible);
    const clampedOffset = Math.max(0, Math.min(maxOffset, taiexOffsetRight));
    const end = total - clampedOffset;
    const start = Math.max(0, end - clampedVisible);
    return {
      visibleSeries: full.slice(start, end),
      total,
      clampedVisible,
      clampedOffset,
      isLatestVisible: end === total,
    };
  }, [data, taiexVisibleCount, taiexOffsetRight]);

  const taiexVisibleSeries = taiexWindow.visibleSeries;
  const taiexTotalBars = taiexWindow.total;
  const taiexClampedVisible = taiexWindow.clampedVisible;
  const taiexClampedOffset = taiexWindow.clampedOffset;

  // Active point for TAIEX K-line & Turnover Chart
  const activeTaiexPoint: DailyMarketMarginPoint | null = useMemo(() => {
    if (taiexVisibleSeries.length === 0) return null;
    if (taiexHoverIndex !== null) {
      const safeIdx = Math.min(taiexVisibleSeries.length - 1, Math.max(0, taiexHoverIndex));
      return taiexVisibleSeries[safeIdx];
    }
    return taiexVisibleSeries[taiexVisibleSeries.length - 1];
  }, [taiexVisibleSeries, taiexHoverIndex]);

  // Active point for USD/TWD FX K-line Chart
  const activeFxPoint: DailyFxCandlePoint | null = useMemo(() => {
    const fx = data?.usdTwdSeries;
    if (!fx || fx.length === 0) return null;
    if (fxHoverIndex !== null && fx[fxHoverIndex]) {
      return fx[fxHoverIndex];
    }
    return fx[fx.length - 1];
  }, [data, fxHoverIndex]);

  // Active point for Retail Sentiment Chart
  const activeRetailPoint: DailyMarketMarginPoint | null = useMemo(() => {
    if (!data || !data.series || data.series.length === 0) return null;
    if (activeRetailIndex !== null && data.series[activeRetailIndex]) {
      return data.series[activeRetailIndex];
    }
    return data.series[data.series.length - 1];
  }, [data, activeRetailIndex]);

  // Chart metrics for TAIEX K-Line & Turnover Chart (dynamically scaled to visible slice)
  const taiexChartMetrics = useMemo(() => {
    if (taiexVisibleSeries.length < 2) return null;

    const series = taiexVisibleSeries;
    const count = series.length;
    const lows = series.map((s) => s.taiexLow || s.taiexClose);
    const highs = series.map((s) => s.taiexHigh || s.taiexClose);
    const ma20s = series.map((s) => s.taiexMa20 ?? s.taiexClose);
    const minPrice = Math.min(...lows, ...ma20s);
    const maxPrice = Math.max(...highs, ...ma20s);
    const pad = (maxPrice - minPrice) * 0.08 || 300;
    const yPriceMin = Math.max(0, Math.floor((minPrice - pad) / 200) * 200);
    const yPriceMax = Math.ceil((maxPrice + pad) / 200) * 200;

    const maxTurnover = Math.max(1000, ...series.map((s) => s.taiexTurnoverYi || 0));
    const yTurnoverMax = Math.ceil((maxTurnover * 1.1) / 500) * 500;

    return {
      count,
      yPriceMin,
      yPriceMax,
      yTurnoverMax,
      minPrice,
      maxPrice,
    };
  }, [taiexVisibleSeries]);

  // Chart metrics for USD/TWD FX K-Line Chart
  const fxChartMetrics = useMemo(() => {
    const fx = data?.usdTwdSeries;
    if (!fx || fx.length < 2) return null;

    const count = fx.length;
    const lows = fx.map((c) => c.low);
    const highs = fx.map((c) => c.high);
    const ma20s = fx.map((c) => c.ma20 ?? c.close);
    const minFx = Math.min(...lows, ...ma20s);
    const maxFx = Math.max(...highs, ...ma20s);
    const pad = (maxFx - minFx) * 0.08 || 0.2;
    const yFxMin = Number((minFx - pad).toFixed(3));
    const yFxMax = Number((maxFx + pad).toFixed(3));

    return {
      count,
      yFxMin,
      yFxMax,
      minFx,
      maxFx,
    };
  }, [data]);

  // Chart metrics for Retail Sentiment Chart (加權指數 vs 微台散戶多空比)
  const retailChartMetrics = useMemo(() => {
    if (!data || !data.series || data.series.length < 2) return null;

    const series = data.series;
    const count = series.length;

    const taiexValues = series.map((s) => s.taiexClose);
    const minTaiex = Math.min(...taiexValues);
    const maxTaiex = Math.max(...taiexValues);
    const taiexPadding = (maxTaiex - minTaiex) * 0.08 || 500;
    const yTaiexMin = Math.max(0, Math.floor((minTaiex - taiexPadding) / 500) * 500);
    const yTaiexMax = Math.ceil((maxTaiex + taiexPadding) / 500) * 500;

    // Centered Retail Ratio Y-axis around 0%
    const retailRatios = series.map((s) => s.retailRatio || 0);
    const maxAbsRatio = Math.max(35, Math.ceil(Math.max(...retailRatios.map((v) => Math.abs(v))) / 5) * 5 + 5);
    const yRetailMin = -maxAbsRatio;
    const yRetailMax = maxAbsRatio;

    return {
      count,
      yTaiexMin,
      yTaiexMax,
      yRetailMin,
      yRetailMax,
      maxAbsRatio,
      minTaiex,
      maxTaiex,
    };
  }, [data]);

  const institutional30d = data?.institutional30d || [];

  const instSummary = useMemo(() => {
    if (institutional30d.length === 0) return null;
    const sum = institutional30d.reduce(
      (acc, d) => {
        acc.foreign += d.foreignYi;
        acc.trust += d.trustYi;
        acc.dealer += d.dealerYi;
        acc.total += d.totalYi;
        return acc;
      },
      { foreign: 0, trust: 0, dealer: 0, total: 0 }
    );
    return {
      foreign: Number(sum.foreign.toFixed(2)),
      trust: Number(sum.trust.toFixed(2)),
      dealer: Number(sum.dealer.toFixed(2)),
      total: Number(sum.total.toFixed(2)),
      days: institutional30d.length,
    };
  }, [institutional30d]);

  const getInstPartyVal = useCallback((d: DailyMarketInstitutionalMoney, party: InstParty) => {
    if (party === 'foreign') return d.foreignYi;
    if (party === 'trust') return d.trustYi;
    if (party === 'dealer') return d.dealerYi;
    return d.totalYi;
  }, []);

  const activeInstPoint: DailyMarketInstitutionalMoney | null = useMemo(() => {
    if (institutional30d.length === 0) return null;
    if (activeInstDate) {
      const found = institutional30d.find((d) => d.date === activeInstDate);
      if (found) return found;
    }
    return institutional30d[institutional30d.length - 1];
  }, [institutional30d, activeInstDate]);

  const handleInstBarPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!instBarSvgRef.current || institutional30d.length === 0) return;
    const rect = instBarSvgRef.current.getBoundingClientRect();
    if (!rect.width) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * 900;
    const pLeft = 52;
    const pRight = 16;
    const plotW = 900 - pLeft - pRight;
    const ratio = Math.max(0, Math.min(1, (svgX - pLeft) / plotW));
    const idx = Math.round(ratio * (institutional30d.length - 1));
    const clamped = Math.max(0, Math.min(institutional30d.length - 1, idx));
    setActiveInstDate(institutional30d[clamped].date);
  };

  // Sync refs for TAIEX SVG gesture & wheel listeners (exact InteractiveChart.tsx interaction model)
  const taiexVisibleLenRef = useRef<number>(taiexVisibleSeries.length);
  const taiexTotalBarsRef = useRef<number>(taiexTotalBars);
  const taiexClampedVisibleRef = useRef<number>(taiexClampedVisible);
  const taiexClampedOffsetRef = useRef<number>(taiexClampedOffset);

  useEffect(() => {
    taiexVisibleLenRef.current = taiexVisibleSeries.length;
    taiexTotalBarsRef.current = taiexTotalBars;
    taiexClampedVisibleRef.current = taiexClampedVisible;
    taiexClampedOffsetRef.current = taiexClampedOffset;
  }, [taiexVisibleSeries.length, taiexTotalBars, taiexClampedVisible, taiexClampedOffset]);

  const taiexLongPressRef = useRef<{
    timerId: ReturnType<typeof setTimeout> | null;
    rafId: number | null;
    startX: number;
    startY: number;
    svgX: number;
    svgY: number;
    startTime: number;
    pointerId: number | null;
    triggered: boolean;
    moved: boolean;
  }>({
    timerId: null,
    rafId: null,
    startX: 0,
    startY: 0,
    svgX: 0,
    svgY: 0,
    startTime: 0,
    pointerId: null,
    triggered: false,
    moved: false,
  });

  const taiexTouchStateRef = useRef<{
    initialDistance: number;
    initialVisibleCount: number;
    isPinching: boolean;
  }>({
    initialDistance: 0,
    initialVisibleCount: 75,
    isPinching: false,
  });

  const cancelTaiexLongPress = useCallback(() => {
    if (taiexLongPressRef.current.timerId) {
      clearTimeout(taiexLongPressRef.current.timerId);
      taiexLongPressRef.current.timerId = null;
    }
    if (taiexLongPressRef.current.rafId !== null) {
      cancelAnimationFrame(taiexLongPressRef.current.rafId);
      taiexLongPressRef.current.rafId = null;
    }
    taiexLongPressRef.current.pointerId = null;
    setTaiexLongPressRing(null);
  }, []);

  useEffect(() => {
    return () => cancelTaiexLongPress();
  }, [cancelTaiexLongPress]);

  const updateTaiexHoverFromClientX = useCallback((clientX: number) => {
    const svg = taiexChartSvgRef.current;
    const count = taiexVisibleLenRef.current;
    if (!svg || count <= 0) return false;
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return false;
    const svgX = ((clientX - rect.left) / rect.width) * 900;
    const pLeft = 58;
    const pRight = 18;
    const plotW = 900 - pLeft - pRight;
    if (svgX >= pLeft && svgX <= pLeft + plotW) {
      const step = plotW / count;
      const idx = Math.floor((svgX - pLeft) / step);
      setTaiexHoverIndex(Math.min(count - 1, Math.max(0, idx)));
      return true;
    }
    return false;
  }, []);

  // Pointer interactions for TAIEX K-line + Turnover chart:
  // Desktop hover/drag-pan vs Mobile 1.5s long-press crosshair lock mode (matches InteractiveChart.tsx)
  const handleTaiexPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'touch') {
      // Multi-touch detected (e.g. second finger for pinch): abort long press
      if (taiexLongPressRef.current.pointerId !== null && taiexLongPressRef.current.pointerId !== e.pointerId) {
        cancelTaiexLongPress();
        taiexIsDraggingRef.current = false;
        return;
      }

      const svg = taiexChartSvgRef.current;
      const rect = svg?.getBoundingClientRect();
      const svgX = rect && rect.width ? ((e.clientX - rect.left) / rect.width) * 900 : 450;
      const svgY = rect && rect.height ? ((e.clientY - rect.top) / rect.height) * 380 : 190;

      cancelTaiexLongPress();
      taiexLongPressRef.current.startX = e.clientX;
      taiexLongPressRef.current.startY = e.clientY;
      taiexLongPressRef.current.svgX = svgX;
      taiexLongPressRef.current.svgY = svgY;
      taiexLongPressRef.current.startTime = performance.now();
      taiexLongPressRef.current.pointerId = e.pointerId;
      taiexLongPressRef.current.triggered = false;
      taiexLongPressRef.current.moved = false;

      const startClientX = e.clientX;
      const wasLocked = isTaiexCrosshairLockedRef.current;
      const LONG_PRESS_DURATION_MS = 1500;
      const RING_DELAY_MS = 200;

      const updateRing = () => {
        if (taiexLongPressRef.current.pointerId !== e.pointerId) return;
        const elapsed = performance.now() - taiexLongPressRef.current.startTime;
        if (elapsed >= RING_DELAY_MS && elapsed < LONG_PRESS_DURATION_MS) {
          setTaiexLongPressRing({
            x: taiexLongPressRef.current.svgX,
            y: taiexLongPressRef.current.svgY,
            progress: Math.min(1, (elapsed - RING_DELAY_MS) / (LONG_PRESS_DURATION_MS - RING_DELAY_MS)),
            exiting: wasLocked,
          });
        }
        if (elapsed < LONG_PRESS_DURATION_MS) {
          taiexLongPressRef.current.rafId = requestAnimationFrame(updateRing);
        }
      };
      taiexLongPressRef.current.rafId = requestAnimationFrame(updateRing);

      taiexLongPressRef.current.timerId = setTimeout(() => {
        taiexLongPressRef.current.triggered = true;
        taiexLongPressRef.current.timerId = null;
        if (taiexLongPressRef.current.rafId !== null) {
          cancelAnimationFrame(taiexLongPressRef.current.rafId);
          taiexLongPressRef.current.rafId = null;
        }
        setTaiexLongPressRing(null);
        taiexIsDraggingRef.current = false;
        taiexTouchStateRef.current.isPinching = false;

        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try { navigator.vibrate(35); } catch (_) {}
        }

        if (isTaiexCrosshairLockedRef.current) {
          // 再次長按1.5秒 -> 退出十字線模式，解除K線固定鎖定
          isTaiexCrosshairLockedRef.current = false;
          setIsTaiexCrosshairLocked(false);
          setTaiexHoverIndex(null);
        } else {
          // 長按1.5秒 -> 進入十字線模式並固定K線圖不會橫移或放大
          isTaiexCrosshairLockedRef.current = true;
          setIsTaiexCrosshairLocked(true);
          updateTaiexHoverFromClientX(startClientX);
        }
      }, LONG_PRESS_DURATION_MS);

      // 十字線模式啟用時固定 K 線不橫移；未開啟十字線時可單指拖曳時間軸
      if (isTaiexCrosshairLockedRef.current) {
        taiexIsDraggingRef.current = false;
      } else {
        taiexIsDraggingRef.current = true;
        taiexStartXRef.current = e.clientX;
        taiexStartOffsetRef.current = taiexClampedOffsetRef.current;
      }
      return;
    }

    // Desktop mouse interaction
    if (!isTaiexCrosshairLockedRef.current) {
      taiexIsDraggingRef.current = true;
      taiexStartXRef.current = e.clientX;
      taiexStartOffsetRef.current = taiexClampedOffsetRef.current;
      try {
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
      } catch (_) {}
    }
  };

  const handleTaiexPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = taiexChartSvgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;

    const pLeft = 58;
    const pRight = 18;
    const plotW = 900 - pLeft - pRight;
    const plotClientW = (plotW / 900) * rect.width;
    const svgX = ((e.clientX - rect.left) / rect.width) * 900;

    if (e.pointerType === 'touch') {
      if (taiexLongPressRef.current.pointerId === e.pointerId) {
        const dist = Math.hypot(
          e.clientX - taiexLongPressRef.current.startX,
          e.clientY - taiexLongPressRef.current.startY
        );
        if (dist > 12) {
          taiexLongPressRef.current.moved = true;
          cancelTaiexLongPress();
          taiexStartXRef.current = e.clientX;
          taiexStartOffsetRef.current = taiexClampedOffsetRef.current;
        } else {
          // 手指微幅抖動（12px 內）保留給長按 1.5 秒判定，不產生圖表位移
          return;
        }
      }

      if (isTaiexCrosshairLockedRef.current) {
        // 十字線鎖定模式：固定K線不橫移，手指移動僅精準移動十字準星
        taiexIsDraggingRef.current = false;
        if (!taiexLongPressRef.current.triggered) {
          updateTaiexHoverFromClientX(e.clientX);
        }
      } else if (taiexIsDraggingRef.current && !taiexTouchStateRef.current.isPinching) {
        // 非十字線模式：不顯示十字線，單指左右滑動可平移K線
        const deltaX = e.clientX - taiexStartXRef.current;
        const vis = taiexClampedVisibleRef.current || 1;
        const stepPx = plotClientW / vis;
        const deltaBars = Math.round(deltaX / Math.max(1, stepPx));
        const maxOffset = Math.max(0, taiexTotalBarsRef.current - vis);
        const newOffset = Math.max(0, Math.min(maxOffset, taiexStartOffsetRef.current + deltaBars));
        setTaiexOffsetRight(newOffset);
      }
      return;
    }

    // Desktop mouse hover/drag
    const count = taiexVisibleLenRef.current;
    if (svgX >= pLeft && svgX <= pLeft + plotW && count > 0) {
      const step = plotW / count;
      const idx = Math.floor((svgX - pLeft) / step);
      setTaiexHoverIndex(Math.min(count - 1, Math.max(0, idx)));
    } else if (!isTaiexCrosshairLockedRef.current) {
      setTaiexHoverIndex(null);
    }

    if (taiexIsDraggingRef.current && !isTaiexCrosshairLockedRef.current) {
      const deltaX = e.clientX - taiexStartXRef.current;
      const vis = taiexClampedVisibleRef.current || 1;
      const stepPx = plotClientW / vis;
      const deltaBars = Math.round(deltaX / Math.max(1, stepPx));
      const maxOffset = Math.max(0, taiexTotalBarsRef.current - vis);
      const newOffset = Math.max(0, Math.min(maxOffset, taiexStartOffsetRef.current + deltaBars));
      setTaiexOffsetRight(newOffset);
    }
  };

  const handleTaiexPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'touch') {
      if (
        isTaiexCrosshairLockedRef.current &&
        !taiexLongPressRef.current.triggered &&
        !taiexLongPressRef.current.moved &&
        taiexLongPressRef.current.pointerId === e.pointerId
      ) {
        updateTaiexHoverFromClientX(e.clientX);
      }
      cancelTaiexLongPress();
      taiexIsDraggingRef.current = false;
      return;
    }

    taiexIsDraggingRef.current = false;
    try {
      (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    } catch (_) {}
  };

  const handleTaiexPointerCancel = () => {
    cancelTaiexLongPress();
    taiexIsDraggingRef.current = false;
  };

  const handleTaiexPointerLeave = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'touch') {
      cancelTaiexLongPress();
      taiexIsDraggingRef.current = false;
      return;
    }
    if (!isTaiexCrosshairLockedRef.current) {
      setTaiexHoverIndex(null);
    }
  };

  // Native non-passive touch listeners on TAIEX SVG for smooth two-finger pinch zoom (disabled when crosshair is locked)
  useEffect(() => {
    const svg = taiexChartSvgRef.current;
    if (!svg) return;

    const getTouchDistance = (t1: Touch, t2: Touch) => {
      return Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        cancelTaiexLongPress();
        taiexIsDraggingRef.current = false;
      }
      if (e.touches.length === 2) {
        e.preventDefault();
        if (isTaiexCrosshairLockedRef.current) {
          taiexTouchStateRef.current.isPinching = false;
          return;
        }
        taiexTouchStateRef.current = {
          initialDistance: getTouchDistance(e.touches[0], e.touches[1]),
          initialVisibleCount: taiexClampedVisibleRef.current || 75,
          isPinching: true,
        };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        if (isTaiexCrosshairLockedRef.current || !taiexTouchStateRef.current.isPinching) {
          return;
        }
        const currentDist = getTouchDistance(e.touches[0], e.touches[1]);
        if (taiexTouchStateRef.current.initialDistance > 0 && currentDist > 0) {
          const total = taiexTotalBarsRef.current || 75;
          const minVis = Math.min(15, total);
          const ratio = currentDist / taiexTouchStateRef.current.initialDistance;
          const targetVisible = Math.round(taiexTouchStateRef.current.initialVisibleCount / ratio);
          const boundedVisible = Math.max(minVis, Math.min(total, targetVisible));
          setTaiexVisibleCount(boundedVisible);
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        taiexTouchStateRef.current.isPinching = false;
      }
    };

    svg.addEventListener('touchstart', onTouchStart, { passive: false });
    svg.addEventListener('touchmove', onTouchMove, { passive: false });
    svg.addEventListener('touchend', onTouchEnd, { passive: false });
    svg.addEventListener('touchcancel', onTouchEnd, { passive: false });

    return () => {
      svg.removeEventListener('touchstart', onTouchStart);
      svg.removeEventListener('touchmove', onTouchMove);
      svg.removeEventListener('touchend', onTouchEnd);
      svg.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [taiexTotalBars, isLoading, Boolean(taiexChartMetrics), cancelTaiexLongPress]);

  // Native non-passive Wheel listener on TAIEX SVG for cursor-centered zoom (disabled when crosshair is locked)
  useEffect(() => {
    const svg = taiexChartSvgRef.current;
    if (!svg) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (isTaiexCrosshairLockedRef.current) return;

      const total = taiexTotalBarsRef.current;
      if (total <= 2) return;

      const rect = svg.getBoundingClientRect();
      if (!rect.width) return;
      const svgX = ((e.clientX - rect.left) / rect.width) * 900;
      const pLeft = 58;
      const plotW = 900 - pLeft - 18;
      const mouseRatio = Math.max(0, Math.min(1, (svgX - pLeft) / Math.max(1, plotW)));

      const zoomIn = e.deltaY < 0;
      const minVis = Math.min(15, total);

      setTaiexVisibleCount((prevVisible) => {
        const clampedPrev = Math.max(minVis, Math.min(total, prevVisible));
        const step = Math.max(2, Math.round(clampedPrev * 0.12));
        const delta = zoomIn ? -step : step;
        const newVisible = Math.max(minVis, Math.min(total, clampedPrev + delta));

        if (newVisible !== clampedPrev && total > 0) {
          const countDiff = newVisible - clampedPrev;
          const shiftRight = Math.round((1 - mouseRatio) * -countDiff);
          setTaiexOffsetRight((prevOffset) =>
            Math.max(0, Math.min(total - newVisible, prevOffset + shiftRight))
          );
        }

        return newVisible;
      });
    };

    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      svg.removeEventListener('wheel', onWheel);
    };
  }, [taiexTotalBars, isLoading, Boolean(taiexChartMetrics)]);

  // Pointer tracking for USD/TWD K-line chart
  const handleFxPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const fx = data?.usdTwdSeries;
    if (!fxChartSvgRef.current || !fx || fx.length === 0) return;
    const rect = fxChartSvgRef.current.getBoundingClientRect();
    if (!rect.width) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * 900;
    const pLeft = 54;
    const pRight = 18;
    const plotW = 900 - pLeft - pRight;
    const ratio = Math.max(0, Math.min(1, (svgX - pLeft) / plotW));
    const targetIdx = Math.round(ratio * (fx.length - 1));
    setFxHoverIndex(Math.max(0, Math.min(fx.length - 1, targetIdx)));
  };

  const handleFxPointerLeave = () => {
    setFxHoverIndex(null);
  };

  // Pointer tracking for Retail Sentiment chart (optimized for mobile touch scrubbing)
  const handleRetailPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!retailChartSvgRef.current || !data || !data.series || data.series.length === 0) return;
    const rect = retailChartSvgRef.current.getBoundingClientRect();
    if (!rect.width) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * 900;
    const pLeft = 48;
    const pRight = 44;
    const plotW = 900 - pLeft - pRight;
    const ratio = Math.max(0, Math.min(1, (svgX - pLeft) / plotW));
    const targetIdx = Math.round(ratio * (data.series.length - 1));
    setActiveRetailIndex(Math.max(0, Math.min(data.series.length - 1, targetIdx)));
  };

  const handleRetailPointerLeave = () => {
    setActiveRetailIndex(null);
  };

  return (
    <div className="flex flex-col gap-2.5 sm:gap-4 animate-fadeIn pb-16 sm:pb-6">
      {/* 1. Header Banner & Live Market Metrics */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl sm:rounded-2xl p-3 sm:p-5 shadow-xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 border-b border-slate-800/80 pb-3">
          <div className="flex items-start sm:items-center gap-2.5 sm:gap-3">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-linear-to-br from-rose-500 to-blue-600 flex items-center justify-center text-white shrink-0 shadow-md">
              <CandlestickChart size={20} className="stroke-[2.5]" />
            </div>
            <div>
              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                <h1 className="text-sm sm:text-lg lg:text-xl font-extrabold text-slate-100 tracking-tight">
                  台股大盤 K線 · 匯率 · 籌碼總覽
                </h1>
                <span className="text-[10px] sm:text-[11px] px-2 py-0.5 rounded-full font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                  <span>官方真實數據直連</span>
                </span>
              </div>
              <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5">
                證交所 (TWSE FMTQIK / BFI82U) 成交金額與法人 · 台幣兌美元匯率 (USD/TWD) · 期交所微台 (TMF)
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2 flex-wrap pt-1 lg:pt-0">
            {data && (
              <span className="text-[10px] sm:text-[11px] font-mono text-slate-400 bg-slate-950 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-md border border-slate-800">
                更新：{data.latestDate}
              </span>
            )}
            <button
              onClick={() => loadData(true)}
              disabled={isRefreshing || isLoading}
              className="text-[11px] sm:text-xs flex items-center gap-1.5 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold transition-all cursor-pointer shadow-xs disabled:opacity-50 active:scale-95"
            >
              <RefreshCw size={12} className={isRefreshing ? 'animate-spin' : ''} />
              <span>{isRefreshing ? '同步中...' : '重新整理'}</span>
            </button>
          </div>
        </div>

        {/* Real-time KPI Cards Grid (4 Columns) */}
        {data && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3.5 mt-2.5 sm:mt-3.5">
            {/* KPI 1: 台灣加權指數 */}
            <div className="bg-slate-950/70 border border-slate-800/90 rounded-lg sm:rounded-xl p-2.5 sm:p-3 flex flex-col justify-between">
              <span className="text-[10px] sm:text-[11px] font-medium text-slate-400 flex items-center justify-between">
                <span>加權指數 (^TWII)</span>
                <span className="text-[9px] sm:text-[10px] text-blue-400 font-mono">TWSE官方</span>
              </span>
              <div className="mt-1">
                <div className="text-base sm:text-2xl font-black font-mono tracking-tight text-slate-100">
                  {data.currentTaiex.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                </div>
                <div className={`text-[10px] sm:text-xs font-bold font-mono flex items-center gap-1 mt-0.5 ${
                  data.taiexChange >= 0 ? 'text-rose-400' : 'text-emerald-400'
                }`}>
                  {data.taiexChange >= 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
                  <span>{data.taiexChange >= 0 ? `+${data.taiexChange}` : data.taiexChange}</span>
                  <span>({data.taiexChangePct >= 0 ? `+${data.taiexChangePct}%` : `${data.taiexChangePct}%`})</span>
                </div>
              </div>
            </div>

            {/* KPI 2: 大盤成交金額 (TWSE FMTQIK 官方日交易金額) */}
            <div className="bg-slate-950/70 border border-slate-800/90 rounded-lg sm:rounded-xl p-2.5 sm:p-3 flex flex-col justify-between">
              <span className="text-[10px] sm:text-[11px] font-medium text-slate-400 flex items-center justify-between">
                <span>大盤成交金額</span>
                <span className="text-[9px] sm:text-[10px] text-emerald-400 font-mono">TWSE FMTQIK</span>
              </span>
              <div className="mt-1">
                <div className="text-base sm:text-2xl font-black font-mono tracking-tight text-slate-100">
                  {data.currentTurnoverYi.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                  <span className="text-[10px] sm:text-xs font-normal text-slate-400 ml-1">億</span>
                </div>
                <div className={`text-[10px] sm:text-xs font-bold font-mono flex items-center gap-1 mt-0.5 ${
                  data.turnoverChangeYi >= 0 ? 'text-rose-400' : 'text-emerald-400'
                }`}>
                  <span>日增減：</span>
                  <span>{data.turnoverChangeYi >= 0 ? `+${data.turnoverChangeYi.toLocaleString()}億` : `${data.turnoverChangeYi.toLocaleString()}億`}</span>
                </div>
                <div className="text-[9px] font-mono text-slate-500 mt-1 pt-1 border-t border-slate-800/60 flex justify-between">
                  <span>5日均量</span>
                  <span>{data.avg5dTurnoverYi.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} 億</span>
                </div>
              </div>
            </div>

            {/* KPI 3: 台幣兌美元匯率 (USD/TWD) */}
            <div className="bg-slate-950/70 border border-slate-800/90 rounded-lg sm:rounded-xl p-2.5 sm:p-3 flex flex-col justify-between">
              <span className="text-[10px] sm:text-[11px] font-medium text-slate-400 flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <DollarSign size={11} className="text-amber-400" />
                  <span>台幣兌美元匯率</span>
                </span>
                <span className="text-[9px] sm:text-[10px] text-amber-400 font-mono">USD/TWD</span>
              </span>
              <div className="mt-1">
                <div className="text-base sm:text-2xl font-black font-mono tracking-tight text-slate-100 flex items-baseline gap-1.5">
                  <span>{data.currentUsdTwd > 0 ? data.currentUsdTwd.toFixed(3) : '--'}</span>
                  <span className={`text-[10px] font-sans font-bold ${
                    data.usdTwdChange >= 0 ? 'text-amber-400' : 'text-emerald-400'
                  }`}>
                    {data.usdTwdChange > 0 ? '台幣貶' : data.usdTwdChange < 0 ? '台幣升' : '持平'}
                  </span>
                </div>
                <div className={`text-[10px] sm:text-xs font-bold font-mono flex items-center gap-1 mt-0.5 ${
                  data.usdTwdChange >= 0 ? 'text-rose-400' : 'text-emerald-400'
                }`}>
                  {data.usdTwdChange >= 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
                  <span>{data.usdTwdChange >= 0 ? `+${data.usdTwdChange.toFixed(3)}` : data.usdTwdChange.toFixed(3)}</span>
                  <span>({data.usdTwdChangePct >= 0 ? `+${data.usdTwdChangePct}%` : `${data.usdTwdChangePct}%`})</span>
                </div>
                <div className="text-[9px] font-mono text-slate-500 mt-1 pt-1 border-t border-slate-800/60 flex justify-between">
                  <span>即期參考價</span>
                  <span>{data.usdTwdLatestDate}</span>
                </div>
              </div>
            </div>

            {/* KPI 4: 微台散戶多空比 (TAIFEX 官方微型臺指 TMF 真實數據) */}
            <div className="bg-slate-950/70 border border-slate-800/90 rounded-lg sm:rounded-xl p-2.5 sm:p-3 flex flex-col justify-between">
              <span className="text-[10px] sm:text-[11px] font-medium text-slate-400 flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <Users size={11} className="text-purple-400" />
                  <span>微台散戶多空比</span>
                </span>
                <span className="text-[9px] sm:text-[10px] text-purple-400 font-mono">微台 TMF 官方</span>
              </span>
              <div className="mt-1">
                <div className={`text-base sm:text-2xl font-black font-mono tracking-tight flex items-baseline gap-1 ${
                  data.latestRetailRatio > 15
                    ? 'text-rose-400'
                    : data.latestRetailRatio > 0
                    ? 'text-amber-400'
                    : data.latestRetailRatio < -15
                    ? 'text-emerald-400'
                    : 'text-blue-400'
                }`}>
                  <span>{data.latestRetailRatio > 0 ? `+${data.latestRetailRatio}%` : `${data.latestRetailRatio}%`}</span>
                  <span className="text-[10px] font-sans font-bold text-slate-400">
                    {data.latestRetailRatio > 15 ? '偏多' : data.latestRetailRatio < -15 ? '軋空' : '盤整'}
                  </span>
                </div>
                <div className="text-[10px] sm:text-[11px] font-mono text-slate-400 flex items-center justify-between mt-0.5">
                  <span>淨單：</span>
                  <span className={`font-bold ${data.latestRetailNet >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                    {data.latestRetailNet >= 0 ? `+${data.latestRetailNet.toLocaleString()}口` : `${data.latestRetailNet.toLocaleString()}口`}
                  </span>
                </div>
                {data.latestRetailTotalOI > 0 && (
                  <div className="text-[9px] font-mono text-slate-500 mt-1 pt-1 border-t border-slate-800/60 flex justify-between">
                    <span>總OI {data.latestRetailTotalOI.toLocaleString()}口</span>
                    <span>多{data.latestRetailLong.toLocaleString()} / 空{data.latestRetailShort.toLocaleString()}</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 2. 台灣加權指數日 K 線圖 & 官方交易金額 (億元) */}
      <div
        ref={taiexSectionRef}
        className={`bg-slate-900 border border-slate-800 p-2.5 sm:p-4 shadow-xl flex flex-col gap-2 sm:gap-2.5 ${
          isTaiexFullscreen ? 'fixed inset-0 z-50 rounded-none overflow-hidden' : 'rounded-xl sm:rounded-2xl'
        }`}
      >
        {/* Top Chart Controls & Timeframe Selector */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/60 pb-2">
          <div className="flex items-center justify-between w-full sm:w-auto gap-2">
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
              <CandlestickChart size={15} className="text-rose-400 shrink-0" />
              <h3 className="text-xs sm:text-sm lg:text-base font-extrabold text-slate-100 tracking-tight">
                加權指數日 K 線圖 & 交易金額
              </h3>
              <span className="text-[9px] sm:text-[10px] px-1.5 py-0.2 rounded-full font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30">
                TWSE 官方交易額 (億元)
              </span>
            </div>

            {/* Mobile Fast Jump to FX / Retail Charts */}
            <div className="sm:hidden flex items-center gap-1 shrink-0">
              <button
                onClick={() => fxSectionRef.current?.scrollIntoView({ behavior: 'smooth' })}
                className="text-[10px] font-semibold text-amber-300 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 px-1.5 py-0.5 rounded-md flex items-center gap-0.5 cursor-pointer"
              >
                <span>匯率K線</span>
                <ArrowDown size={10} />
              </button>
              <button
                onClick={() => retailSectionRef.current?.scrollIntoView({ behavior: 'smooth' })}
                className="text-[10px] font-semibold text-purple-300 bg-purple-500/15 hover:bg-purple-500/25 border border-purple-500/30 px-1.5 py-0.5 rounded-md flex items-center gap-0.5 cursor-pointer"
              >
                <span>散戶比</span>
                <ArrowDown size={10} />
              </button>
            </div>
          </div>

          {/* Live Stream Toggle & Fullscreen Toggle */}
          <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
            <button
              onClick={() => {
                setIsAutoLive((prev) => {
                  const next = !prev;
                  if (next) {
                    setLiveCountdown(5);
                    syncLiveTaiexTick();
                  }
                  return next;
                });
              }}
              title="切換加權指數與交易金額每5秒即時更新"
              className={`flex items-center gap-1.5 px-2 py-1 text-[10px] sm:text-xs rounded-lg border font-mono font-semibold transition-all cursor-pointer active:scale-95 ${
                isAutoLive
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Radio
                size={12}
                className={
                  isSyncingTick
                    ? 'animate-spin text-emerald-400'
                    : isAutoLive
                    ? 'animate-pulse text-emerald-400'
                    : 'text-slate-500'
                }
              />
              <span>
                {isAutoLive
                  ? `${isMarketOpenLive ? '盤中即時' : '即時同步'} ${liveCountdown}s`
                  : '已暫停即時'}
              </span>
              {liveTime && (
                <span className="text-[10px] text-slate-400 border-l border-slate-700/80 pl-1.5">
                  {liveTime}
                </span>
              )}
            </button>

            <button
              onClick={() => setIsTaiexFullscreen((prev) => !prev)}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              title={isTaiexFullscreen ? '退出全螢幕' : '全螢幕圖表'}
            >
              {isTaiexFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
          </div>
        </div>

        {/* Legend: Horizontal scrollable strip on mobile */}
        <div className="flex items-center gap-3 sm:gap-4 text-[10px] sm:text-xs overflow-x-auto no-scrollbar bg-slate-950/70 border border-slate-800/80 px-2.5 py-1 sm:py-1.5 rounded-lg whitespace-nowrap">
          <div className="flex items-center gap-1 shrink-0">
            <span className="w-2 h-2.5 bg-rose-500 rounded-xs inline-block" />
            <span className="text-slate-300 font-medium">紅K 上漲</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <span className="w-2 h-2.5 bg-emerald-500 rounded-xs inline-block" />
            <span className="text-slate-300 font-medium">綠K 下跌</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <span className="w-3 h-0.5 bg-amber-400 rounded-full inline-block" />
            <span className="text-amber-300 font-medium">MA5</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <span className="w-3 h-0.5 bg-sky-400 rounded-full inline-block" />
            <span className="text-sky-300 font-medium">MA20</span>
          </div>
          <div className="flex items-center gap-1 shrink-0 text-slate-400 ml-auto">
            <span>下欄柱狀：每日大盤成交金額 (億元)</span>
          </div>
        </div>

        {/* Active Inspection Crosshair Inspector Banner */}
        {activeTaiexPoint && (
          <div className="bg-slate-950 border border-slate-800/90 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-1.5 flex-wrap text-[11px] sm:text-xs shadow-xs">
            <div className="flex items-center gap-1 text-slate-300 shrink-0">
              <Calendar size={11} className="text-slate-400" />
              <span className="font-mono font-bold text-slate-200">{activeTaiexPoint.date}</span>
            </div>
            <div className="flex items-center gap-2 sm:gap-3.5 flex-wrap font-mono">
              <div>
                <span className="text-slate-500 mr-0.5 font-sans">開</span>
                <span className="text-slate-200">{activeTaiexPoint.taiexOpen.toLocaleString()}</span>
              </div>
              <div>
                <span className="text-slate-500 mr-0.5 font-sans">高</span>
                <span className="text-rose-300">{activeTaiexPoint.taiexHigh.toLocaleString()}</span>
              </div>
              <div>
                <span className="text-slate-500 mr-0.5 font-sans">低</span>
                <span className="text-emerald-300">{activeTaiexPoint.taiexLow.toLocaleString()}</span>
              </div>
              <div>
                <span className="text-slate-400 mr-0.5 font-sans">收</span>
                <span className={`font-bold ${activeTaiexPoint.taiexChange >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                  {activeTaiexPoint.taiexClose.toLocaleString()}
                </span>
                <span className={`text-[10px] ml-1 ${activeTaiexPoint.taiexChange >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                  ({activeTaiexPoint.taiexChange >= 0 ? `+${activeTaiexPoint.taiexChange}` : activeTaiexPoint.taiexChange} / {activeTaiexPoint.taiexChangePct >= 0 ? `+${activeTaiexPoint.taiexChangePct}%` : `${activeTaiexPoint.taiexChangePct}%`})
                </span>
              </div>
              <div>
                <span className="text-slate-400 mr-1 font-sans">成交額:</span>
                <span className="font-bold text-amber-300">
                  {activeTaiexPoint.taiexTurnoverYi > 0 ? `${activeTaiexPoint.taiexTurnoverYi.toLocaleString()}億` : '盤中待結算'}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Dual-Pane Candlestick + Turnover SVG Chart */}
        <div className={`relative w-full overflow-hidden bg-slate-950/80 border border-slate-800/80 rounded-lg select-none ${isTaiexFullscreen ? 'flex-1 flex flex-col min-h-0' : ''}`}>
          {isLoading ? (
            <div className="h-64 sm:h-80 lg:h-96 flex flex-col items-center justify-center gap-2 text-slate-400">
              <RefreshCw size={20} className="animate-spin text-blue-500" />
              <span className="text-xs">載入加權指數 K線與交易金額中...</span>
            </div>
          ) : error ? (
            <div className="h-64 sm:h-80 lg:h-96 flex flex-col items-center justify-center gap-2 text-rose-400 p-4 text-center">
              <AlertTriangle size={20} />
              <span className="text-xs">{error}</span>
            </div>
          ) : taiexChartMetrics && taiexVisibleSeries.length > 1 ? (
            <div className={`w-full ${isTaiexFullscreen ? 'flex-1 min-h-0' : ''}`}>
              <svg
                ref={taiexChartSvgRef}
                viewBox="0 0 900 380"
                className={`w-full touch-none overscroll-none select-none cursor-crosshair ${
                  isTaiexFullscreen ? 'h-full' : 'h-64 sm:h-80 lg:h-96'
                }`}
                onPointerDown={handleTaiexPointerDown}
                onPointerMove={handleTaiexPointerMove}
                onPointerUp={handleTaiexPointerUp}
                onPointerCancel={handleTaiexPointerCancel}
                onPointerLeave={handleTaiexPointerLeave}
                onContextMenu={(e) => e.preventDefault()}
              >
                {(() => {
                  const { count, yPriceMin, yPriceMax, yTurnoverMax } = taiexChartMetrics;
                  const series = taiexVisibleSeries;
                  const pLeft = 58;
                  const pRight = 18;
                  const pTop = 20;
                  const priceBottom = 248;
                  const priceH = priceBottom - pTop;
                  const volTop = 264;
                  const volBottom = 352;
                  const volH = volBottom - volTop;
                  const plotW = 900 - pLeft - pRight;

                  const stepW = plotW / count;
                  const getX = (idx: number) => pLeft + idx * stepW + stepW / 2;
                  const getYPrice = (val: number) => {
                    const ratio = (val - yPriceMin) / (yPriceMax - yPriceMin || 1);
                    return pTop + priceH - ratio * priceH;
                  };
                  const getYVol = (val: number) => {
                    const ratio = Math.min(1, Math.max(0, val / (yTurnoverMax || 1)));
                    return volBottom - ratio * volH;
                  };

                  const candleW = Math.max(2, Math.min(18, stepW * 0.68));

                  let ma5D = '';
                  let ma20D = '';
                  series.forEach((pt, i) => {
                    const x = getX(i);
                    const y5 = getYPrice(pt.taiexMa5 ?? pt.taiexClose);
                    const y20 = getYPrice(pt.taiexMa20 ?? pt.taiexClose);
                    ma5D += i === 0 ? `M ${x.toFixed(1)} ${y5.toFixed(1)}` : ` L ${x.toFixed(1)} ${y5.toFixed(1)}`;
                    ma20D += i === 0 ? `M ${x.toFixed(1)} ${y20.toFixed(1)}` : ` L ${x.toFixed(1)} ${y20.toFixed(1)}`;
                  });

                  const priceGridRatios = [0, 0.25, 0.5, 0.75, 1];
                  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => {
                    const idx = Math.min(count - 1, Math.round(r * (count - 1)));
                    return { x: getX(idx), date: series[idx].date };
                  });

                  const safeHoverIdx =
                    taiexHoverIndex !== null ? Math.min(count - 1, Math.max(0, taiexHoverIndex)) : null;
                  const curIdx = safeHoverIdx !== null ? safeHoverIdx : count - 1;
                  const activeX = getX(curIdx);
                  const activeCloseY = getYPrice(series[curIdx].taiexClose);
                  const lastIdx = count - 1;
                  const isLatestVisible = taiexWindow.isLatestVisible;
                  const livePt = series[lastIdx];
                  const liveX = getX(lastIdx);
                  const liveCloseY = getYPrice(livePt.taiexClose);
                  const livePriceColor =
                    liveFlashDir === 'up'
                      ? '#f43f5e'
                      : liveFlashDir === 'down'
                      ? '#10b981'
                      : livePt.taiexChange >= 0
                      ? '#fb7185'
                      : '#34d399';

                  return (
                    <g>
                      {/* Price Horizontal Gridlines & Left Y-Axis */}
                      {priceGridRatios.map((r, i) => {
                        const y = pTop + priceH * (1 - r);
                        const val = yPriceMin + (yPriceMax - yPriceMin) * r;
                        return (
                          <g key={i}>
                            <line
                              x1={pLeft}
                              y1={y}
                              x2={pLeft + plotW}
                              y2={y}
                              stroke="#1e293b"
                              strokeWidth="1"
                              strokeDasharray={r === 0 ? 'none' : '4 4'}
                            />
                            <text
                              x={pLeft - 6}
                              y={y + 3}
                              textAnchor="end"
                              fill="#94a3b8"
                              fontSize="8.5"
                              fontFamily="monospace"
                            >
                              {Math.round(val).toLocaleString()}
                            </text>
                          </g>
                        );
                      })}

                      {/* Moving Averages */}
                      <path d={ma20D} fill="none" stroke="#38bdf8" strokeWidth="1.4" opacity="0.85" />
                      <path d={ma5D} fill="none" stroke="#f59e0b" strokeWidth="1.4" opacity="0.9" />

                      {/* Candlesticks */}
                      {series.map((pt, i) => {
                        const cx = getX(i);
                        const isUp = pt.taiexClose >= pt.taiexOpen;
                        const color = isUp ? '#f43f5e' : '#10b981';
                        const yHigh = getYPrice(pt.taiexHigh || pt.taiexClose);
                        const yLow = getYPrice(pt.taiexLow || pt.taiexClose);
                        const yOpen = getYPrice(pt.taiexOpen || pt.taiexClose);
                        const yClose = getYPrice(pt.taiexClose);
                        const bodyTop = Math.min(yOpen, yClose);
                        const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
                        const isFocused = safeHoverIdx !== null && i === safeHoverIdx;
                        const isLatestLive = isLatestVisible && i === lastIdx && isAutoLive;

                        return (
                          <g key={pt.date} opacity={safeHoverIdx === null || isFocused ? 1 : 0.88}>
                            <line x1={cx} y1={yHigh} x2={cx} y2={yLow} stroke={color} strokeWidth={isFocused ? '1.6' : '1'} />
                            <rect
                              x={cx - candleW / 2}
                              y={bodyTop}
                              width={candleW}
                              height={bodyH}
                              fill={color}
                              stroke={isLatestLive && liveFlashDir ? '#ffffff' : isFocused ? '#ffffff' : 'none'}
                              strokeWidth={isLatestLive && liveFlashDir ? '1.1' : isFocused ? '0.8' : '0'}
                              rx="0.6"
                            />
                          </g>
                        );
                      })}

                      {/* Real-time Latest Price Horizontal Reference Line & Live Marker (when latest candle is in viewport) */}
                      {isLatestVisible && (
                        <>
                          <line
                            x1={pLeft}
                            y1={liveCloseY}
                            x2={pLeft + plotW}
                            y2={liveCloseY}
                            stroke={livePriceColor}
                            strokeWidth="1"
                            strokeDasharray="3 3"
                            opacity="0.75"
                          />
                          {isAutoLive && (
                            <g>
                              <circle cx={liveX} cy={liveCloseY} r="4.8" fill={livePriceColor} fillOpacity="0.28">
                                <animate attributeName="r" values="3.5;7;3.5" dur="1.8s" repeatCount="indefinite" />
                                <animate attributeName="fill-opacity" values="0.45;0.05;0.45" dur="1.8s" repeatCount="indefinite" />
                              </circle>
                              <circle cx={liveX} cy={liveCloseY} r="2.6" fill={livePriceColor} stroke="#ffffff" strokeWidth="1" />
                            </g>
                          )}
                        </>
                      )}

                      {/* Lower Pane: Turnover Separator & Grid */}
                      <line x1={pLeft} y1={volTop - 6} x2={pLeft + plotW} y2={volTop - 6} stroke="#334155" strokeWidth="1" />
                      <line x1={pLeft} y1={volTop + volH / 2} x2={pLeft + plotW} y2={volTop + volH / 2} stroke="#1e293b" strokeDasharray="3 3" strokeWidth="1" />
                      <line x1={pLeft} y1={volBottom} x2={pLeft + plotW} y2={volBottom} stroke="#334155" strokeWidth="1" />

                      <text x={pLeft - 6} y={volTop + 6} textAnchor="end" fill="#fbbf24" fontSize="8" fontFamily="monospace">
                        {yTurnoverMax.toLocaleString()}億
                      </text>
                      <text x={pLeft - 6} y={volBottom} textAnchor="end" fill="#64748b" fontSize="8" fontFamily="monospace">
                        0
                      </text>
                      <text x={pLeft + 4} y={volTop + 7} fill="#94a3b8" fontSize="8" fontWeight="bold" fontFamily="sans-serif">
                        成交金額 (億元)
                      </text>

                      {/* Turnover Bars */}
                      {series.map((pt, i) => {
                        if (!pt.taiexTurnoverYi || pt.taiexTurnoverYi <= 0) return null;
                        const cx = getX(i);
                        const isUp = pt.taiexClose >= pt.taiexOpen;
                        const color = isUp ? '#f43f5e' : '#10b981';
                        const yBar = getYVol(pt.taiexTurnoverYi);
                        const hBar = Math.max(1.5, volBottom - yBar);
                        const isFocused = safeHoverIdx !== null && i === safeHoverIdx;
                        return (
                          <rect
                            key={pt.date}
                            x={cx - candleW / 2}
                            y={yBar}
                            width={candleW}
                            height={hBar}
                            fill={color}
                            fillOpacity={isFocused ? 1 : 0.72}
                            stroke={isFocused ? '#ffffff' : 'none'}
                            strokeWidth={isFocused ? '0.6' : '0'}
                            rx="0.6"
                          />
                        );
                      })}

                      {/* X-axis date labels */}
                      {xTicks.map((t, i) => (
                        <text
                          key={i}
                          x={t.x}
                          y={volBottom + 15}
                          textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}
                          fill="#64748b"
                          fontSize="8.5"
                          fontFamily="monospace"
                        >
                          {t.date.slice(5)}
                        </text>
                      ))}

                      {/* Interactive Crosshair (shown on hover or when locked, identical to InteractiveChart.tsx) */}
                      {safeHoverIdx !== null && (
                        <g>
                          <line
                            x1={activeX}
                            y1={pTop}
                            x2={activeX}
                            y2={volBottom}
                            stroke="rgba(255, 255, 255, 0.45)"
                            strokeWidth="1"
                            strokeDasharray="3 3"
                          />
                          <line
                            x1={pLeft}
                            y1={activeCloseY}
                            x2={pLeft + plotW}
                            y2={activeCloseY}
                            stroke="rgba(255, 255, 255, 0.45)"
                            strokeWidth="0.9"
                            strokeDasharray="3 3"
                          />

                          {/* Price Tag on Left Axis */}
                          <rect x={2} y={activeCloseY - 8} width={pLeft - 5} height={16} rx={3} fill="#2563eb" />
                          <text
                            x={pLeft - 6}
                            y={activeCloseY + 3.2}
                            textAnchor="end"
                            fill="#ffffff"
                            fontSize="8.5"
                            fontWeight="bold"
                            fontFamily="monospace"
                          >
                            {Math.round(series[curIdx].taiexClose).toLocaleString()}
                          </text>

                          {/* Date Tag on Bottom Axis */}
                          <rect
                            x={Math.max(pLeft, Math.min(pLeft + plotW - 56, activeX - 28))}
                            y={volBottom + 3}
                            width={56}
                            height={15}
                            rx={3}
                            fill="#1e293b"
                          />
                          <text
                            x={Math.max(pLeft + 28, Math.min(pLeft + plotW - 28, activeX))}
                            y={volBottom + 13.5}
                            textAnchor="middle"
                            fill="#e2e8f0"
                            fontSize="8.5"
                            fontWeight="bold"
                            fontFamily="monospace"
                          >
                            {series[curIdx].date.slice(5)}
                          </text>

                          {/* Floating In-Chart Tooltip Capsule */}
                          <g transform={`translate(${Math.max(pLeft + 92, Math.min(pLeft + plotW - 92, activeX))}, ${pTop + 12})`}>
                            <rect
                              x="-90"
                              y="-11"
                              width="180"
                              height="22"
                              rx="5"
                              fill="#020617"
                              fillOpacity="0.95"
                              stroke={isAutoLive && isLatestVisible && curIdx === lastIdx ? livePriceColor : '#334155'}
                              strokeWidth="1"
                            />
                            <text x="0" y="3.5" textAnchor="middle" fill="#f8fafc" fontSize="8.8" fontWeight="bold" fontFamily="monospace">
                              {series[curIdx].date.slice(5)} · {series[curIdx].taiexClose.toLocaleString()} / {series[curIdx].taiexTurnoverYi > 0 ? `${series[curIdx].taiexTurnoverYi}億` : '--'}
                            </text>
                          </g>
                        </g>
                      )}

                      {/* Mobile 1.5-second Long-Press Progress Ring */}
                      {taiexLongPressRing && (() => {
                        const rx = Math.max(pLeft + 24, Math.min(pLeft + plotW - 24, taiexLongPressRing.x));
                        const ry = Math.max(24, Math.min(356, taiexLongPressRing.y));
                        const ringR = 17;
                        const circ = 2 * Math.PI * ringR;
                        const dashOffset = circ * (1 - taiexLongPressRing.progress);
                        return (
                          <g transform={`translate(${rx}, ${ry})`} pointerEvents="none">
                            <circle r={20} fill="rgba(15, 23, 42, 0.85)" />
                            <circle r={ringR} fill="none" stroke="rgba(148, 163, 184, 0.35)" strokeWidth="3" />
                            <circle
                              r={ringR}
                              fill="none"
                              stroke={taiexLongPressRing.exiting ? '#fb7185' : '#f59e0b'}
                              strokeWidth="3"
                              strokeLinecap="round"
                              strokeDasharray={circ}
                              strokeDashoffset={dashOffset}
                              transform="rotate(-90)"
                            />
                          </g>
                        );
                      })()}
                    </g>
                  );
                })()}
              </svg>
            </div>
          ) : null}

          {/* Bottom status bar for zoom & pan guidance (matches InteractiveChart.tsx) */}
          <div className="px-3 py-1.5 bg-slate-950/90 border-t border-slate-800/80 text-[11px] text-slate-500 flex items-center justify-between">
            <div className="flex items-center gap-2 flex-wrap">
              <span>滾輪/雙指縮放</span>
              <span>·</span>
              <span>拖曳平移歷史K線與交易金額</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  setTaiexVisibleCount(75);
                  setTaiexOffsetRight(0);
                  setTaiexHoverIndex(null);
                  setIsTaiexCrosshairLocked(false);
                  isTaiexCrosshairLockedRef.current = false;
                }}
                className="text-blue-400 hover:text-blue-300 font-medium text-[11px] cursor-pointer"
              >
                重置視角
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 3. 台幣兌美元匯率 (USD/TWD) 日 K 線圖 */}
      <div
        ref={fxSectionRef}
        className="bg-slate-900 border border-slate-800 rounded-xl sm:rounded-2xl p-2.5 sm:p-4 shadow-xl flex flex-col gap-2 sm:gap-2.5"
      >
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/60 pb-2">
          <div className="flex items-center justify-between w-full sm:w-auto">
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center justify-center shrink-0">
                <DollarSign size={15} />
              </div>
              <h3 className="text-xs sm:text-sm lg:text-base font-extrabold text-slate-100 tracking-tight">
                台幣兌美元匯率 (USD/TWD) K線圖
              </h3>
              <span className="text-[9px] sm:text-[10px] px-1.5 py-0.2 rounded-full font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                Yahoo 即期匯率日K (TWD=X)
              </span>
            </div>

            {/* Mobile Fast Jump back to TAIEX Chart */}
            <button
              onClick={() => taiexSectionRef.current?.scrollIntoView({ behavior: 'smooth' })}
              className="sm:hidden text-[10px] font-semibold text-blue-300 bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/30 px-2 py-0.5 rounded-md flex items-center gap-0.5 cursor-pointer"
            >
              <span>大盤K線</span>
              <ArrowUp size={11} />
            </button>
          </div>
        </div>

        {/* Legend */}
        <div className="flex items-center gap-3 sm:gap-4 text-[10px] sm:text-xs overflow-x-auto no-scrollbar bg-slate-950/70 border border-slate-800/80 px-2.5 py-1 sm:py-1.5 rounded-lg whitespace-nowrap">
          <div className="flex items-center gap-1 shrink-0">
            <span className="w-2 h-2.5 bg-rose-500 rounded-xs inline-block" />
            <span className="text-slate-300 font-medium">紅K 台幣貶 (美元升)</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <span className="w-2 h-2.5 bg-emerald-500 rounded-xs inline-block" />
            <span className="text-slate-300 font-medium">綠K 台幣升 (美元貶)</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <span className="w-3 h-0.5 bg-amber-400 rounded-full inline-block" />
            <span className="text-amber-300 font-medium">MA5</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <span className="w-3 h-0.5 bg-sky-400 rounded-full inline-block" />
            <span className="text-sky-300 font-medium">MA20</span>
          </div>
        </div>

        {/* Active Inspection HUD */}
        {activeFxPoint && (
          <div className="bg-slate-950 border border-slate-800/90 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-1.5 flex-wrap text-[11px] sm:text-xs shadow-xs">
            <div className="flex items-center gap-1 text-slate-300 shrink-0">
              <Calendar size={11} className="text-slate-400" />
              <span className="font-mono font-bold text-slate-200">{activeFxPoint.date}</span>
            </div>
            <div className="flex items-center gap-2 sm:gap-3.5 flex-wrap font-mono">
              <div>
                <span className="text-slate-500 mr-0.5 font-sans">開</span>
                <span className="text-slate-200">{activeFxPoint.open.toFixed(3)}</span>
              </div>
              <div>
                <span className="text-slate-500 mr-0.5 font-sans">高</span>
                <span className="text-rose-300">{activeFxPoint.high.toFixed(3)}</span>
              </div>
              <div>
                <span className="text-slate-500 mr-0.5 font-sans">低</span>
                <span className="text-emerald-300">{activeFxPoint.low.toFixed(3)}</span>
              </div>
              <div>
                <span className="text-slate-400 mr-0.5 font-sans">收</span>
                <span className={`font-bold ${activeFxPoint.change >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                  {activeFxPoint.close.toFixed(3)}
                </span>
                <span className={`text-[10px] ml-1 ${activeFxPoint.change >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                  ({activeFxPoint.change >= 0 ? `+${activeFxPoint.change.toFixed(3)}` : activeFxPoint.change.toFixed(3)} / {activeFxPoint.changePct >= 0 ? `+${activeFxPoint.changePct}%` : `${activeFxPoint.changePct}%`})
                </span>
              </div>
              <div className="hidden md:flex items-center gap-2 text-[10px] text-slate-400">
                {activeFxPoint.ma5 !== undefined && <span className="text-amber-300">MA5 {activeFxPoint.ma5.toFixed(3)}</span>}
                {activeFxPoint.ma20 !== undefined && <span className="text-sky-300">MA20 {activeFxPoint.ma20.toFixed(3)}</span>}
              </div>
            </div>
          </div>
        )}

        {/* USD/TWD Candlestick SVG Chart */}
        <div className="relative w-full overflow-hidden bg-slate-950/80 border border-slate-800/80 rounded-lg p-0.5 select-none">
          {isLoading ? (
            <div className="h-52 sm:h-68 lg:h-80 flex flex-col items-center justify-center gap-2 text-slate-400">
              <RefreshCw size={20} className="animate-spin text-amber-500" />
              <span className="text-xs">載入台幣兌美元匯率 K線中...</span>
            </div>
          ) : fxChartMetrics && data && data.usdTwdSeries.length > 1 ? (
            <div className="w-full">
              <svg
                ref={fxChartSvgRef}
                viewBox="0 0 900 290"
                className="w-full h-52 sm:h-68 lg:h-80 touch-none select-none cursor-crosshair"
                onPointerDown={(e) => {
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch (_) {}
                  handleFxPointerMove(e);
                }}
                onPointerMove={handleFxPointerMove}
                onPointerUp={(e) => {
                  try {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  } catch (_) {}
                }}
                onPointerLeave={handleFxPointerLeave}
                onPointerCancel={handleFxPointerLeave}
              >
                {(() => {
                  const { count, yFxMin, yFxMax } = fxChartMetrics;
                  const fxSeries = data.usdTwdSeries;
                  const pLeft = 54;
                  const pRight = 18;
                  const pTop = 22;
                  const pBottom = 28;
                  const plotW = 900 - pLeft - pRight;
                  const plotH = 290 - pTop - pBottom;

                  const stepW = plotW / count;
                  const getX = (idx: number) => pLeft + idx * stepW + stepW / 2;
                  const getYFx = (val: number) => {
                    const ratio = (val - yFxMin) / (yFxMax - yFxMin || 1);
                    return pTop + plotH - ratio * plotH;
                  };

                  const candleW = Math.max(1.5, Math.min(9.5, stepW * 0.66));

                  let ma5D = '';
                  let ma20D = '';
                  fxSeries.forEach((pt, i) => {
                    const x = getX(i);
                    const y5 = getYFx(pt.ma5 ?? pt.close);
                    const y20 = getYFx(pt.ma20 ?? pt.close);
                    ma5D += i === 0 ? `M ${x.toFixed(1)} ${y5.toFixed(1)}` : ` L ${x.toFixed(1)} ${y5.toFixed(1)}`;
                    ma20D += i === 0 ? `M ${x.toFixed(1)} ${y20.toFixed(1)}` : ` L ${x.toFixed(1)} ${y20.toFixed(1)}`;
                  });

                  const gridRatios = [0, 0.25, 0.5, 0.75, 1];
                  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => {
                    const idx = Math.min(count - 1, Math.round(r * (count - 1)));
                    return { x: getX(idx), date: fxSeries[idx].date };
                  });

                  const curIdx = fxHoverIndex !== null ? fxHoverIndex : count - 1;
                  const activeX = getX(curIdx);
                  const activeYClose = getYFx(fxSeries[curIdx].close);

                  return (
                    <g>
                      {gridRatios.map((r, i) => {
                        const y = pTop + plotH * (1 - r);
                        const val = yFxMin + (yFxMax - yFxMin) * r;
                        return (
                          <g key={i}>
                            <line
                              x1={pLeft}
                              y1={y}
                              x2={pLeft + plotW}
                              y2={y}
                              stroke="#1e293b"
                              strokeWidth="1"
                              strokeDasharray={r === 0 ? 'none' : '4 4'}
                            />
                            <text
                              x={pLeft - 6}
                              y={y + 3}
                              textAnchor="end"
                              fill="#94a3b8"
                              fontSize="8.5"
                              fontFamily="monospace"
                            >
                              {val.toFixed(2)}
                            </text>
                          </g>
                        );
                      })}

                      {/* MA20 & MA5 */}
                      <path d={ma20D} fill="none" stroke="#38bdf8" strokeWidth="1.4" opacity="0.85" />
                      <path d={ma5D} fill="none" stroke="#f59e0b" strokeWidth="1.4" opacity="0.9" />

                      {/* FX Candlesticks */}
                      {fxSeries.map((pt, i) => {
                        const cx = getX(i);
                        const isUp = pt.close >= pt.open;
                        const color = isUp ? '#f43f5e' : '#10b981';
                        const yHigh = getYFx(pt.high);
                        const yLow = getYFx(pt.low);
                        const yOpen = getYFx(pt.open);
                        const yClose = getYFx(pt.close);
                        const bodyTop = Math.min(yOpen, yClose);
                        const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
                        const isFocused = i === curIdx;

                        return (
                          <g key={pt.date} opacity={fxHoverIndex === null || isFocused ? 1 : 0.88}>
                            <line x1={cx} y1={yHigh} x2={cx} y2={yLow} stroke={color} strokeWidth={isFocused ? '1.6' : '1'} />
                            <rect
                              x={cx - candleW / 2}
                              y={bodyTop}
                              width={candleW}
                              height={bodyH}
                              fill={color}
                              stroke={isFocused ? '#ffffff' : 'none'}
                              strokeWidth={isFocused ? '0.8' : '0'}
                              rx="0.6"
                            />
                          </g>
                        );
                      })}

                      {/* X-axis baseline & labels */}
                      <line x1={pLeft} y1={pTop + plotH} x2={pLeft + plotW} y2={pTop + plotH} stroke="#334155" strokeWidth="1" />
                      {xTicks.map((t, i) => (
                        <text
                          key={i}
                          x={t.x}
                          y={pTop + plotH + 16}
                          textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}
                          fill="#64748b"
                          fontSize="8.5"
                          fontFamily="monospace"
                        >
                          {t.date.slice(5)}
                        </text>
                      ))}

                      {/* Crosshair */}
                      <line
                        x1={activeX}
                        y1={pTop}
                        x2={activeX}
                        y2={pTop + plotH}
                        stroke="#94a3b8"
                        strokeWidth="1.1"
                        strokeDasharray="3 3"
                        opacity="0.85"
                      />
                      <line
                        x1={pLeft}
                        y1={activeYClose}
                        x2={pLeft + plotW}
                        y2={activeYClose}
                        stroke="#64748b"
                        strokeWidth="0.9"
                        strokeDasharray="2 3"
                        opacity="0.65"
                      />

                      {/* Floating Capsule Tooltip */}
                      <g transform={`translate(${Math.max(pLeft + 84, Math.min(pLeft + plotW - 84, activeX))}, ${pTop + 11})`}>
                        <rect x="-82" y="-10" width="164" height="20" rx="4" fill="#020617" fillOpacity="0.94" stroke="#334155" strokeWidth="0.9" />
                        <text x="0" y="3.5" textAnchor="middle" fill="#f8fafc" fontSize="8.5" fontWeight="bold" fontFamily="monospace">
                          {fxSeries[curIdx].date.slice(5)} · 收 {fxSeries[curIdx].close.toFixed(3)} ({fxSeries[curIdx].change >= 0 ? `+${fxSeries[curIdx].change.toFixed(3)}` : fxSeries[curIdx].change.toFixed(3)})
                        </text>
                      </g>
                    </g>
                  );
                })()}
              </svg>
            </div>
          ) : (
            <div className="h-52 sm:h-68 lg:h-80 flex items-center justify-center text-xs text-slate-400">
              暫無台幣兌美元匯率 K線資料
            </div>
          )}
        </div>
      </div>

      {/* 4. 台灣加權指數 & 微型臺指期貨 (微台 TMF) 散戶多空比 · 同步雙軸走勢圖 */}
      <div
        ref={retailSectionRef}
        className="bg-slate-900 border border-slate-800 rounded-xl sm:rounded-2xl p-2.5 sm:p-4 shadow-xl flex flex-col gap-2 sm:gap-2.5"
      >
        {/* Header & Signal Summary */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/60 pb-2">
          <div className="flex items-center justify-between w-full sm:w-auto">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-purple-500/20 text-purple-400 border border-purple-500/30 flex items-center justify-center shrink-0">
                <Users size={15} />
              </div>
              <div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <h3 className="text-xs sm:text-sm lg:text-base font-extrabold text-slate-100 tracking-tight">
                    加權指數 & 微台散戶多空比
                  </h3>
                  <span className="text-[9px] sm:text-[10px] px-1.5 py-0.2 rounded-full font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">
                    期交所官方微台 (TMF) 真實籌碼
                  </span>
                </div>
              </div>
            </div>

            {/* Mobile Fast Jump to TAIEX K-line Chart */}
            <button
              onClick={() => taiexSectionRef.current?.scrollIntoView({ behavior: 'smooth' })}
              className="sm:hidden text-[10px] font-semibold text-blue-300 bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/30 px-2 py-0.5 rounded-md flex items-center gap-0.5 cursor-pointer"
            >
              <span>大盤K線</span>
              <ArrowUp size={11} />
            </button>
          </div>
        </div>

        {/* Legend: Horizontal scrollable strip on mobile */}
        <div className="flex items-center gap-3 sm:gap-4 text-[10px] sm:text-xs overflow-x-auto no-scrollbar bg-slate-950/70 border border-slate-800/80 px-2.5 py-1 sm:py-1.5 rounded-lg whitespace-nowrap">
          <div className="flex items-center gap-1 shrink-0">
            <span className="w-3 h-0.5 bg-blue-400 rounded-full inline-block" />
            <span className="text-slate-300 font-medium">加權指數 [左]</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <span className="w-2.5 h-2 bg-rose-500/80 rounded-xs inline-block" />
            <span className="text-slate-300 font-medium">微台散戶偏多 [正值/誘多]</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <span className="w-2.5 h-2 bg-emerald-500/80 rounded-xs inline-block" />
            <span className="text-slate-300 font-medium">微台散戶偏空 [負值/軋空]</span>
          </div>
          <div className="flex items-center gap-1 text-slate-400 shrink-0">
            <span className="w-2.5 border-b border-dashed border-slate-400 inline-block" />
            <span>0% 中軸線</span>
          </div>
          <div className="flex items-center gap-1 text-rose-400 shrink-0">
            <span className="w-2.5 border-b border-dashed border-rose-500 inline-block" />
            <span>+20% 偏多套牢</span>
          </div>
          <div className="flex items-center gap-1 text-emerald-400 shrink-0">
            <span className="w-2.5 border-b border-dashed border-emerald-500 inline-block" />
            <span>-20% 主力軋空</span>
          </div>
        </div>

        {/* Active Inspection Crosshair Inspector Banner (Streamlined Compact HUD) */}
        {activeRetailPoint && (
          <div className="bg-slate-950 border border-slate-800/90 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-1.5 flex-wrap text-[11px] sm:text-xs shadow-xs">
            <div className="flex items-center gap-1 text-slate-300 shrink-0">
              <Calendar size={11} className="text-slate-400" />
              <span className="font-mono font-bold text-slate-200">{activeRetailPoint.date}</span>
            </div>
            <div className="flex items-center gap-2 sm:gap-4 flex-wrap">
              <div>
                <span className="text-slate-400 mr-1">加權:</span>
                <span className="font-mono font-bold text-blue-400">
                  {activeRetailPoint.taiexClose.toLocaleString()}
                </span>
                <span className={`font-mono text-[10px] ml-1 ${activeRetailPoint.taiexChange >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                  ({activeRetailPoint.taiexChange >= 0 ? `+${activeRetailPoint.taiexChange}` : activeRetailPoint.taiexChange})
                </span>
              </div>
              <div>
                <span className="text-slate-400 mr-1">微台散戶比:</span>
                <span className={`font-mono font-black ${
                  activeRetailPoint.retailRatio > 20
                    ? 'text-rose-400'
                    : activeRetailPoint.retailRatio > 0
                    ? 'text-amber-400'
                    : activeRetailPoint.retailRatio < -20
                    ? 'text-emerald-400'
                    : 'text-blue-400'
                }`}>
                  {activeRetailPoint.retailRatio > 0 ? `+${activeRetailPoint.retailRatio}%` : `${activeRetailPoint.retailRatio}%`}
                </span>
              </div>
              <div>
                <span className="text-slate-400 mr-1">淨部位:</span>
                <span className={`font-mono font-bold ${activeRetailPoint.retailNet >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                  {activeRetailPoint.retailNet >= 0 ? `+${activeRetailPoint.retailNet.toLocaleString()}口` : `${activeRetailPoint.retailNet.toLocaleString()}口`}
                </span>
              </div>
              <div className="hidden md:block text-slate-400 text-[10px] font-mono">
                <span>(多 {activeRetailPoint.retailLong.toLocaleString()} / 空 {activeRetailPoint.retailShort.toLocaleString()})</span>
              </div>
            </div>
          </div>
        )}

        {/* Dual-Axis SVG Chart: Retail Sentiment vs TAIEX (Height optimized for mobile) */}
        <div className="relative w-full overflow-hidden bg-slate-950/80 border border-slate-800/80 rounded-lg p-0.5 select-none">
          {isLoading ? (
            <div className="h-52 sm:h-72 lg:h-88 flex flex-col items-center justify-center gap-2 text-slate-400">
              <RefreshCw size={20} className="animate-spin text-purple-500" />
              <span className="text-xs">載入加權指數與微台散戶多空比中...</span>
            </div>
          ) : error ? (
            <div className="h-52 sm:h-72 lg:h-88 flex flex-col items-center justify-center gap-2 text-rose-400 p-4 text-center">
              <AlertTriangle size={20} />
              <span className="text-xs">{error}</span>
            </div>
          ) : retailChartMetrics && data && data.series.length > 1 ? (
            <div className="w-full">
              <svg
                ref={retailChartSvgRef}
                viewBox="0 0 900 340"
                className="w-full h-52 sm:h-72 lg:h-88 touch-none"
                onPointerDown={(e) => {
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch (_) {}
                  handleRetailPointerMove(e);
                }}
                onPointerMove={handleRetailPointerMove}
                onPointerUp={(e) => {
                  try {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  } catch (_) {}
                }}
                onPointerLeave={handleRetailPointerLeave}
                onPointerCancel={handleRetailPointerLeave}
              >
                <defs>
                  <linearGradient id="retailTaiexGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.2" />
                    <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.0" />
                  </linearGradient>
                  <linearGradient id="retailBullishBarGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#f43f5e" stopOpacity="0.85" />
                    <stop offset="100%" stopColor="#fb7185" stopOpacity="0.35" />
                  </linearGradient>
                  <linearGradient id="retailBearishBarGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#34d399" stopOpacity="0.35" />
                    <stop offset="100%" stopColor="#10b981" stopOpacity="0.85" />
                  </linearGradient>
                </defs>

                {(() => {
                  const { count, yTaiexMin, yTaiexMax, yRetailMin, yRetailMax, maxAbsRatio } = retailChartMetrics;
                  const series = data.series;
                  const pLeft = 48;
                  const pRight = 44;
                  const pTop = 24;
                  const pBottom = 28;
                  const svgW = 900;
                  const svgH = 340;
                  const plotW = svgW - pLeft - pRight;
                  const plotH = svgH - pTop - pBottom;

                  const getX = (idx: number) => pLeft + (idx / (count - 1)) * plotW;
                  const getYTaiex = (val: number) => {
                    const ratio = (val - yTaiexMin) / (yTaiexMax - yTaiexMin || 1);
                    return pTop + plotH - ratio * plotH;
                  };
                  const getYRetail = (val: number) => {
                    const ratio = (val - yRetailMin) / (yRetailMax - yRetailMin || 1);
                    return pTop + plotH - ratio * plotH;
                  };

                  const y0 = getYRetail(0);
                  const yPlus20 = getYRetail(20);
                  const yMinus20 = getYRetail(-20);

                  let taiexLineD = '';
                  let taiexAreaD = '';
                  let retailSplineD = '';

                  series.forEach((pt, i) => {
                    const x = getX(i);
                    const yT = getYTaiex(pt.taiexClose);
                    const yR = getYRetail(pt.retailRatio || 0);

                    if (i === 0) {
                      taiexLineD = `M ${x.toFixed(1)} ${yT.toFixed(1)}`;
                      taiexAreaD = `M ${x.toFixed(1)} ${pTop + plotH} L ${x.toFixed(1)} ${yT.toFixed(1)}`;
                      retailSplineD = `M ${x.toFixed(1)} ${yR.toFixed(1)}`;
                    } else {
                      taiexLineD += ` L ${x.toFixed(1)} ${yT.toFixed(1)}`;
                      taiexAreaD += ` L ${x.toFixed(1)} ${yT.toFixed(1)}`;
                      retailSplineD += ` L ${x.toFixed(1)} ${yR.toFixed(1)}`;
                    }
                  });

                  taiexAreaD += ` L ${pLeft + plotW} ${pTop + plotH} Z`;

                  const barWidth = Math.max(2, Math.min(9, (plotW / count) * 0.72));

                  const retailTicks = [
                    { val: maxAbsRatio, y: getYRetail(maxAbsRatio) },
                    { val: 20, y: yPlus20 },
                    { val: 0, y: y0 },
                    { val: -20, y: yMinus20 },
                    { val: -maxAbsRatio, y: getYRetail(-maxAbsRatio) },
                  ];

                  const xTicks = [0, 0.25, 0.5, 0.75, 1].map(r => {
                    const idx = Math.min(count - 1, Math.round(r * (count - 1)));
                    return { x: getX(idx), date: series[idx].date };
                  });

                  const curIdx = activeRetailIndex !== null ? activeRetailIndex : count - 1;
                  const activeX = getX(curIdx);
                  const activeYTaiex = getYTaiex(series[curIdx].taiexClose);
                  const activeYRetail = getYRetail(series[curIdx].retailRatio || 0);

                  return (
                    <g>
                      {/* Grid Lines */}
                      {retailTicks.map((t, i) => (
                        <g key={i}>
                          <line
                            x1={pLeft}
                            y1={t.y}
                            x2={pLeft + plotW}
                            y2={t.y}
                            stroke={t.val === 0 ? '#475569' : '#1e293b'}
                            strokeWidth={t.val === 0 ? '1.5' : '1'}
                            strokeDasharray={t.val === 0 ? 'none' : '4 4'}
                          />
                        </g>
                      ))}

                      {/* +20% Warning Line (Rose) */}
                      {yPlus20 >= pTop && yPlus20 <= pTop + plotH && (
                        <g>
                          <line
                            x1={pLeft}
                            y1={yPlus20}
                            x2={pLeft + plotW}
                            y2={yPlus20}
                            stroke="#f43f5e"
                            strokeWidth="1.1"
                            strokeDasharray="5 3"
                            opacity="0.8"
                          />
                          <text x={pLeft + 4} y={yPlus20 - 3} fill="#f43f5e" fontSize="8.5" fontWeight="bold" fontFamily="monospace">
                            +20% 偏多套牢
                          </text>
                        </g>
                      )}

                      {/* 0% Line text */}
                      <text x={pLeft + 4} y={y0 - 3} fill="#94a3b8" fontSize="8.5" fontWeight="bold" fontFamily="monospace">
                        0% 多空分界
                      </text>

                      {/* -20% Squeeze Line (Emerald) */}
                      {yMinus20 >= pTop && yMinus20 <= pTop + plotH && (
                        <g>
                          <line
                            x1={pLeft}
                            y1={yMinus20}
                            x2={pLeft + plotW}
                            y2={yMinus20}
                            stroke="#10b981"
                            strokeWidth="1.1"
                            strokeDasharray="5 3"
                            opacity="0.8"
                          />
                          <text x={pLeft + 4} y={yMinus20 - 3} fill="#10b981" fontSize="8.5" fontWeight="bold" fontFamily="monospace">
                            -20% 主力軋空
                          </text>
                        </g>
                      )}

                      {/* Left Y-axis labels: TAIEX */}
                      <text x={pLeft - 5} y={pTop + 4} textAnchor="end" fill="#3b82f6" fontSize="9" fontWeight="bold" fontFamily="monospace">
                        {yTaiexMax.toLocaleString()}
                      </text>
                      <text x={pLeft - 5} y={y0 + 3} textAnchor="end" fill="#64748b" fontSize="8" fontFamily="monospace">
                        {Math.round((yTaiexMax + yTaiexMin) / 2).toLocaleString()}
                      </text>
                      <text x={pLeft - 5} y={pTop + plotH} textAnchor="end" fill="#3b82f6" fontSize="9" fontWeight="bold" fontFamily="monospace">
                        {yTaiexMin.toLocaleString()}
                      </text>

                      {/* Right Y-axis labels: Retail % */}
                      {retailTicks.map((t, i) => (
                        <text
                          key={i}
                          x={pLeft + plotW + 5}
                          y={t.y + 3}
                          textAnchor="start"
                          fill={t.val > 0 ? '#f43f5e' : t.val < 0 ? '#10b981' : '#94a3b8'}
                          fontSize="8.5"
                          fontWeight="bold"
                          fontFamily="monospace"
                        >
                          {t.val > 0 ? `+${t.val}%` : `${t.val}%`}
                        </text>
                      ))}

                      {/* Retail Long/Short Ratio Histogram Bars */}
                      {series.map((pt, i) => {
                        const x = getX(i) - barWidth / 2;
                        const ratio = pt.retailRatio || 0;
                        const yVal = getYRetail(ratio);
                        const isPositive = ratio >= 0;
                        const barY = isPositive ? yVal : y0;
                        const barH = Math.max(1, Math.abs(yVal - y0));

                        return (
                          <rect
                            key={i}
                            x={x}
                            y={barY}
                            width={barWidth}
                            height={barH}
                            fill={isPositive ? 'url(#retailBullishBarGrad)' : 'url(#retailBearishBarGrad)'}
                            rx="1"
                          />
                        );
                      })}

                      {/* Path 1: TAIEX Area & Line (Blue) */}
                      <path d={taiexAreaD} fill="url(#retailTaiexGradient)" />
                      <path d={taiexLineD} fill="none" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />

                      {/* Path 2: Retail Ratio Curve Line (Purple / Violet) */}
                      <path d={retailSplineD} fill="none" stroke="#c084fc" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" opacity="0.9" />

                      {/* X-axis baseline */}
                      <line x1={pLeft} y1={pTop + plotH} x2={pLeft + plotW} y2={pTop + plotH} stroke="#334155" strokeWidth="1" />

                      {/* X-axis date labels */}
                      {xTicks.map((t, i) => (
                        <text
                          key={i}
                          x={t.x}
                          y={pTop + plotH + 16}
                          textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}
                          fill="#64748b"
                          fontSize="8.5"
                          fontFamily="monospace"
                        >
                          {t.date.slice(5)}
                        </text>
                      ))}

                      {/* Active Tracking Crosshair Line */}
                      <line
                        x1={activeX}
                        y1={pTop}
                        x2={activeX}
                        y2={pTop + plotH}
                        stroke="#94a3b8"
                        strokeWidth="1.2"
                        strokeDasharray="3 3"
                        opacity="0.9"
                      />

                      {/* Active Dots on Paths */}
                      <circle cx={activeX} cy={activeYTaiex} r="4" fill="#3b82f6" stroke="#ffffff" strokeWidth="1.8" />
                      <circle cx={activeX} cy={activeYRetail} r="4.5" fill="#c084fc" stroke="#ffffff" strokeWidth="1.8" />

                      {/* Floating In-Chart Tooltip Capsule */}
                      <g transform={`translate(${Math.max(pLeft + 50, Math.min(pLeft + plotW - 50, activeX))}, ${pTop + 10})`}>
                        <rect x="-48" y="-9" width="96" height="18" rx="4" fill="#0f172a" fillOpacity="0.92" stroke="#334155" strokeWidth="0.8" />
                        <text x="0" y="3.5" textAnchor="middle" fill="#f8fafc" fontSize="8.5" fontWeight="bold" fontFamily="monospace">
                          {series[curIdx].taiexClose.toLocaleString()} / {series[curIdx].retailRatio > 0 ? `+${series[curIdx].retailRatio}%` : `${series[curIdx].retailRatio}%`}
                        </text>
                      </g>
                    </g>
                  );
                })()}
              </svg>
            </div>
          ) : null}
        </div>
      </div>

      {/* 5. 大盤最新 30 天三大法人買賣超金額 (同日堆疊柱狀圖) */}
      {institutional30d.length > 0 && instSummary && (
        <div className="bg-slate-900 border border-slate-800 rounded-xl sm:rounded-2xl p-2.5 sm:p-4 shadow-xl flex flex-col gap-2 sm:gap-2.5">
          {/* Header & Party Filter */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/60 pb-2">
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center justify-center shrink-0">
                <BarChart3 size={15} />
              </div>
              <h3 className="text-xs sm:text-sm lg:text-base font-extrabold text-slate-100 tracking-tight">
                大盤最新{instSummary.days}天三大法人買賣超金額
              </h3>
              <span className="text-[9px] sm:text-[10px] px-1.5 py-0.2 rounded-full font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                TWSE BFI82U 官方 (億元)
              </span>
            </div>

            <div className="flex items-center justify-end gap-2 flex-wrap">
              {/* Institution Party Filter */}
              <div className="flex items-center bg-slate-950 border border-slate-800 rounded-lg p-0.5 shadow-inner">
                {(
                  [
                    { key: 'total', label: '三大法人' },
                    { key: 'foreign', label: '外資' },
                    { key: 'trust', label: '投信' },
                    { key: 'dealer', label: '自營商' },
                  ] as Array<{ key: InstParty; label: string }>
                ).map((tab) => (
                  <button
                    key={tab.key}
                    onClick={() => setInstParty(tab.key)}
                    className={`px-2 py-0.5 sm:py-1 text-[10px] sm:text-xs rounded-md font-semibold transition-all cursor-pointer ${
                      instParty === tab.key
                        ? tab.key === 'foreign'
                          ? 'bg-blue-600 text-white shadow-xs'
                          : tab.key === 'trust'
                          ? 'bg-orange-600 text-white shadow-xs'
                          : tab.key === 'dealer'
                          ? 'bg-purple-600 text-white shadow-xs'
                          : 'bg-blue-600 text-white shadow-xs'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Color Legend Strip: 藍=外資 / 橘=投信 / 紫=自營 */}
          <div className="flex items-center gap-3 sm:gap-4 text-[10px] sm:text-xs overflow-x-auto no-scrollbar bg-slate-950/70 border border-slate-800/80 px-2.5 py-1 sm:py-1.5 rounded-lg whitespace-nowrap">
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="w-2.5 h-2.5 rounded-xs bg-blue-500 inline-block" />
              <span className="text-blue-300 font-semibold">外資 (藍色)</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="w-2.5 h-2.5 rounded-xs bg-orange-500 inline-block" />
              <span className="text-orange-300 font-semibold">投信 (橘色)</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="w-2.5 h-2.5 rounded-xs bg-purple-500 inline-block" />
              <span className="text-purple-300 font-semibold">自營商 (紫色)</span>
            </div>
            <div className="flex items-center gap-2 text-slate-400 shrink-0 ml-auto text-[10px]">
              <span>0軸以上(+)買超 / 以下(-)賣超</span>
            </div>
          </div>

          {/* 30-Day Cumulative Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono">
            <div className="bg-slate-950/70 border border-slate-800/80 rounded-lg p-2 flex flex-col">
              <span className="text-slate-400 text-[10px]">{instSummary.days}日合計累計</span>
              <span className={`font-bold text-xs sm:text-sm mt-0.5 ${instSummary.total >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                {instSummary.total >= 0 ? `+${instSummary.total.toLocaleString()}` : instSummary.total.toLocaleString()} 億
              </span>
            </div>
            <div className="bg-slate-950/70 border border-blue-500/30 rounded-lg p-2 flex flex-col">
              <span className="text-blue-300 text-[10px] flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-blue-500 inline-block" />
                <span>{instSummary.days}日外資累計</span>
              </span>
              <span className={`font-bold text-xs sm:text-sm mt-0.5 ${instSummary.foreign >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                {instSummary.foreign >= 0 ? `+${instSummary.foreign.toLocaleString()}` : instSummary.foreign.toLocaleString()} 億
              </span>
            </div>
            <div className="bg-slate-950/70 border border-orange-500/30 rounded-lg p-2 flex flex-col">
              <span className="text-orange-300 text-[10px] flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-orange-500 inline-block" />
                <span>{instSummary.days}日投信累計</span>
              </span>
              <span className={`font-bold text-xs sm:text-sm mt-0.5 ${instSummary.trust >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                {instSummary.trust >= 0 ? `+${instSummary.trust.toLocaleString()}` : instSummary.trust.toLocaleString()} 億
              </span>
            </div>
            <div className="bg-slate-950/70 border border-purple-500/30 rounded-lg p-2 flex flex-col">
              <span className="text-purple-300 text-[10px] flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-purple-500 inline-block" />
                <span>{instSummary.days}日自營商累計</span>
              </span>
              <span className={`font-bold text-xs sm:text-sm mt-0.5 ${instSummary.dealer >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                {instSummary.dealer >= 0 ? `+${instSummary.dealer.toLocaleString()}` : instSummary.dealer.toLocaleString()} 億
              </span>
            </div>
          </div>

          {/* Active Date HUD */}
          {activeInstPoint && (
            <div className="bg-slate-950 border border-slate-800/90 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-1.5 flex-wrap text-[11px] sm:text-xs shadow-xs">
              <div className="flex items-center gap-1 text-slate-300 shrink-0">
                <Calendar size={11} className="text-slate-400" />
                <span className="font-mono font-bold text-slate-200">{activeInstPoint.date}</span>
              </div>
              <div className="flex items-center gap-2 sm:gap-4 flex-wrap font-mono">
                <div>
                  <span className="text-slate-400 mr-1 font-sans">合計:</span>
                  <span className={`font-bold ${activeInstPoint.totalYi >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                    {activeInstPoint.totalYi >= 0 ? `+${activeInstPoint.totalYi}` : activeInstPoint.totalYi}億
                  </span>
                </div>
                <div>
                  <span className="text-blue-400 mr-1 font-sans">外資:</span>
                  <span className={`font-bold ${activeInstPoint.foreignYi >= 0 ? 'text-blue-300' : 'text-blue-400/80'}`}>
                    {activeInstPoint.foreignYi >= 0 ? `+${activeInstPoint.foreignYi}` : activeInstPoint.foreignYi}億
                  </span>
                </div>
                <div>
                  <span className="text-orange-400 mr-1 font-sans">投信:</span>
                  <span className={`font-bold ${activeInstPoint.trustYi >= 0 ? 'text-orange-300' : 'text-orange-400/80'}`}>
                    {activeInstPoint.trustYi >= 0 ? `+${activeInstPoint.trustYi}` : activeInstPoint.trustYi}億
                  </span>
                </div>
                <div>
                  <span className="text-purple-400 mr-1 font-sans">自營:</span>
                  <span className={`font-bold ${activeInstPoint.dealerYi >= 0 ? 'text-purple-300' : 'text-purple-400/80'}`}>
                    {activeInstPoint.dealerYi >= 0 ? `+${activeInstPoint.dealerYi}` : activeInstPoint.dealerYi}億
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Stacked Bar Chart Visualization */}
          <div className="relative w-full overflow-hidden bg-slate-950/80 border border-slate-800/80 rounded-lg p-1 select-none">
            <svg
              ref={instBarSvgRef}
              viewBox="0 0 900 300"
              className="w-full h-60 sm:h-76 lg:h-88 touch-none select-none cursor-crosshair"
              onPointerDown={(e) => {
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch (_) {}
                handleInstBarPointerMove(e);
              }}
              onPointerMove={handleInstBarPointerMove}
              onPointerUp={(e) => {
                try {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                } catch (_) {}
              }}
              onPointerLeave={() => setActiveInstDate(null)}
              onPointerCancel={() => setActiveInstDate(null)}
            >
              {(() => {
                const count = institutional30d.length;
                const pLeft = 52;
                const pRight = 16;
                const pTop = 18;
                const pBottom = 26;
                const plotW = 900 - pLeft - pRight;
                const plotH = 300 - pTop - pBottom;

                const maxAbs = Math.max(
                  50,
                  Math.ceil(
                    Math.max(
                      ...institutional30d.map((d) => {
                        if (instParty === 'total') {
                          const posSum =
                            Math.max(0, d.foreignYi) +
                            Math.max(0, d.trustYi) +
                            Math.max(0, d.dealerYi);
                          const negSum = Math.abs(
                            Math.min(0, d.foreignYi) +
                              Math.min(0, d.trustYi) +
                              Math.min(0, d.dealerYi)
                          );
                          return Math.max(posSum, negSum);
                        }
                        return Math.abs(getInstPartyVal(d, instParty));
                      })
                    ) / 50
                  ) * 50
                );
                const y0 = pTop + plotH / 2;
                const stepW = plotW / count;
                const toY = (v: number) => y0 - (v / maxAbs) * (plotH / 2);

                const gridVals = [maxAbs, maxAbs / 2, 0, -maxAbs / 2, -maxAbs];
                const xLabelIdxs = [0, Math.floor(count * 0.25), Math.floor(count * 0.5), Math.floor(count * 0.75), count - 1];

                const singleColor =
                  instParty === 'foreign'
                    ? PARTY_COLORS.foreign.color
                    : instParty === 'trust'
                    ? PARTY_COLORS.trust.color
                    : PARTY_COLORS.dealer.color;

                  return (
                    <g>
                      {gridVals.map((gv, gi) => {
                        const gy = toY(gv);
                        return (
                          <g key={gi}>
                            <line
                              x1={pLeft}
                              y1={gy}
                              x2={pLeft + plotW}
                              y2={gy}
                              stroke={gv === 0 ? '#475569' : '#1e293b'}
                              strokeWidth={gv === 0 ? '1.4' : '1'}
                              strokeDasharray={gv === 0 ? 'none' : '4 4'}
                            />
                            <text
                              x={pLeft - 6}
                              y={gy + 3}
                              textAnchor="end"
                              fill={gv > 0 ? '#cbd5e1' : gv < 0 ? '#94a3b8' : '#e2e8f0'}
                              fontSize="8.5"
                              fontWeight="bold"
                              fontFamily="monospace"
                            >
                              {gv > 0 ? `+${Math.round(gv)}` : Math.round(gv)}
                            </text>
                          </g>
                        );
                      })}

                      {institutional30d.map((item, idx) => {
                        const groupX = pLeft + idx * stepW;
                        const isActive = activeInstPoint?.date === item.date;
                        const barW = Math.max(6, stepW * 0.72);
                        const bx = groupX + (stepW - barW) / 2;

                        if (instParty === 'total') {
                          const parties = [
                            { v: item.foreignYi, color: PARTY_COLORS.foreign.color },
                            { v: item.trustYi, color: PARTY_COLORS.trust.color },
                            { v: item.dealerYi, color: PARTY_COLORS.dealer.color },
                          ];
                          let posCursor = 0;
                          let negCursor = 0;

                          return (
                            <g key={item.date}>
                              {isActive && (
                                <rect
                                  x={groupX + 1}
                                  y={pTop}
                                  width={stepW - 2}
                                  height={plotH}
                                  fill="#ffffff"
                                  fillOpacity="0.06"
                                  rx="2"
                                />
                              )}
                              {parties.map((b, bi) => {
                                if (b.v === 0) return null;
                                let barY = y0;
                                let barH = 0;
                                if (b.v > 0) {
                                  const yTop = toY(posCursor + b.v);
                                  const yBot = toY(posCursor);
                                  barY = yTop;
                                  barH = Math.max(1.5, yBot - yTop);
                                  posCursor += b.v;
                                } else {
                                  const yTop = toY(negCursor);
                                  const yBot = toY(negCursor + b.v);
                                  barY = yTop;
                                  barH = Math.max(1.5, yBot - yTop);
                                  negCursor += b.v;
                                }
                                return (
                                  <rect
                                    key={bi}
                                    x={bx}
                                    y={barY}
                                    width={barW}
                                    height={barH}
                                    rx="1.5"
                                    fill={b.color}
                                    fillOpacity={isActive ? 1 : 0.88}
                                    stroke={isActive ? '#ffffff' : '#020617'}
                                    strokeWidth={isActive ? '1' : '0.6'}
                                  />
                                );
                              })}
                            </g>
                          );
                        }

                        const v = getInstPartyVal(item, instParty);
                        const yVal = toY(v);
                        const barY = v >= 0 ? yVal : y0;
                        const barH = Math.max(2, Math.abs(yVal - y0));

                        return (
                          <rect
                            key={item.date}
                            x={bx}
                            y={barY}
                            width={barW}
                            height={barH}
                            rx="2"
                            fill={singleColor}
                            fillOpacity={isActive ? 1 : 0.85}
                            stroke={isActive ? '#ffffff' : 'none'}
                            strokeWidth={isActive ? '1.5' : '0'}
                          />
                        );
                      })}

                      {xLabelIdxs.map((idx, i) => (
                        <text
                          key={i}
                          x={pLeft + idx * stepW + stepW / 2}
                          y={pTop + plotH + 16}
                          textAnchor={i === 0 ? 'start' : i === xLabelIdxs.length - 1 ? 'end' : 'middle'}
                          fill="#64748b"
                          fontSize="8.5"
                          fontFamily="monospace"
                        >
                          {institutional30d[idx].date.slice(5)}
                        </text>
                      ))}
                    </g>
                  );
                })()}
              </svg>
          </div>
        </div>
      )}
    </div>
  );
};
