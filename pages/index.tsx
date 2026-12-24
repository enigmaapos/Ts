import { useEffect, useState, useMemo, useDeferredValue, useRef } from "react";

function calculateEMA(data: number[], period: number) {
  if (!Array.isArray(data) || !Number.isInteger(period) || period < 1) return [];
  const k = 2 / (period + 1);
  const ema: number[] = [];
  let previousEma: number | null = null;
  let seedSum = 0;

  for (let i = 0; i < data.length; i++) {
    const value = Number(data[i]);
    if (!Number.isFinite(value)) {
      ema.push(NaN);
      previousEma = null;
      seedSum = 0;
      continue;
    }
    if (i < period - 1) {
      seedSum += value;
      ema.push(NaN);
      continue;
    }
    if (i === period - 1 || previousEma === null) {
      // Standard EMA initialization: the first valid EMA is the period SMA.
      // Do not smooth the seed candle a second time.
      if (i === period - 1) seedSum += value;
      else seedSum = value;
      previousEma = i === period - 1
        ? seedSum / period
        : value;
      ema.push(previousEma);
      continue;
    }
    const currentEma = value * k + previousEma * (1 - k);
    ema.push(currentEma);
    previousEma = currentEma;
  }
  return ema;
}

function getCurrentEMAGapPercentage(data: number[], periodShort: number, periodLong: number): number | null {
  const emaShort = calculateEMA(data, periodShort);
  const emaLong = calculateEMA(data, periodLong);

  const lastShort = emaShort[emaShort.length - 1];
  const lastLong = emaLong[emaLong.length - 1];

  // Ensure values are valid numbers
  if (!Number.isFinite(lastShort) || !Number.isFinite(lastLong) || lastLong === 0) return null;

  const gapPercentage = ((lastShort - lastLong) / lastLong) * 100;
  return gapPercentage;
}

function isEMA14InsideRange(ema14Arr: number[], ema70Arr: number[], ema200Arr: number[], lookback: number = 5) {
  const results: Array<{ candleIndex: number; inside: boolean; ema14: number; ema70: number; ema200: number }> = [];
  const end = Math.min(ema14Arr.length, ema70Arr.length, ema200Arr.length);
  const safeLookback = Number.isFinite(lookback) ? Math.max(1, Math.floor(lookback)) : 5;
  const start = Math.max(0, end - safeLookback);

  for (let i = start; i < end; i++) {
    const val14 = ema14Arr[i];
    const val70 = ema70Arr[i];
    const val200 = ema200Arr[i];
    if (!Number.isFinite(val14) || !Number.isFinite(val70) || !Number.isFinite(val200)) continue;

    const lower = Math.min(val70, val200);
    const upper = Math.max(val70, val200);
    results.push({ candleIndex: i, inside: val14 > lower && val14 < upper, ema14: val14, ema70: val70, ema200: val200 });
  }
  return results;
}

// EMA50 position between EMA100 and EMA200.
// Uses the same strict, order-independent range logic as the existing 15m EMA14 filter.
function isEMA50InsideEMA100EMA200Range(
  ema50Arr: number[],
  ema100Arr: number[],
  ema200Arr: number[],
  lookback: number = 5
) {
  const results: Array<{
    candleIndex: number;
    inside: boolean;
    ema50: number;
    ema100: number;
    ema200: number;
  }> = [];
  const start = Math.max(0, ema50Arr.length - lookback);
  const end = Math.min(ema50Arr.length, ema100Arr.length, ema200Arr.length);

  for (let i = start; i < end; i++) {
    const val50 = ema50Arr[i];
    const val100 = ema100Arr[i];
    const val200 = ema200Arr[i];
    if (!Number.isFinite(val50) || !Number.isFinite(val100) || !Number.isFinite(val200)) continue;

    const lower = Math.min(val100, val200);
    const upper = Math.max(val100, val200);
    results.push({
      candleIndex: i,
      inside: val50 > lower && val50 < upper,
      ema50: val50,
      ema100: val100,
      ema200: val200,
    });
  }

  return results;
}

function detectClosedDailyReversal(candles: Candle[]) {
  const completed = candles.filter(c => Number.isFinite(c.closeTime) && c.closeTime <= Date.now());
  if (completed.length < 205) return { available: false, pattern: 'INSUFFICIENT 1D DATA', direction: 'NONE', score: null, status: 'NO DATA', candleTime: null, close: null, rsi14: null, ema14: null, ema50: null, ema200: null, volumeRatio: null, wickRatio: null, reason: 'Need at least 205 completed daily candles for EMA200 context.' };
  const c = completed[completed.length - 1];
  const prev = completed[completed.length - 2];
  const prev2 = completed[completed.length - 3];
  const body = Math.abs(c.close - c.open);
  const range = Math.max(c.high - c.low, Number.EPSILON);
  const upper = c.high - Math.max(c.open, c.close);
  const lower = Math.min(c.open, c.close) - c.low;
  const bullish = c.close > c.open;
  const bearish = c.close < c.open;
  const prevBody = Math.abs(prev.close - prev.open);
  const prev2Body = Math.abs(prev2.close - prev2.open);
  const midpointPrev = (prev.open + prev.close) / 2;
  const smallBody = body / range <= 0.10;
  const hammer = lower >= Math.max(body * 2, range * 0.45) && upper <= range * 0.25 && body / range <= 0.38;
  const shootingStar = upper >= Math.max(body * 2, range * 0.45) && lower <= range * 0.25 && body / range <= 0.38;
  const bullishEngulfing = bullish && prev.close < prev.open && c.open <= prev.close && c.close >= prev.open && body > prevBody;
  const bearishEngulfing = bearish && prev.close > prev.open && c.open >= prev.close && c.close <= prev.open && body > prevBody;
  const morningStar = prev2.close < prev2.open && prev2Body / Math.max(prev2.high-prev2.low, Number.EPSILON) > 0.45 && prevBody / Math.max(prev.high-prev.low, Number.EPSILON) < 0.35 && bullish && c.close > (prev2.open + prev2.close) / 2;
  const eveningStar = prev2.close > prev2.open && prev2Body / Math.max(prev2.high-prev2.low, Number.EPSILON) > 0.45 && prevBody / Math.max(prev.high-prev.low, Number.EPSILON) < 0.35 && bearish && c.close < (prev2.open + prev2.close) / 2;
  const piercing = bullish && prev.close < prev.open && c.open < prev.low && c.close > midpointPrev && c.close < prev.open;
  const darkCloud = bearish && prev.close > prev.open && c.open > prev.high && c.close < midpointPrev && c.close > prev.open;
  const bullishHarami = bullish && prev.close < prev.open && c.open > prev.close && c.close < prev.open && body < prevBody * 0.65;
  const bearishHarami = bearish && prev.close > prev.open && c.open < prev.close && c.close > prev.open && body < prevBody * 0.65;
  const bullishDoji = smallBody && lower > upper * 1.5;
  const bearishDoji = smallBody && upper > lower * 1.5;
  const patterns: Array<{name:string; direction:'BULLISH'|'BEARISH'; points:number}> = [];
  if (bullishEngulfing) patterns.push({name:'Bullish Engulfing',direction:'BULLISH',points:3});
  if (hammer) patterns.push({name:'Hammer',direction:'BULLISH',points:2});
  if (morningStar) patterns.push({name:'Morning Star',direction:'BULLISH',points:3});
  if (piercing) patterns.push({name:'Piercing Line',direction:'BULLISH',points:2});
  if (bullishHarami) patterns.push({name:'Bullish Harami',direction:'BULLISH',points:1});
  if (bullishDoji) patterns.push({name:'Dragonfly-like Doji',direction:'BULLISH',points:1});
  if (bearishEngulfing) patterns.push({name:'Bearish Engulfing',direction:'BEARISH',points:3});
  if (shootingStar) patterns.push({name:'Shooting Star',direction:'BEARISH',points:2});
  if (eveningStar) patterns.push({name:'Evening Star',direction:'BEARISH',points:3});
  if (darkCloud) patterns.push({name:'Dark Cloud Cover',direction:'BEARISH',points:2});
  if (bearishHarami) patterns.push({name:'Bearish Harami',direction:'BEARISH',points:1});
  if (bearishDoji) patterns.push({name:'Gravestone-like Doji',direction:'BEARISH',points:1});
  const closes = completed.map(x=>x.close);
  const ema14s = calculateEMA(closes,14), ema50s = calculateEMA(closes,50), ema200s = calculateEMA(closes,200);
  const rsi = calculateRSI(closes,14);
  const avgVol = completed.slice(-21,-1).reduce((a,x)=>a+x.volume,0)/20;
  const volumeRatio = avgVol > 0 ? c.volume/avgVol : null;
  const ema14 = ema14s.at(-1) ?? null, ema50 = ema50s.at(-1) ?? null, ema200 = ema200s.at(-1) ?? null;
  const rsi14 = rsi.at(-1) ?? null;
  const wickRatio = (upper+lower)/range;
  if (!patterns.length) return { available:true, pattern:'NO REVERSAL PATTERN', direction:'NONE', score:0, status:'NO PATTERN', candleTime:c.closeTime, close:c.close, rsi14, ema14, ema50, ema200, volumeRatio, wickRatio, reason:'Latest completed 1D candle did not match the configured reversal patterns.' };
  const directions = new Set(patterns.map(x=>x.direction));
  const direction = directions.size > 1 ? 'MIXED' : patterns[0].direction;
  const patternPoints = Math.max(...patterns.map(x=>x.points));
  const trendSupport = direction === 'BULLISH' ? (c.close > ema14 ? 1 : 0) + (rsi14 !== null && rsi14 > 50 ? 1 : 0) : direction === 'BEARISH' ? (c.close < ema14 ? 1 : 0) + (rsi14 !== null && rsi14 < 50 ? 1 : 0) : 0;
  const volumeSupport = volumeRatio !== null && volumeRatio >= 1.2 ? 1 : 0;
  const score = Math.min(100, 35 + patternPoints * 12 + trendSupport * 8 + volumeSupport * 7);
  return { available:true, pattern:patterns.map(x=>x.name).join(' + '), direction, score, status:direction==='MIXED'?'CONFLICTING PATTERNS':score>=75?'STRONG PATTERN':score>=55?'PATTERN + SUPPORT':'EARLY PATTERN', candleTime:c.closeTime, close:c.close, rsi14, ema14, ema50, ema200, volumeRatio, wickRatio, reason:'Pattern is based on the latest fully closed Binance 1D candle. Score measures pattern/context evidence, not probability of reversal.', aboveEma14:c.close>ema14, aboveEma50:c.close>ema50, aboveEma200:c.close>ema200 };
}

function calculateRSI(closes: number[], period = 3): number[] {
  if (!Array.isArray(closes) || !Number.isInteger(period) || period < 1 || closes.length <= period) return [];

  const rsi: number[] = new Array(closes.length).fill(NaN);
  let gains = 0;
  let losses = 0;

  // Wilder's initial average gain/loss.
  for (let i = 1; i <= period; i++) {
    const diff = Number(closes[i]) - Number(closes[i - 1]);
    if (!Number.isFinite(diff)) return rsi;
    if (diff > 0) gains += diff;
    else losses -= diff;
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;
  const toRsi = (gain: number, loss: number) => {
    if (gain === 0 && loss === 0) return 50;
    if (loss === 0) return 100;
    if (gain === 0) return 0;
    const rs = gain / loss;
    return 100 - 100 / (1 + rs);
  };
  rsi[period] = toRsi(avgGain, avgLoss);

  // Continue using Wilder's smoothing; a flat market remains neutral at RSI 50.
  for (let i = period + 1; i < closes.length; i++) {
    const diff = Number(closes[i]) - Number(closes[i - 1]);
    if (!Number.isFinite(diff)) {
      rsi[i] = NaN;
      avgGain = 0;
      avgLoss = 0;
      continue;
    }
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    rsi[i] = toRsi(avgGain, avgLoss);
  }
  return rsi;
}

type SessionRsiExtreme = {
  available: boolean;
  min: number | null;
  minTime: number | null;
  max: number | null;
  maxTime: number | null;
  sampleCount: number;
};

function calculateSessionRsiExtremes(
  candles: Candle[],
  rsiValues: number[],
  sessionStart: number,
  sessionEnd: number,
  now = Date.now()
): SessionRsiExtreme {
  let min: number | null = null;
  let max: number | null = null;
  let minTime: number | null = null;
  let maxTime: number | null = null;
  let sampleCount = 0;

  // RSI is calculated over the continuous 15m close series first, then
  // sampled only at completed candles whose OPEN time belongs to this PH session.
  const length = Math.min(candles.length, rsiValues.length);
  for (let i = 0; i < length; i++) {
    const candle = candles[i];
    const value = rsiValues[i];
    if (!Number.isFinite(value) ||
        !Number.isFinite(candle.timestamp) ||
        !Number.isFinite(candle.closeTime) ||
        candle.timestamp < sessionStart ||
        candle.timestamp >= sessionEnd ||
        candle.closeTime > now) continue;

    sampleCount++;
    if (min === null || value < min) {
      min = value;
      minTime = candle.closeTime;
    }
    if (max === null || value > max) {
      max = value;
      maxTime = candle.closeTime;
    }
  }

  return {
    available: sampleCount > 0,
    min,
    minTime,
    max,
    maxTime,
    sampleCount
  };
}


/**
 * Generic OHLCV accumulation heuristic adapted from the user's reference scanner.
 * It is CPU-only: it never makes network requests. Call it with already-loaded candles.
 */
function detectAccumulationGeneric(
  candles: Candle[],
  period = 30,
  sensitivity = 50
) {
  const closes = candles.map(c => Number(c.close));
  const lows = candles.map(c => Number(c.low));
  const volumes = candles.map(c => Number(c.volume));
  const len = Math.min(period, closes.length);

  if (len < 10 || ![...closes, ...lows, ...volumes].every(Number.isFinite)) {
    return { isAccum: false, score: 0, reasons: [] as string[], confidence: 0, relSD: 0, available: false };
  }

  const sliceC = closes.slice(-len);
  const sliceL = lows.slice(-len);
  const sliceV = volumes.slice(-len);
  const mean = sliceC.reduce((sum, value) => sum + value, 0) / sliceC.length;
  const variance = sliceC.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / sliceC.length;
  const sd = Math.sqrt(variance);
  const relSD = mean ? (sd / mean) * 100 : 0;
  const reasons: string[] = [];
  let score = 0;

  const safeSensitivity = Math.max(0, Math.min(100, Number(sensitivity) || 50));
  const strictThreshold = 2.5;
  const looseThreshold = 6.0;
  const relSDThreshold = strictThreshold + (1 - safeSensitivity / 100) * (looseThreshold - strictThreshold);

  if (relSD <= relSDThreshold) {
    score += 3;
    reasons.push(`low volatility ${relSD.toFixed(2)}% ≤ ${relSDThreshold.toFixed(2)}%`);
  } else if (relSD <= relSDThreshold * 1.6) {
    score += 1;
    reasons.push(`reduced volatility ${relSD.toFixed(2)}%`);
  }

  let lowerLowCount = 0;
  for (let i = 1; i < sliceL.length; i++) {
    if (sliceL[i] < sliceL[i - 1]) lowerLowCount++;
  }
  const lowerLowMax = 2 + Math.round((100 - safeSensitivity) / 50);
  if (lowerLowCount <= lowerLowMax) {
    score += 2;
    reasons.push(`limited lower-lows (${lowerLowCount} ≤ ${lowerLowMax})`);
  } else {
    reasons.push(`lower-lows (${lowerLowCount})`);
  }

  const volumeWindow = Math.min(8, sliceV.length);
  const volumeBaseline = sliceV.slice(-volumeWindow).reduce((sum, value) => sum + value, 0) / volumeWindow || 0.000001;
  let upCount = 0;
  let upVolHigher = 0;
  for (let i = 1; i < sliceC.length; i++) {
    if (sliceC[i] > sliceC[i - 1]) {
      upCount++;
      if (sliceV[i] > volumeBaseline * (1 + (50 - safeSensitivity) / 200)) upVolHigher++;
    }
  }
  if (upCount >= 3 && upVolHigher >= Math.max(1, Math.round(upCount * 0.4))) {
    score += 3;
    reasons.push(`buyers on higher-volume up-bars (${upVolHigher}/${upCount})`);
  } else if (upCount >= 2) {
    score += 1;
    reasons.push(`some up bars (${upCount})`);
  }

  const ema14 = calculateEMA(sliceC, Math.min(14, sliceC.length)).at(-1);
  const ema21 = calculateEMA(sliceC, Math.min(21, sliceC.length)).at(-1);
  if (Number.isFinite(ema14) && Number.isFinite(ema21)) {
    const slope = Number(ema14) - Number(ema21);
    const slopeThreshold = (safeSensitivity / 100) * (Number(ema21) * 0.01);
    if (slope >= -slopeThreshold) {
      score += 2;
      reasons.push('EMAs flat/turning up');
    } else if (Math.abs(slope) < (Number(ema21) * 0.002 || 0.0001)) {
      score += 1;
      reasons.push('EMAs flattening');
    }
  }

  const rsiSeries = calculateRSI(closes, 14);
  const rsi = rsiSeries.at(-1);
  if (Number.isFinite(rsi) && Number(rsi) >= 36 - (safeSensitivity / 20)) {
    score += 1;
    reasons.push(`RSI stabilizing (${Number(rsi).toFixed(1)})`);
  }

  const peak = Math.max(...sliceC);
  const latest = sliceC[sliceC.length - 1];
  const dropPct = peak ? ((peak - latest) / peak) * 100 : 0;
  const requiredDrop = 8 - Math.round(safeSensitivity / 20);
  if (dropPct >= Math.max(4, requiredDrop)) {
    score += 1;
    reasons.push(`follows drop ${dropPct.toFixed(1)}% (req ${Math.max(4, requiredDrop)}%)`);
  }

  const maxScore = 12;
  const confidence = Math.min(99, Math.round((score / maxScore) * 100));
  const isAccum = score >= Math.max(6, Math.round(6 * (0.8 + (50 - safeSensitivity) / 200)));
  return { isAccum, score, reasons, confidence, relSD, available: true };
}

function combineMultiTimeframeAccumulation(
  results: { tf: '15m' | '1h' | '4h'; result: ReturnType<typeof detectAccumulationGeneric> }[],
  sensitivity = 50
) {
  const weights = { '15m': 0.8, '1h': 1.0, '4h': 1.2 };
  const allAvailable = results.length === 3 && results.every(item => item.result.available);
  if (!allAvailable) {
    return {
      available: false, isAccum: false, confidence: 0, status: 'DATA INCOMPLETE',
      score15m: null, score1h: null, score4h: null,
      confidence15m: null, confidence1h: null, confidence4h: null,
      timeframes: Object.fromEntries(results.map(item => [item.tf, item.result]))
    };
  }

  const weightSum = results.reduce((sum, item) => sum + weights[item.tf], 0);
  const combinedConfidence = Math.round(
    results.reduce((sum, item) => sum + item.result.confidence * weights[item.tf], 0) / weightSum
  );
  const threshold = Math.max(45, (100 - Math.max(0, Math.min(100, Number(sensitivity) || 50))) * 0.6);
  const isAccum = combinedConfidence >= threshold;
  const byTf = Object.fromEntries(results.map(item => [item.tf, item.result])) as Record<string, ReturnType<typeof detectAccumulationGeneric>>;

  return {
    available: true, isAccum, confidence: combinedConfidence,
    status: isAccum ? 'ACCUMULATION' : 'NOT CONFIRMED',
    score15m: byTf['15m'].score, score1h: byTf['1h'].score, score4h: byTf['4h'].score,
    confidence15m: byTf['15m'].confidence, confidence1h: byTf['1h'].confidence, confidence4h: byTf['4h'].confidence,
    timeframes: byTf
  };
}


/**
 * Detects a confirmed 3-point bearish divergence on DAILY candles.
 *
 * Detection order is intentional:
 * 1) Find THREE confirmed descending RSI(14) swing-high points first.
 * 2) At those exact RSI points, require the corresponding candles to be
 *    GREEN, have ascending highs, and each selected candle to break the
 *    immediately preceding candle high.
 * 3) All three selected candle closes must be above EMA14.
 * 4) Only the previous 20 COMPLETED 1D candles are eligible.
 *
 * RSI itself must make three confirmed lower highs. It is NOT enough for
 * RSI to merely be numerically lower at three arbitrary price pivots.
 * The RSI swing-high candles are the anchors; price is evaluated only at
 * those exact timestamps.
 */
function detectThreePointBearishRSIDivergence(
  candles: Array<{ timestamp: number; open: number; high: number; close: number }>,
  rsi14: number[],
  ema14: number[],
  windowSize = 20,
  pivotLeft = 2,
  pivotRight = 2
) {
  const valid =
    Array.isArray(candles) &&
    Array.isArray(rsi14) &&
    Array.isArray(ema14) &&
    candles.length === rsi14.length &&
    candles.length === ema14.length;

  if (!valid || candles.length < 3) {
    return {
      divergence: false,
      status: 'NO DATA' as const,
      pivots: [] as any[],
      priceAscending: false,
      rsiDescending: false,
      ema14Confirmed: false,
      breakoutConfirmed: false,
      greenCandlesConfirmed: false,
      windowSize,
      message: 'Not enough completed 1D candles'
    };
  }

  // Hard boundary: ONLY the latest 20 completed daily candles.
  const windowStart = Math.max(0, candles.length - windowSize);
  const recentCandles = candles.slice(windowStart);
  const recentRsi14 = rsi14.slice(windowStart);
  const recentEma14 = ema14.slice(windowStart);

  if (recentCandles.length < pivotLeft + pivotRight + 3) {
    return {
      divergence: false,
      status: 'NO DATA' as const,
      pivots: [] as any[],
      priceAscending: false,
      rsiDescending: false,
      ema14Confirmed: false,
      breakoutConfirmed: false,
      greenCandlesConfirmed: false,
      windowSize,
      message: `Need at least ${pivotLeft + pivotRight + 3} completed candles inside the ${windowSize}-candle window`
    };
  }

  type Point = {
    index: number;
    absoluteIndex: number;
    timestamp: number;
    rsi: number;
    priceHigh: number;
    open: number;
    close: number;
    ema14: number;
    greenCandle: boolean;
    aboveEma14: boolean;
    breaksPreviousCandleHigh: boolean;
  };

  const rsiHighs: Point[] = [];

  // STEP 1: RSI(14) swing highs are the PRIMARY anchors.
  for (let i = pivotLeft; i < recentCandles.length - pivotRight; i++) {
    const rsi = recentRsi14[i];
    const candle = recentCandles[i];
    const ema = recentEma14[i];

    if (!Number.isFinite(rsi) || !Number.isFinite(candle.high) ||
        !Number.isFinite(candle.close) || !Number.isFinite(ema)) continue;

    let isRsiSwingHigh = true;
    for (let j = i - pivotLeft; j <= i + pivotRight; j++) {
      if (j === i) continue;
      const neighbourRsi = recentRsi14[j];
      if (!Number.isFinite(neighbourRsi) || neighbourRsi >= rsi) {
        isRsiSwingHigh = false;
        break;
      }
    }

    if (isRsiSwingHigh) {
      const previousCandle = recentCandles[i - 1];
      rsiHighs.push({
        index: i,
        absoluteIndex: windowStart + i,
        timestamp: candle.timestamp,
        rsi,
        priceHigh: candle.high,
        open: candle.open,
        close: candle.close,
        ema14: ema,
        aboveEma14: candle.close > ema,
        greenCandle: candle.close > candle.open,
        breaksPreviousCandleHigh:
          !!previousCandle && Number.isFinite(previousCandle.high) &&
          candle.high > previousCandle.high
      });
    }
  }

  if (rsiHighs.length < 3) {
    return {
      divergence: false,
      status: 'NO' as const,
      pivots: rsiHighs.slice(-3),
      priceAscending: false,
      rsiDescending: false,
      ema14Confirmed: false,
      breakoutConfirmed: false,
      greenCandlesConfirmed: false,
      windowSize,
      message: `Fewer than 3 confirmed descending RSI(14) swing-high candidates inside the previous ${windowSize} completed candles`
    };
  }

  // STEP 2: Find three RSI lower highs first, then validate price structure.
  let matched: Point[] | null = null;

  for (let i = 0; i < rsiHighs.length - 2; i++) {
    for (let j = i + 1; j < rsiHighs.length - 1; j++) {
      for (let k = j + 1; k < rsiHighs.length; k++) {
        const p1 = rsiHighs[i];
        const p2 = rsiHighs[j];
        const p3 = rsiHighs[k];

        // RSI must make three descending confirmed swing highs.
        const rsiDescending = p1.rsi > p2.rsi && p2.rsi > p3.rsi;

        if (!rsiDescending) continue;

        // The corresponding candle highs must make three ascending highs.
        const priceAscending =
          p1.priceHigh < p2.priceHigh &&
          p2.priceHigh < p3.priceHigh;

        // Every selected candle must actually break the immediately
        // preceding candle's high, not merely be higher than the prior pivot.
        const breakoutConfirmed =
          p1.breaksPreviousCandleHigh &&
          p2.breaksPreviousCandleHigh &&
          p3.breaksPreviousCandleHigh;

        const ema14Confirmed =
          p1.aboveEma14 && p2.aboveEma14 && p3.aboveEma14;

        // The three RSI anchor candles must be GREEN candles.
        const greenCandlesConfirmed =
          p1.greenCandle && p2.greenCandle && p3.greenCandle;

        if (priceAscending && breakoutConfirmed && ema14Confirmed && greenCandlesConfirmed) {
          matched = [p1, p2, p3];
        }
      }
    }
  }

  if (matched) {
    return {
      divergence: true,
      status: 'CONFIRMED' as const,
      pivots: matched,
      priceAscending: true,
      rsiDescending: true,
      ema14Confirmed: true,
      breakoutConfirmed: true,
      greenCandlesConfirmed: true,
      windowSize,
      message:
        `CONFIRMED: 3 descending RSI(14) swing highs first; corresponding candle highs ascend and each breaks its previous candle high; all 3 closes above EMA14; previous ${windowSize} completed 1D candles only`
    };
  }

  // Diagnostics only — never create a signal.
  let hasRsiTriple = false;
  let hasPriceTriple = false;
  let hasBreakoutTriple = false;
  let hasEmaTriple = false;
  let hasGreenTriple = false;

  for (let i = 0; i < rsiHighs.length - 2; i++) {
    for (let j = i + 1; j < rsiHighs.length - 1; j++) {
      for (let k = j + 1; k < rsiHighs.length; k++) {
        const p1 = rsiHighs[i], p2 = rsiHighs[j], p3 = rsiHighs[k];
        const rsiDescending = p1.rsi > p2.rsi && p2.rsi > p3.rsi;
        if (!rsiDescending) continue;
        hasRsiTriple = true;

        const priceAscending = p1.priceHigh < p2.priceHigh && p2.priceHigh < p3.priceHigh;
        const breakout = p1.breaksPreviousCandleHigh && p2.breaksPreviousCandleHigh && p3.breaksPreviousCandleHigh;
        const ema = p1.aboveEma14 && p2.aboveEma14 && p3.aboveEma14;
        const green = p1.greenCandle && p2.greenCandle && p3.greenCandle;

        if (priceAscending) hasPriceTriple = true;
        if (priceAscending && breakout) hasBreakoutTriple = true;
        if (priceAscending && breakout && ema) hasEmaTriple = true;
        if (priceAscending && breakout && ema && green) hasGreenTriple = true;
      }
    }
  }

  let message = `No complete 3-point bearish divergence inside the previous ${windowSize} completed 1D candles`;
  if (hasGreenTriple) {
    message = 'RSI lower-high sequence, ascending breakout highs, EMA14 and green anchor candles matched, but another complete condition was not simultaneously satisfied';
  } else if (hasEmaTriple) {
    message = 'RSI lower-high sequence and price structure matched, but at least one selected candle was not green or another complete condition was not satisfied';
  } else if (hasBreakoutTriple) {
    message = '3 descending RSI(14) swing highs found with ascending price highs and candle breakouts, but at least one selected candle closed at/below EMA14';
  } else if (hasPriceTriple) {
    message = '3 descending RSI(14) swing highs found, but the corresponding candle highs did not all break upward in ascending order';
  } else if (hasRsiTriple) {
    message = '3 descending RSI(14) swing highs found, but the corresponding candle highs do not form the required ascending breakout sequence';
  }

  return {
    divergence: false,
    status: 'NO' as const,
    pivots: rsiHighs.slice(-3),
    priceAscending: hasPriceTriple,
    rsiDescending: hasRsiTriple,
    ema14Confirmed: hasEmaTriple,
    breakoutConfirmed: hasBreakoutTriple,
    windowSize,
    message
  };
}

type TrendResult = {
  trend: 'bullish' | 'bearish';
  type: 'support' | 'resistance';
  crossoverPrice: number;
  breakout: boolean | null;
  levelSource: 'crossover' | 'fallback';
  isNear?: boolean; // optional proximity flag
};

// Helper to check if current price is near a key level
function isNearLevel(currentPrice: number, levelPrice: number, tolerancePercent = 0.5): boolean {
  const tolerance = (tolerancePercent / 100) * levelPrice;
  return Math.abs(currentPrice - levelPrice) <= tolerance;
}

function getMainTrend(
  ema70: number[],
  ema200: number[],
  closes: number[],
  opens: number[],
  highs: number[],
  lows: number[],
  tolerancePercent = 0.5, // for near crossover level
  dojiToleranceRatio = 0.1 // for body vs range
): TrendResult & { isDojiAfterBreakout?: boolean } {
  const len = ema70.length;
  const lastClose = closes[len - 1];
  const lastOpen = opens[len - 1];
  const lastHigh = highs[len - 1];
  const lastLow = lows[len - 1];

  const isDoji = Math.abs(lastClose - lastOpen) <= (lastHigh - lastLow) * dojiToleranceRatio;

  for (let i = len - 2; i >= 1; i--) {
    const prevEMA70 = ema70[i];
    const prevEMA200 = ema200[i];
    const currEMA70 = ema70[i + 1];
    const currEMA200 = ema200[i + 1];

    // Bullish crossover
    if (prevEMA70 <= prevEMA200 && currEMA70 > currEMA200) {
      const crossoverPrice = closes[i + 1];
      return {
        trend: 'bullish',
        type: 'support',
        crossoverPrice,
        levelSource: 'crossover',
        breakout: lastClose > ema200[len - 1],
        isNear: isNearLevel(lastClose, crossoverPrice, tolerancePercent),
        isDojiAfterBreakout: lastClose > ema200[len - 1] && isDoji
      };
    }

    // Bearish crossover
    if (prevEMA70 >= prevEMA200 && currEMA70 < currEMA200) {
      const crossoverPrice = closes[i + 1];
      return {
        trend: 'bearish',
        type: 'resistance',
        crossoverPrice,
        levelSource: 'crossover',
        breakout: lastClose < ema200[len - 1],
        isNear: isNearLevel(lastClose, crossoverPrice, tolerancePercent),
        isDojiAfterBreakout: lastClose < ema200[len - 1] && isDoji
      };
    }
  }

  // Fallback trend (no crossover)
  const lastEMA70 = ema70[len - 1];
  const lastEMA200 = ema200[len - 1];
  const fallbackTrend = lastEMA70 >= lastEMA200 ? 'bullish' : 'bearish';
  const fallbackType = fallbackTrend === 'bullish' ? 'support' : 'resistance';

  return {
    trend: fallbackTrend,
    type: fallbackType,
    crossoverPrice: lastClose,
    levelSource: 'fallback',
    breakout: null,
    isNear: true,
    isDojiAfterBreakout: false
  };
}

function getRecentRSIDiff(rsi: number[], lookback = 14) {
  if (rsi.length < lookback) return null;

  const windowStartIndex = rsi.length - lookback;
  const recentRSI = rsi.slice(-lookback);
  let recentHigh = -Infinity;
  let recentLow = Infinity;
  let highIndex = -1;
  let lowIndex = -1;

  for (let i = 0; i < recentRSI.length; i++) {
    const value = recentRSI[i];
    if (!Number.isFinite(value)) continue;

    if (value > recentHigh) {
      recentHigh = value;
      highIndex = windowStartIndex + i;
    }
    if (value < recentLow) {
      recentLow = value;
      lowIndex = windowStartIndex + i;
    }
  }

  if (highIndex === -1 || lowIndex === -1) return null;

  const pumpStrength = recentHigh - recentLow;
  const dumpStrength = Math.abs(recentLow - recentHigh);

  const startRSI = recentRSI[0];
  const endRSI = recentRSI[recentRSI.length - 1];
  const direction =
    !Number.isFinite(startRSI) || !Number.isFinite(endRSI)
      ? 'neutral'
      : endRSI > startRSI ? 'pump' : endRSI < startRSI ? 'dump' : 'neutral';
  const strength = Number.isFinite(startRSI) && Number.isFinite(endRSI)
    ? Math.abs(endRSI - startRSI)
    : 0;

  return {
    recentHigh,
    recentLow,
    highIndex,
    lowIndex,
    startRSI,
    endRSI,
    windowStartIndex,
    pumpStrength,
    dumpStrength,
    direction,
    strength
  };
}

type MSIVote = 'bullish' | 'bearish' | 'neutral' | null;
type MSIResult = {
  bullishVotes: number;
  bearishVotes: number;
  neutralVotes: number;
  availableCategories: number;
  directionalVotes: number;
  bullishPercent: number | null; // Share of ALL available categories, including neutral.
  bearishPercent: number | null; // Share of ALL available categories, including neutral.
  directionalAgreement: number | null; // Bullish share of directional votes only.
  dataCoverage: number; // Available categories / 11.
  eligibleCoins: number; // Coins meeting minimum coverage and directional-evidence requirements.
  score: number | null;
  classification: 'STRONG BULLISH' | 'BULLISH' | 'NEUTRAL' | 'BEARISH' | 'STRONG BEARISH' | 'INSUFFICIENT DATA';
};

const MSI_CATEGORY_COUNT = 11;
const MSI_MIN_CATEGORIES = 6;
const MSI_MIN_DIRECTIONAL_VOTES = 3;

/**
 * Classification is deliberately conservative:
 * - Neutral votes remain in the denominator.
 * - At least half of the categories must be available (minimum 6/12).
 * - At least 3 directional votes are required.
 * - Strong labels require at least 8 available categories, >=60% of ALL
 *   available categories in one direction, and >=75% directional agreement.
 * - Regular labels require >=45% of ALL available categories in one direction
 *   and >=60% directional agreement.
 */
function classifyMSI(
  bullishVotes: number,
  bearishVotes: number,
  availableCategories: number
): Pick<MSIResult, 'bullishPercent' | 'bearishPercent' | 'directionalAgreement' | 'dataCoverage' | 'score' | 'classification'> {
  const directionalVotes = bullishVotes + bearishVotes;
  const bullishPercent = availableCategories > 0 ? bullishVotes / availableCategories * 100 : null;
  const bearishPercent = availableCategories > 0 ? bearishVotes / availableCategories * 100 : null;
  const directionalAgreement = directionalVotes > 0 ? bullishVotes / directionalVotes * 100 : null;
  const dataCoverage = availableCategories / MSI_CATEGORY_COUNT;

  let classification: MSIResult['classification'] = 'INSUFFICIENT DATA';
  if (availableCategories >= MSI_MIN_CATEGORIES && directionalVotes >= MSI_MIN_DIRECTIONAL_VOTES) {
    const strongCoverage = availableCategories >= 8;
    if (strongCoverage && bullishPercent! >= 60 && directionalAgreement! >= 75) {
      classification = 'STRONG BULLISH';
    } else if (strongCoverage && bearishPercent! >= 60 && directionalAgreement! <= 25) {
      classification = 'STRONG BEARISH';
    } else if (bullishPercent! >= 45 && directionalAgreement! >= 60) {
      classification = 'BULLISH';
    } else if (bearishPercent! >= 45 && directionalAgreement! <= 40) {
      classification = 'BEARISH';
    } else {
      classification = 'NEUTRAL';
    }
  }

  return {
    bullishPercent,
    bearishPercent,
    directionalAgreement,
    dataCoverage,
    score: bullishPercent,
    classification
  };
}

/**
 * Coin-level Market Sentiment Index: one vote per independent technical category.
 * No new indicators, API calls, or candle requests are introduced here.
 * Missing categories are excluded; neutral categories remain in the denominator.
 */
function calculateCoinMSI(signal: any, fundingRate?: number): MSIResult {
  const votes: MSIVote[] = [];
  const addBooleanVote = (bullish: any, bearish: any) => {
    if (bullish === true && bearish === true) votes.push('neutral');
    else if (bullish === true) votes.push('bullish');
    else if (bearish === true) votes.push('bearish');
    else if (bullish === false && bearish === false) votes.push('neutral');
    else votes.push(null);
  };
  const trendVote = (trend: any): MSIVote => {
    const value = String(trend ?? '').toLowerCase();
    return value === 'bullish' ? 'bullish' : value === 'bearish' ? 'bearish' : null;
  };

  // 1. Primary trend.
  votes.push(trendVote(signal?.mainTrend?.trend));

  // 2. Multi-timeframe consensus: one vote across all available timeframes.
  const timeframeItems = ['15m', '2h', '4h', '1d', '1M']
    .map(tf => signal?.multiTimeframeAlignment?.[tf])
    .filter(item => item && item.mainTrend != null);
  if (timeframeItems.length) {
    const bull = timeframeItems.filter(item => String(item.mainTrend).toLowerCase() === 'bullish').length;
    const bear = timeframeItems.filter(item => String(item.mainTrend).toLowerCase() === 'bearish').length;
    votes.push(bull > bear ? 'bullish' : bear > bull ? 'bearish' : 'neutral');
  } else votes.push(null);

  // 3. Previous completed DAILY candle direction.
  const dailyClose = String(signal?.multiTimeframeAlignment?.['1d']?.previousClose ?? '').toLowerCase();
  votes.push(dailyClose === 'green' ? 'bullish' : dailyClose === 'red' ? 'bearish' : dailyClose === 'neutral' ? 'neutral' : null);

  // Rolling 24h price direction is intentionally excluded from coin-level MSI.
  // It is measured once at market level by the separate 24H breadth component.

  // 4. Breakout category.
  addBooleanVote(signal?.bullishBreakout, signal?.bearishBreakout);

  // 6. Divergence category.
  const bullishDiv = signal?.bullishDivergence?.divergence === true;
  const bearishDiv = signal?.bearishDivergence?.divergence === true;
  if (signal?.bullishDivergence?.available === false && signal?.bearishDivergence?.available === false) votes.push(null);
  else if (bullishDiv || bearishDiv) votes.push(bullishDiv && bearishDiv ? 'neutral' : bullishDiv ? 'bullish' : 'bearish');
  else if (signal?.bullishDivergence?.available === true || signal?.bearishDivergence?.available === true) votes.push('neutral');
  else votes.push(null);

  // 7. RSI regime.
  const rawRsi = signal?.latestRSI;
  const rsi = rawRsi == null || rawRsi === '' ? Number.NaN : Number(rawRsi);
  votes.push(Number.isFinite(rsi) ? (rsi > 50 ? 'bullish' : rsi < 50 ? 'bearish' : 'neutral') : null);

  // 8. RSI14 strengthening / weakening: one consolidated vote.
  const rsiChangeItems = ['15m', '2h', '4h', '1d', '1M']
    .map(tf => signal?.multiTimeframeAlignment?.[tf]?.rsi14Change?.status)
    .map((value: any) => String(value ?? '').toUpperCase())
    .filter((value: string) => value === 'STRENGTHENING' || value === 'WEAKENING');
  if (rsiChangeItems.length) {
    const strengthening = rsiChangeItems.filter((value: string) => value === 'STRENGTHENING').length;
    const weakening = rsiChangeItems.filter((value: string) => value === 'WEAKENING').length;
    votes.push(strengthening > weakening ? 'bullish' : weakening > strengthening ? 'bearish' : 'neutral');
  } else votes.push(null);

  // 9. EMA / trend alignment.
  const alignmentItems = ['15m', '2h', '4h', '1d', '1M']
    .map(tf => signal?.multiTimeframeAlignment?.[tf]?.aligned)
    .filter((value: any) => typeof value === 'boolean');
  if (alignmentItems.length) {
    const alignedCount = alignmentItems.filter((value: boolean) => value).length;
    const opposedCount = alignmentItems.length - alignedCount;
    votes.push(alignedCount > opposedCount ? 'bullish' : opposedCount > alignedCount ? 'bearish' : 'neutral');
  } else votes.push(null);

  // 10. Previous and lagged 08:00 PH close position.
  const referenceStatuses = [signal?.phPreviousCloseLiveStatus, signal?.phLaggedCloseLiveStatus]
    .map((value: any) => String(value ?? '').toUpperCase())
    .filter((value: string) => value === 'ABOVE' || value === 'BELOW' || value === 'AT REFERENCE');
  if (referenceStatuses.length) {
    const above = referenceStatuses.filter((value: string) => value === 'ABOVE').length;
    const below = referenceStatuses.filter((value: string) => value === 'BELOW').length;
    votes.push(above > below ? 'bullish' : below > above ? 'bearish' : 'neutral');
  } else votes.push(null);

  // 11. Funding positioning: extreme readings are contrarian risk context.
  if (typeof fundingRate === 'number' && Number.isFinite(fundingRate)) {
    const EXTREME_FUNDING_RATE = 0.0005; // 0.05%
    votes.push(fundingRate >= EXTREME_FUNDING_RATE ? 'bearish'
      : fundingRate <= -EXTREME_FUNDING_RATE ? 'bullish' : 'neutral');
  } else votes.push(null);

  // 12. Reversal evidence: vote for the reversal direction.
  const bearishReversalSignal = signal?.bullishReversal?.signal === true || signal?.bullishReversal === true;
  const bullishReversalSignal = signal?.bearishReversal?.signal === true || signal?.bearishReversal === true;
  if (bullishReversalSignal || bearishReversalSignal) {
    votes.push(bullishReversalSignal && bearishReversalSignal ? 'neutral' : bullishReversalSignal ? 'bullish' : 'bearish');
  } else if (signal?.mainTrend?.trend != null) {
    votes.push('neutral');
  } else {
    votes.push(null);
  }

  const available = votes.filter((vote): vote is Exclude<MSIVote, null> => vote !== null);
  const bullishVotes = available.filter(vote => vote === 'bullish').length;
  const bearishVotes = available.filter(vote => vote === 'bearish').length;
  const neutralVotes = available.filter(vote => vote === 'neutral').length;
  const directionalVotes = bullishVotes + bearishVotes;
  const classification = classifyMSI(bullishVotes, bearishVotes, available.length);

  return {
    bullishVotes,
    bearishVotes,
    neutralVotes,
    availableCategories: available.length,
    directionalVotes,
    eligibleCoins: available.length >= MSI_MIN_CATEGORIES && directionalVotes >= MSI_MIN_DIRECTIONAL_VOTES ? 1 : 0,
    ...classification
  };
}

/**
 * Overall sentiment gives each eligible coin equal influence, rather than
 * allowing coins with more available fields to dominate the aggregate.
 */
function aggregateMSIResults(results: MSIResult[]): MSIResult {
  const totals = results.reduce((acc, result) => {
    acc.bullishVotes += result.bullishVotes;
    acc.bearishVotes += result.bearishVotes;
    acc.neutralVotes += result.neutralVotes;
    acc.availableCategories += result.availableCategories;
    acc.directionalVotes += result.directionalVotes;
    return acc;
  }, { bullishVotes: 0, bearishVotes: 0, neutralVotes: 0, availableCategories: 0, directionalVotes: 0 });

  const eligible = results.filter(result =>
    result.availableCategories >= MSI_MIN_CATEGORIES &&
    result.directionalVotes >= MSI_MIN_DIRECTIONAL_VOTES &&
    result.bullishPercent !== null &&
    result.bearishPercent !== null
  );

  // Per-coin normalized averages prevent a coin with more loaded fields from
  // receiving more weight in the overall market sentiment.
  const bullishPercent = eligible.length
    ? eligible.reduce((sum, result) => sum + (result.bullishPercent ?? 0), 0) / eligible.length
    : null;
  const bearishPercent = eligible.length
    ? eligible.reduce((sum, result) => sum + (result.bearishPercent ?? 0), 0) / eligible.length
    : null;
  const averageCoverage = eligible.length
    ? eligible.reduce((sum, result) => sum + result.availableCategories, 0) / eligible.length
    : 0;
  const directionalVotes = totals.directionalVotes;
  const directionalAgreement = bullishPercent !== null && bearishPercent !== null && bullishPercent + bearishPercent > 0
    ? bullishPercent / (bullishPercent + bearishPercent) * 100
    : null;

  let classification: MSIResult['classification'] = 'INSUFFICIENT DATA';
  if (eligible.length > 0 && directionalAgreement !== null) {
    const strongCoverage = averageCoverage >= 8;
    if (strongCoverage && bullishPercent! >= 60 && directionalAgreement >= 75) classification = 'STRONG BULLISH';
    else if (strongCoverage && bearishPercent! >= 60 && directionalAgreement <= 25) classification = 'STRONG BEARISH';
    else if (bullishPercent! >= 45 && directionalAgreement >= 60) classification = 'BULLISH';
    else if (bearishPercent! >= 45 && directionalAgreement <= 40) classification = 'BEARISH';
    else classification = 'NEUTRAL';
  }

  return {
    ...totals,
    directionalVotes,
    bullishPercent,
    bearishPercent,
    directionalAgreement,
    dataCoverage: averageCoverage / MSI_CATEGORY_COUNT,
    eligibleCoins: eligible.length,
    score: bullishPercent,
    classification
  };
}

const getSignal = (s: any): string => {  
  const pumpDump = s.rsi14 ? getRecentRSIDiff(s.rsi14, 14) : null;  
  if (!pumpDump) return 'NO DATA';

  const direction = pumpDump.direction; // 'pump', 'dump', or 'neutral'  
  const strength = pumpDump.strength;  
  const pump = pumpDump.pumpStrength;  
  const dump = pumpDump.dumpStrength;  
  
  const inRange = (val: number | undefined, min: number, max: number) =>  
    val !== undefined && val >= min && val <= max;  
  
  const isAbove30 = (val: number | undefined) =>  
    val !== undefined && val >= 30;  
  
  const pumpAbove30 = isAbove30(pump);
  const dumpAbove30 = isAbove30(dump);

  const pumpInRange_27_29 = inRange(pump, 27, 29);
  const dumpInRange_27_29 = inRange(dump, 27, 29);
  const pumpInRange_21_26 = inRange(pump, 21, 26);
  const dumpInRange_21_26 = inRange(dump, 21, 26);
  const pumpInRange_11_20 = inRange(pump, 11, 20);
  const dumpInRange_11_20 = inRange(dump, 11, 20);

  const pumpInRange_1_10 = inRange(pump, 1, 10);
  const dumpInRange_1_10 = inRange(dump, 1, 10);

  const pumpOrDumpInRange_17_19 = inRange(pump, 17, 19) || inRange(dump, 17, 19);

  const {  
    mainTrend, breakout, testedPrevHigh, testedPrevLow,  
    failedBullishBreak, failedBearishBreak, bullishReversal,  
    bearishReversal, bullishBreakout, bearishBreakout,  
    bullishSpike, bearishCollapse, isDoubleTop, isDescendingTop,  
    isDoubleTopFailure, isDoubleBottom, isAscendingBottom,  
    isDoubleBottomFailure, ema14Bounce, ema70Bounce, ema200Bounce,  
    bullishDivergence, bearishDivergence, highestVolumeColorPrev,  
    touchedEMA200Today, priceChangePercent, prevClosedGreen,
    prevClosedRed,
  } = s;  
  
  // ✅ MAX ZONE - Separate pump/dump  
  if (direction === 'pump' && pumpAbove30) return 'MAX ZONE PUMP';  
  if (direction === 'dump' && dumpAbove30) return 'MAX ZONE DUMP';  
  
  // ✅ UPPER-MIDDLE ZONE - Separate pump/dump
  if (pumpInRange_27_29 && direction === 'pump') return 'UPPER-MIDDLE ZONE PUMP';
  if (dumpInRange_27_29 && direction === 'dump') return 'UPPER-MIDDLE ZONE DUMP';

  // ✅ BALANCE ZONE - Separate pump/dump
  if (pumpInRange_21_26 && direction === 'pump') return 'BALANCE ZONE PUMP';
  if (dumpInRange_21_26 && direction === 'dump') return 'BALANCE ZONE DUMP';

  // ✅ LOWER-MIDDLE ZONE - Separate pump/dump
  if (pumpInRange_11_20 && direction === 'pump') return 'LOWER-MIDDLE ZONE PUMP';
  if (dumpInRange_11_20 && direction === 'dump') return 'LOWER-MIDDLE ZONE DUMP';

  // ✅ LOWEST ZONE - Separate pump/dump
  if (pumpInRange_1_10 && direction === 'pump') return 'LOWEST ZONE PUMP';
  if (dumpInRange_1_10 && direction === 'dump') return 'LOWEST ZONE DUMP';
  
  return 'NO STRONG SIGNAL';  
};



// === RSI-BASED DIVERGENCE (over lookback window) === //
function detectBearishDivergence(prevHigh: number, currHigh: number, prevRSI: number, currRSI: number) {
  const priceIncreased = currHigh > prevHigh;
  const rsiDropped = currRSI < prevRSI;

  if (priceIncreased && rsiDropped) {
    return {
      divergence: true,
      type: 'bearish',
      prevHigh,
      currHigh,
      prevRSI,
      currRSI,
    };
  }

  return { divergence: false };
}

function detectBullishDivergence(prevLow: number, currLow: number, prevRSI: number, currRSI: number) {
  const priceDropped = currLow < prevLow;
  const rsiRose = currRSI > prevRSI;

  if (priceDropped && rsiRose) {
    return {
      divergence: true,
      type: 'bullish',
      prevLow,
      currLow,
      prevRSI,
      currRSI,
    };
  }

  return { divergence: false };
}

function detectBearishVolumeDivergence(prevHigh: number, currHigh: number, volumePrev: number, volumeCurr: number) {
  const priceIncreased = currHigh > prevHigh;
  const volumeDecreased = volumeCurr < volumePrev;

  if (priceIncreased && volumeDecreased) {
    return {
      divergence: true,
      type: 'bearish-volume',
      prevHigh,
      currHigh,
      volumePrev,
      volumeCurr,
    };
  }

  return { divergence: false };
}

function detectBullishVolumeDivergence(prevLow: number, currLow: number, volumePrev: number, volumeCurr: number) {
  const priceDecreased = currLow < prevLow;
  const volumeIncreased = volumeCurr > volumePrev;

  if (priceDecreased && volumeIncreased) {
    return {
      divergence: true,
      type: 'bullish-volume',
      prevLow,
      currLow,
      volumePrev,
      volumeCurr,
    };
  }

  return { divergence: false };
}

type PriceChangePercentProps = {
  percent: number;
  peakPercent?: number;
  dropThreshold?: number;
  lowPercent?: number; // 🟢 for recovery tracking
  recoveryThreshold?: number;
};

function get24hChangePercent(currentPrice: number, price24hAgo: number): number {
  if (currentPrice === 0) return 0;
  const change = ((currentPrice - price24hAgo) / currentPrice) * 100;
  return parseFloat(change.toFixed(2));
}

  function didDropFromPeak(
  peakPercent: number,
  currentPercent: number,
  dropThreshold: number = 5
): boolean {
  const drop = peakPercent - currentPercent;
  return drop >= dropThreshold;
}

function didRecoverFromLow(
  lowPercent: number,
  currentPercent: number,
  recoveryThreshold: number = 5
): boolean {
  const recovery = currentPercent - lowPercent;
  return currentPercent > lowPercent && recovery >= recoveryThreshold;
}

const PriceChangePercent = ({
  percent,
  peakPercent,
  dropThreshold = 5,
  lowPercent,
  recoveryThreshold = 5,
}: PriceChangePercentProps) => {
  const isSignificantDrop =
    typeof peakPercent === 'number' &&
    percent < peakPercent &&
    peakPercent - percent >= dropThreshold;

  const isSignificantRecovery =
    typeof lowPercent === 'number' &&
    percent > lowPercent &&
    percent - lowPercent >= recoveryThreshold;

  const color =
    percent > 0 ? 'text-green-500' :
    percent < 0 ? 'text-red-500' :
    'text-gray-400';

  const icon =
    percent > 0 ? '📈' :
    percent < 0 ? '📉' :
    '➖';

  return (
  <span className={`font-semibold ${color}`}>
    {icon} {typeof percent === 'number' && !isNaN(percent) ? percent.toFixed(2) : 'N/A'}%
    {isSignificantDrop && (
      <span className="ml-1 text-yellow-400 animate-pulse">🚨 Dropped</span>
    )}
    {isSignificantRecovery && (
      <span className="ml-1 text-green-300 animate-pulse">🟢 Recovery</span>
    )}
  </span>
);
};

function findRelevantLevel(
  ema14: number[],
  ema70: number[],
  closes: number[],
  highs: number[],
  lows: number[],
  trend: 'bullish' | 'bearish'
): { level: number | null; type: 'support' | 'resistance' | null; crossoverPrice: number | null } {
  for (let i = ema14.length - 2; i >= 1; i--) {
    const prev14 = ema14[i - 1];
    const prev70 = ema70[i - 1];
    const curr14 = ema14[i];
    const curr70 = ema70[i];

    if (trend === 'bullish' && prev14 < prev70 && curr14 > curr70) {
      return { level: closes[i], type: 'support', crossoverPrice: closes[i] };
    }

    if (trend === 'bearish' && prev14 > prev70 && curr14 < curr70) {
      return { level: closes[i], type: 'resistance', crossoverPrice: closes[i] };
    }
  }

  const level = trend === 'bullish' ? Math.max(...highs) : Math.min(...lows);
  const type = trend === 'bullish' ? 'resistance' : 'support';
  return { level, type, crossoverPrice: null };
       }


const blacklist = [
];


type Candle = { timestamp: number; open: number; high: number; low: number; close: number; volume: number; closeTime: number; rsi?: number; volumeColor?: 'green' | 'red' | 'neutral' };

type DailyBoxBaseResult = {
  available: boolean;
  status: string;
  direction: 'BULLISH' | 'BEARISH' | 'NONE';
  boxHigh: number | null;
  boxLow: number | null;
  rangePercent: number | null;
  candleCount: number;
  highCandleTime: number | null;
  highCandleCloseTime: number | null;
  lowCandleTime: number | null;
  lowCandleCloseTime: number | null;
  breakoutCloseCount: number;
  confirmed: boolean;
  expansion: boolean;
  retest: boolean;
  recentPrice: number | null;
  priceLocation: 'ABOVE BOX HIGH' | 'BELOW BOX LOW' | 'INSIDE BOX' | 'N/A';
};

function calculateDailyBoxBase(candles: Candle[], now = Date.now()): DailyBoxBaseResult {
  const unavailable: DailyBoxBaseResult = {
    available: false, status: 'INSUFFICIENT 1D DATA', direction: 'NONE',
    boxHigh: null, boxLow: null, rangePercent: null, candleCount: 0,
    highCandleTime: null, highCandleCloseTime: null,
    lowCandleTime: null, lowCandleCloseTime: null, breakoutCloseCount: 0,
    confirmed: false, expansion: false, retest: false,
    recentPrice: null, priceLocation: 'N/A'
  };
  // Binance 1D candles are UTC calendar days. Ignore the still-forming daily candle.
  const completed = candles.filter(c =>
    Number.isFinite(c.timestamp) && Number.isFinite(c.closeTime) &&
    c.closeTime <= now && [c.open, c.high, c.low, c.close, c.volume].every(Number.isFinite) &&
    c.high >= c.low && c.low > 0
  );
  if (completed.length < 12) return unavailable;

  const recent = completed.slice(-80);
  const maxWindow = Math.min(12, recent.length - 2);
  let best: { start: number; end: number; high: number; low: number; score: number } | null = null;

  // Search compact completed-candle ranges; require at least two distinct touches
  // near both boundaries to avoid treating a single spike as a valid box.
  for (let length = 4; length <= maxWindow; length++) {
    for (let end = 3; end < recent.length; end++) {
      const start = end - length + 1;
      if (start < 0 || end >= recent.length - 1 || recent.length - 1 - end > 12) continue;
      let high = -Infinity, low = Infinity;
      for (let i = start; i <= end; i++) {
        high = Math.max(high, recent[i].high);
        low = Math.min(low, recent[i].low);
      }
      if (!(high > low && low > 0)) continue;
      const rangePercent = ((high - low) / low) * 100;
      if (rangePercent > 20) continue;
      const tolerance = (high - low) * 0.12;
      let highTouches = 0, lowTouches = 0;
      for (let i = start; i <= end; i++) {
        if (Math.abs(recent[i].high - high) <= tolerance) highTouches++;
        if (Math.abs(recent[i].low - low) <= tolerance) lowTouches++;
      }
      if (highTouches < 2 || lowTouches < 2) continue;
      const score = (highTouches + lowTouches) * 10 - rangePercent * 0.35 +
        (end / recent.length) * 8 + Math.min(length, 8);
      if (!best || score > best.score || (score === best.score && end > best.end)) {
        best = { start, end, high, low, score };
      }
    }
  }
  if (!best) return { ...unavailable, available: true, status: 'NO VALID BOX BASE' };

  const boxCandles = recent.slice(best.start, best.end + 1);
  const highCandle = boxCandles.find(c => c.high === best!.high) ?? null;
  const lowCandle = boxCandles.find(c => c.low === best!.low) ?? null;
  const afterBox = recent.slice(best.end + 1);
  const breakoutIndex = afterBox.findIndex(c => c.close > best!.high || c.close < best!.low);
  const breakoutCandle = breakoutIndex >= 0 ? afterBox[breakoutIndex] : null;
  const direction: 'BULLISH' | 'BEARISH' | 'NONE' = !breakoutCandle ? 'NONE'
    : breakoutCandle.close > best.high ? 'BULLISH' : 'BEARISH';
  const breakoutCloseCount = breakoutCandle
    ? afterBox.slice(breakoutIndex + 1).filter(c =>
        direction === 'BULLISH' ? c.close > best!.high : c.close < best!.low
      ).length
    : 0;
  const confirmed = Boolean(breakoutCandle && breakoutCloseCount >= 2);
  const retest = Boolean(breakoutCandle && afterBox.slice(breakoutIndex + 1).some(c =>
    direction === 'BULLISH'
      ? c.low <= best!.high * 1.01 && c.close > best!.high
      : c.high >= best!.low * 0.99 && c.close < best!.low
  ));
  const range = best.high - best.low;
  const latestClose = recent[recent.length - 1]?.close ?? null;
  const expansion = Boolean(breakoutCandle && latestClose !== null &&
    (direction === 'BULLISH'
      ? latestClose >= best.high + range * 0.5
      : latestClose <= best.low - range * 0.5));
  const status = !breakoutCandle ? 'BOX FOUND — NO BREAKOUT'
    : expansion && confirmed ? ` ${direction} BREAKOUT + EXPANSION CONFIRMED`.trim()
    : confirmed ? `${direction} ${direction === 'BULLISH' ? 'BREAKOUT' : 'BREAKDOWN'} CONFIRMED`
    : `${direction} ${direction === 'BULLISH' ? 'BREAKOUT' : 'BREAKDOWN'} DEVELOPING`;
  const price = latestClose;
  const rangePercent = (range / best.low) * 100;
  return {
    available: true, status, direction, boxHigh: best.high, boxLow: best.low,
    rangePercent, candleCount: boxCandles.length,
    highCandleTime: highCandle?.timestamp ?? null,
    highCandleCloseTime: highCandle?.closeTime ?? null,
    lowCandleTime: lowCandle?.timestamp ?? null,
    lowCandleCloseTime: lowCandle?.closeTime ?? null,
    breakoutCloseCount, confirmed, expansion, retest, recentPrice: price,
    priceLocation: price === null ? 'N/A' : price > best.high ? 'ABOVE BOX HIGH'
      : price < best.low ? 'BELOW BOX LOW' : 'INSIDE BOX'
  };
}


type SRLevelCandidate = { price: number; source: string; weight: number; side: 'support' | 'resistance'; timestamp?: number; index?: number; reactionConfirmed?: boolean };


type DailyRsiStructureResult = {
  available: boolean;
  rsi: number | null;
  zone: 'ABOVE_50' | 'BELOW_50' | 'NEUTRAL' | 'N/A';
  rsiConsolidating: boolean;
  rsiHolding: boolean;
  bullishSupportHolding: boolean;
  bearishResistanceHolding: boolean;
  bullishAligned: boolean;
  bearishAligned: boolean;
  structureBroken: boolean;
  supportAboveResistance: boolean;
  status: string;
  support: number | null;
  resistance: number | null;
  supportCandleTime: number | null;
  supportCandleCloseTime: number | null;
  resistanceCandleTime: number | null;
  resistanceCandleCloseTime: number | null;
  candlesAboveOrBelowCount: number;
};

function calculateDailyRsiStructureHolding(candles: Candle[], now = Date.now()): DailyRsiStructureResult {
  const unavailable: DailyRsiStructureResult = {
    available: false, rsi: null, zone: 'N/A', rsiConsolidating: false,
    rsiHolding: false, bullishSupportHolding: false, bearishResistanceHolding: false,
    bullishAligned: false, bearishAligned: false, structureBroken: false,
    supportAboveResistance: false,
    status: '1D DATA UNAVAILABLE', support: null, resistance: null,
    supportCandleTime: null, supportCandleCloseTime: null,
    resistanceCandleTime: null, resistanceCandleCloseTime: null,
    candlesAboveOrBelowCount: 0
  };
  // Only completed daily candles are used. Sort and de-duplicate to avoid malformed API batches.
  const completedByTimestamp = new Map<number, Candle>();
  candles
    .filter(c => Number.isFinite(c.timestamp) && Number.isFinite(c.closeTime) &&
      c.closeTime <= now && [c.open, c.high, c.low, c.close].every(Number.isFinite) &&
      c.high >= c.low && c.low > 0 && c.close > 0)
    .sort((a, b) => a.timestamp - b.timestamp)
    .forEach(c => completedByTimestamp.set(c.timestamp, c));
  // Avoid spreading MapIterator: the project's TS target does not enable downlevelIteration.
  const completed: Candle[] = [];
  completedByTimestamp.forEach(c => completed.push(c));
  if (completed.length < 40) return unavailable;

  const closes = completed.map(c => c.close);
  const rsiValues = calculateRSI(closes, 14);
  const validRsi = rsiValues.filter(Number.isFinite);
  if (validRsi.length < 12) return unavailable;
  const recentRsi = validRsi.slice(-10);
  const rsi = recentRsi[recentRsi.length - 1];
  const aboveCount = recentRsi.filter(v => v > 50).length;
  const belowCount = recentRsi.filter(v => v < 50).length;
  const zone: DailyRsiStructureResult['zone'] = rsi > 50 ? 'ABOVE_50' : rsi < 50 ? 'BELOW_50' : 'NEUTRAL';
  const rsiRange = Math.max(...recentRsi) - Math.min(...recentRsi);
  const rsiNetChange = Math.abs(recentRsi[recentRsi.length - 1] - recentRsi[0]);
  const rsiConsolidating = rsiRange <= 16 && rsiNetChange <= 9;
  const rsiHoldingBull = aboveCount >= 8 && rsi > 50;
  const rsiHoldingBear = belowCount >= 8 && rsi < 50;
  const rsiHolding = rsiHoldingBull || rsiHoldingBear;

  // Confirmed swing pivots use two completed candles on each side; the final
  // two bars cannot become pivots until later candles confirm them.
  const lookbackStart = Math.max(0, completed.length - 45);
  const lows: Array<{ index: number; price: number }> = [];
  const highs: Array<{ index: number; price: number }> = [];
  for (let i = Math.max(2, lookbackStart); i < completed.length - 2; i++) {
    const c = completed[i];
    if (completed.slice(i - 2, i).every(x => c.low <= x.low) &&
        completed.slice(i + 1, i + 3).every(x => c.low <= x.low)) lows.push({ index: i, price: c.low });
    if (completed.slice(i - 2, i).every(x => c.high >= x.high) &&
        completed.slice(i + 1, i + 3).every(x => c.high >= x.high)) highs.push({ index: i, price: c.high });
  }
  const last = completed[completed.length - 1];
  const recentCloses = completed.slice(-5);
  const lastTwoLows = lows.slice(-2);
  const lastTwoHighs = highs.slice(-2);
  let support: number | null = lastTwoLows.length ? lastTwoLows[lastTwoLows.length - 1].price : null;
  let resistance: number | null = lastTwoHighs.length ? lastTwoHighs[lastTwoHighs.length - 1].price : null;
  let supportCandleTime: number | null = lastTwoLows.length
    ? completed[lastTwoLows[lastTwoLows.length - 1].index].timestamp : null;
  let supportCandleCloseTime: number | null = lastTwoLows.length
    ? completed[lastTwoLows[lastTwoLows.length - 1].index].closeTime : null;
  let resistanceCandleTime: number | null = lastTwoHighs.length
    ? completed[lastTwoHighs[lastTwoHighs.length - 1].index].timestamp : null;
  let resistanceCandleCloseTime: number | null = lastTwoHighs.length
    ? completed[lastTwoHighs[lastTwoHighs.length - 1].index].closeTime : null;

  let bullishSupportHolding = false;
  let bearishResistanceHolding = false;
  let bullishStructureBroken = false;
  let bearishStructureBroken = false;
  if (lastTwoLows.length === 2) {
    const [a, b] = lastTwoLows;
    const slope = (b.price - a.price) / Math.max(1, b.index - a.index);
    const projectedSupport = b.price + slope * (completed.length - 1 - b.index);
    bullishStructureBroken = last.close < projectedSupport * 0.995;
    bullishSupportHolding = b.price >= a.price * 0.995 &&
      !bullishStructureBroken && recentCloses.every(c => c.close >= (b.price * 0.985));
    support = projectedSupport;
    supportCandleTime = completed[b.index].timestamp;
    supportCandleCloseTime = completed[b.index].closeTime;
  }
  if (lastTwoHighs.length === 2) {
    const [a, b] = lastTwoHighs;
    const slope = (b.price - a.price) / Math.max(1, b.index - a.index);
    const projectedResistance = b.price + slope * (completed.length - 1 - b.index);
    bearishStructureBroken = last.close > projectedResistance * 1.005;
    bearishResistanceHolding = b.price <= a.price * 1.005 &&
      !bearishStructureBroken && recentCloses.every(c => c.close <= (b.price * 1.015));
    resistance = projectedResistance;
    resistanceCandleTime = completed[b.index].timestamp;
    resistanceCandleCloseTime = completed[b.index].closeTime;
  }
  const bullishAligned = rsiHoldingBull && rsiConsolidating && bullishSupportHolding;
  const bearishAligned = rsiHoldingBear && rsiConsolidating && bearishResistanceHolding;
  const structureBroken = (rsiHoldingBull && bullishStructureBroken) ||
    (rsiHoldingBear && bearishStructureBroken);
  // Inverted swing levels: the projected support value is numerically above resistance.
  // Require both levels to be valid; missing levels must never match this filter.
  const supportAboveResistance = Number.isFinite(support) && Number.isFinite(resistance) &&
    support !== null && resistance !== null && support > resistance;
  const status = bullishAligned ? 'BULLISH RSI + SUPPORT HOLDING'
    : bearishAligned ? 'BEARISH RSI + RESISTANCE HOLDING'
    : rsiHoldingBull && !bullishSupportHolding ? 'BULLISH RSI — SUPPORT NOT CONFIRMED'
    : rsiHoldingBear && !bearishResistanceHolding ? 'BEARISH RSI — RESISTANCE NOT CONFIRMED'
    : rsiHoldingBull ? 'RSI ABOVE 50 — NOT CONSOLIDATING'
    : rsiHoldingBear ? 'RSI BELOW 50 — NOT CONSOLIDATING'
    : 'RSI / STRUCTURE MIXED';
  return {
    available: true, rsi, zone, rsiConsolidating, rsiHolding,
    bullishSupportHolding, bearishResistanceHolding, bullishAligned, bearishAligned,
    structureBroken, supportAboveResistance, status, support, resistance,
    supportCandleTime, supportCandleCloseTime,
    resistanceCandleTime, resistanceCandleCloseTime,
    candlesAboveOrBelowCount: zone === 'ABOVE_50' ? aboveCount : zone === 'BELOW_50' ? belowCount : 0
  };
}

function buildCombined4HLevels(args: {
  candles: Candle[];
  ema14: number[]; ema50: number[]; ema70: number[]; ema100: number[]; ema200: number[];
  rsi14: number[]; mainTrend: any; currentPrice: number;
  previousSessionHigh: number | null; previousSessionLow: number | null;
  bullishDivergence: boolean; bearishDivergence: boolean;
}) {
  const { candles, ema14, ema50, ema70, ema100, ema200, rsi14, mainTrend,
    currentPrice, previousSessionHigh, previousSessionLow,
    bullishDivergence, bearishDivergence } = args;
  if (candles.length < 205 || !Number.isFinite(currentPrice) || currentPrice <= 0) {
    return { available: false, reason: 'Insufficient 4H history', trend: mainTrend?.trend ?? null, support: null, resistance: null, rsi14: null, volumeRatio: null, atr14: null };
  }

  // All structural calculations are anchored to the latest COMPLETED 4H candle.
  let last = -1;
  for (let i = candles.length - 1; i >= 0; i--) {
    if (Number.isFinite(candles[i].closeTime) && candles[i].closeTime <= Date.now()) { last = i; break; }
  }
  if (last < 204) return { available: false, reason: 'Insufficient completed 4H candles', trend: mainTrend?.trend ?? null, support: null, resistance: null, rsi14: null, volumeRatio: null, atr14: null };

  const candidates: SRLevelCandidate[] = [];
  const majorCandidates: SRLevelCandidate[] = [];
  // Keep the existing recent-zone inputs unchanged for Tables 4 and 5.
  const recentPivotStart = Math.max(2, last - 122);
  // Use the available 500-candle 4H window (about 83 days) only for major-zone classification.
  const pivotStart = Math.max(2, last - 497);
  const atrAtPivot = (index: number) => {
    const start = Math.max(1, index - 13);
    const ranges: number[] = [];
    for (let k = start; k <= index; k++) {
      const candle = candles[k], previousClose = candles[k - 1]?.close ?? candle.close;
      const range = Math.max(candle.high - candle.low, Math.abs(candle.high - previousClose), Math.abs(candle.low - previousClose));
      if (Number.isFinite(range)) ranges.push(range);
    }
    return ranges.length ? ranges.reduce((sum, value) => sum + value, 0) / ranges.length : index >= 0 ? candles[index].close * 0.002 : 0;
  };
  const hasMeaningfulFollowThrough = (index: number, price: number, pivotType: 'high' | 'low') => {
    // Require at least three completed candles after the pivot and a move of
    // at least 0.8 ATR away from it within the next 12 completed 4H candles.
    const end = Math.min(last, index + 12);
    if (end - index < 3) return false;
    const threshold = Math.max(atrAtPivot(index) * 0.8, price * 0.0015);
    if (pivotType === 'high') {
      let lowest = Infinity;
      for (let k = index + 1; k <= end; k++) lowest = Math.min(lowest, candles[k].low);
      return lowest <= price - threshold;
    }
    let highest = -Infinity;
    for (let k = index + 1; k <= end; k++) highest = Math.max(highest, candles[k].high);
    return highest >= price + threshold;
  };
  // Two candles on either side must be completed before a swing is accepted.
  for (let i = pivotStart; i <= last - 2; i++) {
    const window = candles.slice(i - 2, i + 3);
    const pivotHigh = window.every((c, j) => j === 2 || candles[i].high >= c.high) &&
      (candles[i].high > candles[i - 1].high || candles[i].high > candles[i + 1].high);
    const pivotLow = window.every((c, j) => j === 2 || candles[i].low <= c.low) &&
      (candles[i].low < candles[i - 1].low || candles[i].low < candles[i + 1].low);
    if (pivotHigh) {
      const candidate = { price: candles[i].high, source: '4H swing high', weight: 2.5 as const, side: candles[i].high <= currentPrice ? 'support' as const : 'resistance' as const, timestamp: candles[i].timestamp, index: i, reactionConfirmed: hasMeaningfulFollowThrough(i, candles[i].high, 'high') };
      majorCandidates.push(candidate);
      if (i >= recentPivotStart) candidates.push(candidate);
    }
    if (pivotLow) {
      const candidate = { price: candles[i].low, source: '4H swing low', weight: 2.5 as const, side: candles[i].low <= currentPrice ? 'support' as const : 'resistance' as const, timestamp: candles[i].timestamp, index: i, reactionConfirmed: hasMeaningfulFollowThrough(i, candles[i].low, 'low') };
      majorCandidates.push(candidate);
      if (i >= recentPivotStart) candidates.push(candidate);
    }
  }

  const emaSources: Array<[string, number, number]> = [
    ['EMA14', ema14[last], 0.65], ['EMA50', ema50[last], 0.8], ['EMA70', ema70[last], 0.9],
    ['EMA100', ema100[last], 1.0], ['EMA200', ema200[last], 1.2]
  ];
  for (const [source, price, weight] of emaSources) {
    if (Number.isFinite(price)) {
      const candidate = { price, source, weight, side: price <= currentPrice ? 'support' as const : 'resistance' as const };
      candidates.push(candidate);
      majorCandidates.push(candidate);
    }
  }
  if (previousSessionHigh !== null && Number.isFinite(previousSessionHigh)) {
    const candidate = { price: previousSessionHigh, source: 'Previous PH session high', weight: 2.2, side: previousSessionHigh <= currentPrice ? 'support' as const : 'resistance' as const };
    candidates.push(candidate); majorCandidates.push(candidate);
  }
  if (previousSessionLow !== null && Number.isFinite(previousSessionLow)) {
    const candidate = { price: previousSessionLow, source: 'Previous PH session low', weight: 2.2, side: previousSessionLow <= currentPrice ? 'support' as const : 'resistance' as const };
    candidates.push(candidate); majorCandidates.push(candidate);
  }

  const tolerance = currentPrice * 0.0025;
  const recentVolumes = candles.slice(Math.max(0, last - 20), last).map(c => c.volume).filter(Number.isFinite);
  const averageVolume = recentVolumes.length ? recentVolumes.reduce((a, b) => a + b, 0) / recentVolumes.length : NaN;
  const volumeRatio = Number.isFinite(averageVolume) && averageVolume > 0 ? candles[last].volume / averageVolume : null;
  const trueRanges = candles.slice(Math.max(1, last - 13), last + 1).map((c, offset) => {
    const index = Math.max(1, last - 13) + offset;
    const previousClose = candles[index - 1]?.close ?? c.close;
    return Math.max(c.high - c.low, Math.abs(c.high - previousClose), Math.abs(c.low - previousClose));
  }).filter(Number.isFinite);
  const atr14 = trueRanges.length ? trueRanges.reduce((sum, value) => sum + value, 0) / trueRanges.length : null;

  const emaValues = [ema14[last], ema50[last], ema70[last], ema100[last], ema200[last]];
  const emaValuesValid = emaValues.every(Number.isFinite);
  const bullishPairs = emaValuesValid ? emaValues.slice(0, -1).filter((v, i) => v > emaValues[i + 1]).length : 0;
  const bearishPairs = emaValuesValid ? emaValues.slice(0, -1).filter((v, i) => v < emaValues[i + 1]).length : 0;
  const emaRegime = !emaValuesValid ? 'UNAVAILABLE' : bullishPairs === 4 ? 'BULLISH' : bearishPairs === 4 ? 'BEARISH' : 'MIXED';
  const trendRegime = emaRegime === 'BULLISH' || emaRegime === 'BEARISH' ? emaRegime :
    (mainTrend?.trend === 'bullish' ? 'BULLISH' : mainTrend?.trend === 'bearish' ? 'BEARISH' : 'NEUTRAL');

  const makeZones = (side: 'support' | 'resistance', sourceCandidates: SRLevelCandidate[] = candidates) => {
    const items = sourceCandidates.filter(x => x.side === side).sort((a, b) => a.price - b.price);
    const clusters: SRLevelCandidate[][] = [];
    for (const item of items) {
      const group = clusters[clusters.length - 1];
      const groupWeight = group?.reduce((sum, x) => sum + x.weight, 0) || 1;
      const groupPrice = group ? group.reduce((sum, x) => sum + x.price * x.weight, 0) / groupWeight : NaN;
      if (group && Math.abs(item.price - groupPrice) <= tolerance) group.push(item);
      else clusters.push([item]);
    }
    return clusters.map(group => {
      const weight = group.reduce((sum, x) => sum + x.weight, 0);
      const price = group.reduce((sum, x) => sum + x.price * x.weight, 0) / weight;
      const sources = Array.from(new Set(group.map(x => x.source)));
      const structuralCount = sources.filter(x => x.includes('swing') || x.includes('Previous PH')).length;
      const trendBonus = (side === 'support' && trendRegime === 'BULLISH') || (side === 'resistance' && trendRegime === 'BEARISH') ? 8 : 0;
      const rsiValue = rsi14[last];
      const rsiBonus = Number.isFinite(rsiValue) && ((side === 'support' && rsiValue > 50) || (side === 'resistance' && rsiValue < 50)) ? 4 : 0;
      const divergenceBonus = (side === 'support' && bullishDivergence) || (side === 'resistance' && bearishDivergence) ? 7 : 0;
      const volumeBonus = volumeRatio !== null && volumeRatio >= 1.5 ? 4 : 0;
      const strength = Math.min(100, Math.round(weight * 9 + Math.max(0, sources.length - 1) * 7 + trendBonus + rsiBonus + divergenceBonus + volumeBonus));
      // Count only meaningful, time-separated swing reactions; repeated pivots
      // inside a 48-hour window do not each count as a fresh reaction.
      const qualifiedPivots = group.filter(x => x.source.includes('swing') && x.reactionConfirmed && Number.isFinite(x.index))
        .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      let independentReactionCount = 0;
      let lastCountedPivot = -Infinity;
      for (const pivot of qualifiedPivots) {
        if ((pivot.index ?? 0) - lastCountedPivot >= 12) {
          independentReactionCount++;
          lastCountedPivot = pivot.index ?? lastCountedPivot;
        }
      }
      const classification = independentReactionCount >= 3 && strength >= 55 ? 'MAJOR' : 'MINOR';
      const swingTimestamps = group.filter(x => x.timestamp !== undefined && Number.isFinite(x.timestamp)).map(x => x.timestamp as number);
      return {
        price, low: price - tolerance / 2, high: price + tolerance / 2,
        strength, confluences: sources, structuralCount, classification, independentReactionCount,
        touches: group.filter(x => x.source.includes('swing')).length,
        side, timestamp: swingTimestamps.length ? Math.max(...swingTimestamps) : null
      };
    }).filter(z => side === 'support' ? z.price < currentPrice : z.price > currentPrice);
  };

  const supports = makeZones('support').sort((a, b) => b.price - a.price);
  const resistances = makeZones('resistance').sort((a, b) => a.price - b.price);
  const majorSupportZones = makeZones('support', majorCandidates).filter(z => z.classification === 'MAJOR').sort((a, b) => b.price - a.price);
  const majorResistanceZones = makeZones('resistance', majorCandidates).filter(z => z.classification === 'MAJOR').sort((a, b) => a.price - b.price);
  return {
    available: true, trend: mainTrend?.trend ?? null, trendRegime, emaRegime,
    historyCandles: last + 1, historyDays: ((last + 1) * 4) / 24,
    emaBullishPairs: bullishPairs, emaBearishPairs: bearishPairs,
    support: supports[0] ?? null, resistance: resistances[0] ?? null,
    supportZones: supports, resistanceZones: resistances,
    majorSupportZones, majorResistanceZones,
    nearestMajorSupport: majorSupportZones[0] ?? null,
    nearestMajorResistance: majorResistanceZones[0] ?? null,
    rsi14: Number.isFinite(rsi14[last]) ? rsi14[last] : null,
    bullishDivergence, bearishDivergence, volumeRatio, atr14
  };
}

function detect15MZoneTrendline(args: { candles: Candle[]; rsi14: number[]; levels: any }) {
  const { candles, rsi14, levels } = args;
  const now = Date.now();
  const completed = candles.map((c, index) => ({ c, index }))
    .filter(x => Number.isFinite(x.c.closeTime) && x.c.closeTime <= now);
  const unavailable = {
    available: false, status: 'UNAVAILABLE', side: '—', direction: '—',
    points: 0, linePrice: null as number | null, slopePercentPerCandle: null as number | null,
    zonePrice: null as number | null, rsi14: null as number | null, volumeRatio: null as number | null,
    reason: '15M candles or 4H support/resistance zones unavailable'
  };
  if (!levels?.available || completed.length < 12) return unavailable;

  const recent = completed.slice(-48);
  const recentCandles = recent.map(x => x.c);
  const ranges = recentCandles.slice(1).map((c, i) => Math.max(
    c.high - c.low,
    Math.abs(c.high - recentCandles[i].close),
    Math.abs(c.low - recentCandles[i].close)
  )).filter(Number.isFinite);
  const atr = ranges.length ? ranges.reduce((a, b) => a + b, 0) / ranges.length : 0;
  const last = recent[recent.length - 1];
  const volumeWindow = recentCandles.slice(-21, -1).map(c => c.volume).filter(Number.isFinite);
  const avgVolume = volumeWindow.length ? volumeWindow.reduce((a, b) => a + b, 0) / volumeWindow.length : NaN;
  const volumeRatio = Number.isFinite(avgVolume) && avgVolume > 0 ? last.c.volume / avgVolume : null;
  const rsi = rsi14[last.index];
  const tolerance = Math.max(atr * 0.85, last.c.close * 0.0015);

  const pivotsHigh: Array<{ index: number; price: number; timestamp: number }> = [];
  const pivotsLow: Array<{ index: number; price: number; timestamp: number }> = [];
  for (let i = 2; i < recent.length - 2; i++) {
    const c = recent[i].c;
    const leftRight = [...recent.slice(i - 2, i), ...recent.slice(i + 1, i + 3)].map(x => x.c);
    if (leftRight.every(x => c.high >= x.high) && leftRight.some(x => c.high > x.high))
      pivotsHigh.push({ index: i, price: c.high, timestamp: c.timestamp });
    if (leftRight.every(x => c.low <= x.low) && leftRight.some(x => c.low < x.low))
      pivotsLow.push({ index: i, price: c.low, timestamp: c.timestamp });
  }

  const evaluate = (side: 'RESISTANCE' | 'SUPPORT', zone: any, pivots: typeof pivotsHigh, direction: 'DESCENDING' | 'ASCENDING') => {
    if (!zone || !Number.isFinite(zone.low) || !Number.isFinite(zone.high)) return null;
    const near = pivots.filter(p => p.price >= zone.low - tolerance && p.price <= zone.high + tolerance);
    if (near.length < 3) return null;
    const selected = near.slice(-3);
    const minMove = Math.max(atr * 0.08, zone.price * 0.00015);
    const ordered = direction === 'DESCENDING'
      ? selected[0].price > selected[1].price + minMove && selected[1].price > selected[2].price + minMove
      : selected[0].price < selected[1].price - minMove && selected[1].price < selected[2].price - minMove;
    if (!ordered) return null;
    const x0 = selected[0].index, x2 = selected[2].index;
    const slope = (selected[2].price - selected[0].price) / Math.max(1, x2 - x0);
    const linePrice = selected[2].price + slope * Math.max(0, recent.length - 1 - x2);
    const totalMovePercent = Math.abs((selected[2].price - selected[0].price) / selected[0].price) * 100;
    const distanceToZonePercent = Math.min(...selected.map(p => Math.max(0, zone.low - p.price, p.price - zone.high))) / zone.price * 100;
    return {
      available: true, status: side === 'RESISTANCE' ? 'RESISTANCE COMPRESSION' : 'SUPPORT COMPRESSION',
      side, direction, points: 3, pivots: selected.map(p => ({ price: p.price, timestamp: p.timestamp })),
      linePrice, slopePercentPerCandle: slope / zone.price * 100,
      totalMovePercent, distanceToZonePercent, zonePrice: zone.price,
      rsi14: Number.isFinite(rsi) ? rsi : null, volumeRatio,
      reason: side === 'RESISTANCE'
        ? 'Three confirmed 15M lower highs are forming near the 4H resistance zone'
        : 'Three confirmed 15M higher lows are forming near the 4H support zone'
    };
  };

  const candidates = [
    evaluate('RESISTANCE', levels.resistance, pivotsHigh, 'DESCENDING'),
    evaluate('SUPPORT', levels.support, pivotsLow, 'ASCENDING')
  ].filter(Boolean) as any[];
  if (!candidates.length) return {
    ...unavailable, available: true, status: 'NO STRUCTURE',
    rsi14: Number.isFinite(rsi) ? rsi : null, volumeRatio,
    reason: 'No three-point ascending support line or descending resistance line confirmed near the 4H zones'
  };
  candidates.sort((a, b) => b.points - a.points || a.distanceToZonePercent - b.distanceToZonePercent);
  return candidates[0];
}

function detect15MZoneReversalPattern(args: { candles: Candle[]; rsi14: number[]; levels: any; trendline: any }) {
  const { candles, rsi14, levels, trendline } = args;
  const now = Date.now();
  const completed = candles.map((c, index) => ({ c, index }))
    .filter(x => Number.isFinite(x.c.closeTime) && x.c.closeTime <= now);
  const unavailable = {
    available: false, status: 'UNAVAILABLE', direction: 'NONE', pattern: '—', zone: '—',
    score: null as number | null, rsi: null as number | null, volumeRatio: null as number | null,
    confirmations: [] as string[], timestamp: null as number | null,
    ageCandles: null as number | null, ageMinutes: null as number | null,
    reason: '15M completed candles or 4H zones unavailable'
  };
  if (!levels?.available || completed.length < 25) return unavailable;
  // Search the latest eight completed 15M candles (two hours), newest first.
  const scanStart = Math.max(2, completed.length - 8);
  const resistance = levels.resistance, support = levels.support;
  const zoneTouched = (zone: any, candle: Candle) =>
    Boolean(zone && candle.high >= zone.low && candle.low <= zone.high);

  for (let pos = completed.length - 1; pos >= scanStart; pos--) {
    const current = completed[pos], previous = completed[pos - 1], previous2 = completed[pos - 2];
    const c = current.c, p = previous.c, p2 = previous2.c;
    const body = Math.abs(c.close - c.open), prevBody = Math.abs(p.close - p.open);
    const safeBody = Math.max(body, c.close * 0.00005);
    const range = Math.max(c.high - c.low, c.close * 0.00001);
    const upperWick = c.high - Math.max(c.open, c.close);
    const lowerWick = Math.min(c.open, c.close) - c.low;
    const bullishC = c.close > c.open, bearishC = c.close < c.open;
    const bullishPrev = p.close > p.open, bearishPrev = p.close < p.open;
    const atResistance = zoneTouched(resistance, c), atSupport = zoneTouched(support, c);
    const bearishEngulfing = bearishC && bullishPrev && c.open >= p.close && c.close <= p.open && body >= prevBody * 0.9;
    const bullishEngulfing = bullishC && bearishPrev && c.open <= p.close && c.close >= p.open && body >= prevBody * 0.9;
    const shootingStar = upperWick >= safeBody * 2 && upperWick / range >= 0.55 && lowerWick / range <= 0.25 && body / range <= 0.35;
    const hammer = lowerWick >= safeBody * 2 && lowerWick / range >= 0.55 && upperWick / range <= 0.25 && body / range <= 0.35;
    const p2Body = Math.abs(p2.close - p2.open), p2Range = Math.max(p2.high - p2.low, p2.close * 0.00001);
    const middleSmall = prevBody / Math.max(p.high - p.low, p.close * 0.00001) <= 0.35;
    const firstBearish = p2.close < p2.open && p2Body / p2Range >= 0.45;
    const firstBullish = p2.close > p2.open && p2Body / p2Range >= 0.45;
    const eveningStar = firstBullish && middleSmall && bearishC && c.close < (p2.open + p2.close) / 2;
    const morningStar = firstBearish && middleSmall && bullishC && c.close > (p2.open + p2.close) / 2;

    let direction = 'NONE', pattern = '—', zoneName = '—', zone: any = null;
    if (atResistance && (bearishEngulfing || shootingStar || eveningStar)) {
      direction = 'SELL'; zoneName = 'RESISTANCE'; zone = resistance;
      pattern = bearishEngulfing ? 'BEARISH ENGULFING' : eveningStar ? 'EVENING STAR' : 'SHOOTING STAR';
    } else if (atSupport && (bullishEngulfing || hammer || morningStar)) {
      direction = 'BUY'; zoneName = 'SUPPORT'; zone = support;
      pattern = bullishEngulfing ? 'BULLISH ENGULFING' : morningStar ? 'MORNING STAR' : 'HAMMER';
    }
    if (direction === 'NONE') continue;
    // Later completed closes through the relevant 4H zone invalidate old patterns.
    const invalidated = completed.slice(pos + 1).some(({ c: later }) =>
      direction === 'SELL' ? later.close > zone.high : later.close < zone.low);
    if (invalidated) continue;

    const rsi = rsi14[current.index], priorRsi = rsi14[previous.index];
    const rsiConfirmed = Number.isFinite(rsi) && Number.isFinite(priorRsi) &&
      (direction === 'SELL' ? rsi < priorRsi : rsi > priorRsi);
    const volumeWindow = completed.slice(Math.max(0, pos - 20), pos).map(x => x.c.volume).filter(Number.isFinite);
    const avgVolume = volumeWindow.length ? volumeWindow.reduce((a, b) => a + b, 0) / volumeWindow.length : NaN;
    const volumeRatio = Number.isFinite(avgVolume) && avgVolume > 0 ? c.volume / avgVolume : null;
    const volumeConfirmed = Number.isFinite(volumeRatio) && volumeRatio >= 1.2;
    const divergenceConfirmed = direction === 'SELL' ? levels.bearishDivergence === true : levels.bullishDivergence === true;
    const trendlineConfirmed = direction === 'SELL'
      ? trendline?.side === 'RESISTANCE' && trendline?.direction === 'DESCENDING'
      : trendline?.side === 'SUPPORT' && trendline?.direction === 'ASCENDING';
    const trendAligned = direction === 'SELL' ? levels.trendRegime === 'BEARISH' : levels.trendRegime === 'BULLISH';
    const confirmations = ['4H ZONE', ...(rsiConfirmed ? ['RSI MOMENTUM'] : []),
      ...(volumeConfirmed ? ['VOLUME'] : []), ...(trendlineConfirmed ? ['15M TRENDLINE'] : []),
      ...(divergenceConfirmed ? ['4H DIVERGENCE'] : []), ...(trendAligned ? ['4H TREND'] : [])];
    const score = Math.min(100, 60 + (rsiConfirmed ? 12 : 0) + (volumeConfirmed ? 10 : 0) +
      (trendlineConfirmed ? 10 : 0) + (divergenceConfirmed ? 5 : 0) + (trendAligned ? 3 : 0));
    const extraConfirmations = [rsiConfirmed, volumeConfirmed, trendlineConfirmed, divergenceConfirmed, trendAligned].filter(Boolean).length;
    const status = extraConfirmations >= 2 && score >= 70 ? 'REVERSAL CONFIRMED' : 'PATTERN CONFIRMED';
    const ageCandles = completed.length - 1 - pos;
    const ageMinutes = Math.max(0, Math.round((now - Number(c.closeTime)) / 60000));
    return {
      available: true, status, direction, pattern, zone: zoneName, score,
      rsi: Number.isFinite(rsi) ? rsi : null, volumeRatio: Number.isFinite(volumeRatio) ? volumeRatio : null,
      confirmations, timestamp: c.timestamp, candleClose: c.close, candleCloseTime: c.closeTime,
      level: { ...zone, side: direction === 'SELL' ? 'resistance' : 'support' },
      candleHigh: c.high, candleLow: c.low, triggerExtreme: direction === 'BUY' ? c.high : c.low,
      wickRatio: direction === 'BUY' ? lowerWick / range : upperWick / range,
      ageCandles, ageMinutes, scanWindowCandles: 8,
      reason: `${pattern} formed ${ageCandles} completed 15M candle(s) ago (${ageMinutes} minutes) at 4H ${zoneName.toLowerCase()}`
    };
  }
  const latest = completed[completed.length - 1];
  return {
    ...unavailable, available: true, status: 'NO PATTERN',
    rsi: Number.isFinite(rsi14[latest.index]) ? rsi14[latest.index] : null,
    scanWindowCandles: 8,
    reason: 'No valid reversal pattern found in the latest eight completed 15M candles; patterns invalidated by a close through their 4H zone are excluded'
  };
}
function detectStrict15MRejection(args: {
  candles: Candle[]; rsi14: number[]; levels: any; currentPrice: number;
}) {
  const { candles, rsi14, levels, currentPrice } = args;
  const completed = candles.map((c, index) => ({ c, index })).filter(x => x.c.closeTime <= Date.now());
  if (!levels?.available || completed.length < 2) {
    return { available: false, status: 'N/A', direction: 'N/A', level: null, rsi14: null, wickRatio: null, timestamp: null, reason: '4H levels or completed 15M candles unavailable', strength: null, candleClose: null };
  }
  const latest = completed[completed.length - 1];
  const previous = completed[completed.length - 2];
  const c = latest.c;
  const currentRsi = rsi14[latest.index];
  const previousRsi = rsi14[previous.index];
  const body = Math.max(Math.abs(c.close - c.open), c.close * 0.00005);
  const range = Math.max(c.high - c.low, c.close * 0.00001);
  const upperWick = c.high - Math.max(c.open, c.close);
  const lowerWick = Math.min(c.open, c.close) - c.low;
  const upperRatio = upperWick / range;
  const lowerRatio = lowerWick / range;
  const volumeWindow = candles.slice(Math.max(0, latest.index - 20), latest.index).map(x => x.volume).filter(Number.isFinite);
  const averageVolume = volumeWindow.length ? volumeWindow.reduce((a, b) => a + b, 0) / volumeWindow.length : NaN;
  const volumeRatio = Number.isFinite(averageVolume) && averageVolume > 0 ? c.volume / averageVolume : null;
  const trueRanges = completed.slice(Math.max(0, completed.length - 14)).map(({ c: candle, index }) => {
    const previousClose = index > 0 ? candles[index - 1].close : candle.close;
    return Math.max(candle.high - candle.low, Math.abs(candle.high - previousClose), Math.abs(candle.low - previousClose));
  }).filter(Number.isFinite);
  const atr14 = trueRanges.length ? trueRanges.reduce((sum, value) => sum + value, 0) / trueRanges.length : null;

  const r = levels.resistance;
  const s = levels.support;
  const bearish = Boolean(r && c.high >= r.low && c.close < r.low && c.close < c.open && upperWick >= body * 1.5 && upperRatio >= 0.40 && Number.isFinite(currentRsi) && Number.isFinite(previousRsi) && currentRsi < 50 && currentRsi < previousRsi);
  const bullish = Boolean(s && c.low <= s.high && c.close > s.high && c.close > c.open && lowerWick >= body * 1.5 && lowerRatio >= 0.40 && Number.isFinite(currentRsi) && Number.isFinite(previousRsi) && currentRsi > 50 && currentRsi > previousRsi);
  const resistanceBreak = Boolean(r && c.close > r.high);
  const supportBreak = Boolean(s && c.close < s.low);

  const formingIndex = candles.length - 1;
  const forming = candles.length && candles[formingIndex].closeTime > Date.now() ? candles[formingIndex] : null;
  const formingTouchesResistance = Boolean(forming && r && forming.high >= r.low && forming.low <= r.high);
  const formingTouchesSupport = Boolean(forming && s && forming.low <= s.high && forming.high >= s.low);
  const formingRSI = forming ? rsi14[formingIndex] : NaN;
  const formingBody = forming ? Math.max(Math.abs(forming.close - forming.open), forming.close * 0.00005) : NaN;
  const formingRange = forming ? Math.max(forming.high - forming.low, forming.close * 0.00001) : NaN;
  const formingUpperWick = forming ? forming.high - Math.max(forming.open, forming.close) : NaN;
  const formingLowerWick = forming ? Math.min(forming.open, forming.close) - forming.low : NaN;
  const formingBearish = Boolean(forming && r && formingTouchesResistance && forming.close < r.low && forming.close < forming.open && formingUpperWick >= formingBody * 1.5 && formingUpperWick / formingRange >= 0.40 && Number.isFinite(formingRSI) && Number.isFinite(currentRsi) && formingRSI < 50 && formingRSI < currentRsi);
  const formingBullish = Boolean(forming && s && formingTouchesSupport && forming.close > s.high && forming.close > forming.open && formingLowerWick >= formingBody * 1.5 && formingLowerWick / formingRange >= 0.40 && Number.isFinite(formingRSI) && Number.isFinite(currentRsi) && formingRSI > 50 && formingRSI > currentRsi);
  let status = 'WAITING FOR TEST';
  let direction = 'NONE';
  let level: any = null;
  let wickRatio: number | null = null;
  let strength: number | null = null;
  let reason = 'No completed 15M candle has met all strict rejection conditions';

  if (bearish || bullish) {
    status = 'REJECTION CONFIRMED';
    direction = bearish ? 'SELL' : 'BUY';
    level = bearish ? r : s;
    wickRatio = bearish ? upperRatio : lowerRatio;
    strength = Math.min(100, Math.round((level?.strength ?? 0) * 0.55 + wickRatio * 25 + (volumeRatio && volumeRatio >= 1.5 ? 10 : 0)));
    reason = 'Completed 15M candle closed back beyond the 4H zone, rejection wick is at least 1.5× body and 40% of range, and RSI14 confirms direction';
  } else if (resistanceBreak || supportBreak) {
    status = 'BREAKOUT CONFIRMED';
    direction = resistanceBreak ? 'BUY' : 'SELL';
    level = resistanceBreak ? r : s;
    reason = resistanceBreak ? 'Completed 15M candle closed above the 4H resistance zone' : 'Completed 15M candle closed below the 4H support zone';
  } else if (formingBearish || formingBullish) {
    status = 'REJECTION FORMING';
    direction = formingBearish ? 'SELL' : 'BUY';
    level = formingBearish ? r : s;
    wickRatio = formingBearish ? formingUpperWick / formingRange : formingLowerWick / formingRange;
    reason = 'The live 15M candle currently meets the rejection shape and RSI conditions, but it is not confirmed until it closes';
  } else if (formingTouchesResistance || formingTouchesSupport) {
    status = 'TESTING';
    direction = formingTouchesResistance ? 'RESISTANCE' : 'SUPPORT';
    level = formingTouchesResistance ? r : s;
    reason = 'The live 15M candle is testing a 4H zone; confirmation must wait for candle close';
  } else if ((r && currentPrice >= r.low && currentPrice <= r.high) || (s && currentPrice >= s.low && currentPrice <= s.high)) {
    status = 'TESTING';
    direction = currentPrice >= (r?.low ?? Infinity) ? 'RESISTANCE' : 'SUPPORT';
    level = direction === 'RESISTANCE' ? r : s;
    reason = 'Current price is inside a 4H zone';
  }

  return {
    available: true, status, direction, level: level ? { price: level.price, low: level.low, high: level.high, strength: level.strength, confluences: level.confluences } : null,
    rsi14: Number.isFinite(currentRsi) ? currentRsi : null, previousRsi14: Number.isFinite(previousRsi) ? previousRsi : null,
    wickRatio, volumeRatio, atr14, timestamp: c.timestamp, candleClose: c.close, candleCloseTime: c.closeTime, triggerExtreme: bearish ? c.low : bullish ? c.high : null, reason, strength,
    fourHourTrend: levels.trend, fourHourSupport: levels.support, fourHourResistance: levels.resistance
  };
}


function detect15MFakeBreakout(args: { candles: Candle[]; rsi14?: number[]; levels: any; currentPrice?: number }) {
  const { candles, rsi14 = [], levels, currentPrice } = args;
  const now = Date.now();
  const completed: Array<{ c: Candle; index: number }> = [];
  for (let index = 0; index < candles.length; index++) {
    const c = candles[index];
    if (Number.isFinite(c.closeTime) && c.closeTime <= now) completed.push({ c, index });
  }
  const none = {
    available: Boolean(levels?.available && completed.length >= 3), status: levels?.available ? 'NO ACTIVE BREAKOUT' : 'UNAVAILABLE',
    direction: 'NONE', strategy: 'NONE', level: null as any, triggerExtreme: null as number | null,
    candleClose: null as number | null, candleCloseTime: null as number | null,
    breakoutPrice: null as number | null, breakoutExtreme: null as number | null, reclaimPrice: null as number | null,
    ageCandles: null as number | null, reason: 'No recent 15M breakout attempt at the active 4H zones'
  };
  if (!levels?.available || completed.length < 3) return none;

  // Include one candle before the eight-candle scan window so a recent breakout
  // can be paired with its subsequent reclaim/hold sequence.
  const start = Math.max(1, completed.length - 9);
  const zoneCandidates = [
    ...(Array.isArray(levels.supportZones) ? levels.supportZones.map((z: any) => ({ ...z, zoneSide: 'SUPPORT' })) : []),
    ...(Array.isArray(levels.resistanceZones) ? levels.resistanceZones.map((z: any) => ({ ...z, zoneSide: 'RESISTANCE' })) : []),
    levels.support ? { ...levels.support, zoneSide: 'SUPPORT' } : null,
    levels.resistance ? { ...levels.resistance, zoneSide: 'RESISTANCE' } : null
  ];
  const zones = zoneCandidates.filter((z: any, index: number, all: any[]) =>
    z && Number.isFinite(z.low) && Number.isFinite(z.high) &&
    all.findIndex(x => x && x.zoneSide === z.zoneSide &&
      Math.abs(Number(x.price) - Number(z.price)) < Math.max(1e-10, Math.abs(Number(z.price)) * 1e-8)) === index
  );
  const states = new Map<string, any>();
  let latestFake: any = null;
  let latestAttempt: any = null;
  const zoneKey = (z: any) => `${z.zoneSide}:${Number(z.price).toPrecision(12)}`;
  // Prefix sums make each prior-20-candle volume average O(1), rather than
  // allocating and reducing a new array for every failed breakout.
  const volumePrefix = new Array<number>(completed.length + 1).fill(0);
  const volumeCountPrefix = new Array<number>(completed.length + 1).fill(0);
  for (let i = 0; i < completed.length; i++) {
    const volume = Number(completed[i].c.volume);
    const validVolume = Number.isFinite(volume);
    volumePrefix[i + 1] = volumePrefix[i] + (validVolume ? volume : 0);
    volumeCountPrefix[i + 1] = volumeCountPrefix[i] + (validVolume ? 1 : 0);
  }
  const priorAverageVolume = (endExclusive: number) => {
    const startIndex = Math.max(0, endExclusive - 20);
    const count = volumeCountPrefix[endExclusive] - volumeCountPrefix[startIndex];
    return count > 0
      ? (volumePrefix[endExclusive] - volumePrefix[startIndex]) / count
      : NaN;
  };

  for (let i = start; i < completed.length; i++) {
    const prior = completed[i - 1].c, c = completed[i].c;
    for (const zone of zones) {
      const key = zoneKey(zone);
      let state = states.get(key);

      // Start tracking only when this completed candle actually crosses the boundary.
      if (!state && prior.close <= zone.high && c.close > zone.high) {
        state = { direction: 'BUY', breakoutIndex: i, breakoutPrice: c.close, breakoutExtreme: c.high };
        states.set(key, state);
        latestAttempt = { available: true, status: 'BREAKOUT ATTEMPT', direction: 'BUY', strategy: 'BREAKOUT CONTINUATION WATCH',
          breakoutPrice: c.close, level: zone, zoneSide: zone.zoneSide, candleCloseTime: c.closeTime,
          reason: 'A completed 15M candle has closed above a 4H zone; a follow-through close is needed to confirm acceptance' };
        continue;
      }
      if (!state && prior.close >= zone.low && c.close < zone.low) {
        state = { direction: 'SELL', breakoutIndex: i, breakoutPrice: c.close, breakoutExtreme: c.low };
        states.set(key, state);
        latestAttempt = { available: true, status: 'BREAKDOWN ATTEMPT', direction: 'SELL', strategy: 'BREAKDOWN CONTINUATION WATCH',
          breakoutPrice: c.close, level: zone, zoneSide: zone.zoneSide, candleCloseTime: c.closeTime,
          reason: 'A completed 15M candle has closed below a 4H zone; a follow-through close is needed to confirm acceptance' };
        continue;
      }
      if (!state) continue;

      if (state.direction === 'BUY') {
        if (c.close > zone.high) {
          state.breakoutExtreme = Math.max(state.breakoutExtreme, c.high);
          latestAttempt = { available: true, status: 'BREAKOUT HOLDING', direction: 'BUY', strategy: 'BREAKOUT CONTINUATION WATCH',
            breakoutPrice: state.breakoutPrice, level: zone, zoneSide: zone.zoneSide, candleCloseTime: c.closeTime,
            reason: 'Consecutive completed 15M closes are holding above the 4H zone' };
        } else {
          // Price has closed back into or through the broken zone: failed bullish breakout.
          const range = Math.max(c.high - c.low, c.close * 0.00001);
          const avgVolume = priorAverageVolume(i);
          latestFake = { available: true, status: 'BEARISH FAKE BREAKOUT', direction: 'SELL', strategy: 'FAKE BREAKOUT REVERSAL',
            level: zone, zoneSide: zone.zoneSide, triggerExtreme: c.low, candleClose: c.close, candleCloseTime: c.closeTime,
            breakoutPrice: state.breakoutPrice, breakoutExtreme: state.breakoutExtreme, reclaimPrice: c.close,
            ageCandles: completed.length - 1 - i, candleHigh: c.high, candleLow: c.low,
            wickRatio: (c.high - Math.max(c.open, c.close)) / range,
            rsi14: Number.isFinite(rsi14[completed[i].index]) ? rsi14[completed[i].index] : null,
            volumeRatio: Number.isFinite(avgVolume) && avgVolume > 0 ? c.volume / avgVolume : null,
            reason: 'A completed 15M candle broke above a 4H zone, then a later completed candle closed back inside or below it' };
          states.delete(key);
        }
      } else {
        if (c.close < zone.low) {
          state.breakoutExtreme = Math.min(state.breakoutExtreme, c.low);
          latestAttempt = { available: true, status: 'BREAKDOWN HOLDING', direction: 'SELL', strategy: 'BREAKDOWN CONTINUATION WATCH',
            breakoutPrice: state.breakoutPrice, level: zone, zoneSide: zone.zoneSide, candleCloseTime: c.closeTime,
            reason: 'Consecutive completed 15M closes are holding below the 4H zone' };
        } else {
          // Price has closed back into or through the broken zone: failed bearish breakdown.
          const range = Math.max(c.high - c.low, c.close * 0.00001);
          const avgVolume = priorAverageVolume(i);
          latestFake = { available: true, status: 'BULLISH FAKE BREAKDOWN', direction: 'BUY', strategy: 'FAKE BREAKOUT REVERSAL',
            level: zone, zoneSide: zone.zoneSide, triggerExtreme: c.high, candleClose: c.close, candleCloseTime: c.closeTime,
            breakoutPrice: state.breakoutPrice, breakoutExtreme: state.breakoutExtreme, reclaimPrice: c.close,
            ageCandles: completed.length - 1 - i, candleHigh: c.high, candleLow: c.low,
            wickRatio: (Math.min(c.open, c.close) - c.low) / range,
            rsi14: Number.isFinite(rsi14[completed[i].index]) ? rsi14[completed[i].index] : null,
            volumeRatio: Number.isFinite(avgVolume) && avgVolume > 0 ? c.volume / avgVolume : null,
            reason: 'A completed 15M candle broke below a 4H zone, then a later completed candle closed back inside or above it' };
          states.delete(key);
        }
      }
    }
  }

  if (latestFake && (!latestAttempt || Number(latestFake.candleCloseTime) >= Number(latestAttempt.candleCloseTime))) return latestFake;
  if (latestAttempt) {
    const live = Number(currentPrice), z = latestAttempt.level;
    const backInside = Number.isFinite(live) && live >= z.low && live <= z.high;
    return backInside ? { ...latestAttempt, status: latestAttempt.direction === 'BUY' ? 'POTENTIAL FAKE BREAKOUT' : 'POTENTIAL FAKE BREAKDOWN',
      reason: 'Live price has returned inside the 4H zone, but a completed 15M reclaim candle is still required' } : latestAttempt;
  }
  return none;
}

function buildZoneTradePlan(
  rejection: any, levels: any, currentPrice?: number,
  candles: Candle[] = [], reversal: any = null, trendline: any = null
) {
  const breakout = detect15MFakeBreakout({ candles, rsi14: reversal?.rsiSeries ?? [], levels, currentPrice });
  // Three entry paths: support/resistance rejection, historical reversal candle, and failed breakout reclaim.
  const fakeSetup = breakout?.strategy === 'FAKE BREAKOUT REVERSAL' && Number(breakout.ageCandles) <= 4 ? { ...breakout, sourceType: 'FAKE BREAKOUT REVERSAL' } : null;
  const strictSetup = rejection?.available && rejection.status === 'REJECTION CONFIRMED' &&
    Number.isFinite(rejection.candleCloseTime) && Date.now() - Number(rejection.candleCloseTime) <= 4 * 15 * 60 * 1000
    ? { ...rejection, sourceType: 'ZONE REJECTION REVERSAL' } : null;
  const candleSetup = reversal?.available && ['PATTERN CONFIRMED', 'REVERSAL CONFIRMED'].includes(reversal.status) && Number(reversal.ageCandles) <= 4
    ? { ...reversal, level: reversal.direction === 'BUY' ? levels?.support : levels?.resistance, sourceType: 'CANDLE PATTERN REVERSAL' } : null;
  const setup = [fakeSetup, strictSetup, candleSetup].filter(x => x && x.level && Number.isFinite(x.candleCloseTime))
    .sort((a, b) => Number(b.candleCloseTime) - Number(a.candleCloseTime))[0] ?? null;
  const base = {
    available: false, status: 'WAIT' as const, direction: ['BUY', 'SELL'].includes(setup?.direction) ? setup.direction : '—',
    entry: null as number | null, setupClose: null as number | null, triggerPrice: null as number | null,
    livePrice: Number.isFinite(currentPrice) ? Number(currentPrice) : null,
    stopLoss: null as number | null, targets: [] as any[], riskReward: [] as number[], qualityScore: null as number | null,
    trendRegime: levels?.trendRegime ?? 'UNAVAILABLE', emaRegime: levels?.emaRegime ?? 'UNAVAILABLE',
    marketPhase: 'UNCLASSIFIED', marketContext: '4H TREND UNAVAILABLE', setupType: 'WAITING', strategy: 'WAITING',
    breakoutStatus: breakout?.status ?? 'UNAVAILABLE',
    breakoutZone: breakout?.level ? {
      side: breakout.zoneSide ?? breakout.level.zoneSide ?? (breakout.direction === 'BUY' ? 'RESISTANCE' : breakout.direction === 'SELL' ? 'SUPPORT' : '—'),
      low: breakout.level.low, high: breakout.level.high, price: breakout.level.price
    } : null,
    volumeConfirmation: 'UNAVAILABLE',
    rsiConfirmation: 'UNAVAILABLE', structureQuality: 'UNAVAILABLE', zone: setup?.level ?? null,
    timestamp: setup?.timestamp ?? null, requiredRR: 1.5,
    reason: setup?.reason ?? 'Waiting for a valid 15M reversal, fake-breakout reclaim or zone rejection'
  };
  if (!setup || !['BUY', 'SELL'].includes(setup.direction) || !setup.level ||
      !Number.isFinite(setup.candleClose) || !Number.isFinite(setup.triggerExtreme) || !levels?.available) return base;

  const direction = setup.direction as 'BUY' | 'SELL';
  const zone = setup.level;
  const setupClose = Number(setup.candleClose);
  const atr = Number(levels.atr14);
  const atrBuffer = Number.isFinite(atr) && atr > 0 ? atr * 0.15 : 0;
  const stopAnchor = setup.sourceType === 'FAKE BREAKOUT REVERSAL' && Number.isFinite(setup.breakoutExtreme)
    ? Number(setup.breakoutExtreme) : direction === 'BUY' ? Number(zone.low) : Number(zone.high);
  const stopLoss = direction === 'BUY' ? stopAnchor - atrBuffer : stopAnchor + atrBuffer;
  const triggerBuffer = Math.abs(Number(setup.triggerExtreme)) * 0.0002;
  const triggerPrice = direction === 'BUY' ? Number(setup.triggerExtreme) + triggerBuffer : Number(setup.triggerExtreme) - triggerBuffer;
  const candleCloseTime = Number(setup.candleCloseTime);
  const ageMs = Number.isFinite(candleCloseTime) ? Date.now() - candleCloseTime : Infinity;
  const expired = ageMs > 4 * 15 * 60 * 1000;
  const live = Number(currentPrice);
  const triggered = Number.isFinite(live) && (direction === 'BUY' ? live >= triggerPrice : live <= triggerPrice);
  const invalidatedBeforeTrigger = Number.isFinite(live) && (direction === 'BUY' ? live <= stopLoss : live >= stopLoss);
  const pendingStatus = expired ? 'EXPIRED' as const : invalidatedBeforeTrigger && !triggered ? 'NO TRADE' as const : triggered ? 'ENTRY TRIGGERED' as const : 'SETUP CONFIRMED' as const;
  const entry = triggerPrice;
  const risk = Math.abs(entry - stopLoss);
  const rawTargets = direction === 'SELL'
    ? (Array.isArray(levels.supportZones) ? levels.supportZones : [levels.support])
    : (Array.isArray(levels.resistanceZones) ? levels.resistanceZones : [levels.resistance]);
  const targetZones = rawTargets.filter((z: any) => z && Number.isFinite(z.price) &&
      (direction === 'SELL' ? z.price < entry : z.price > entry))
    .sort((a: any, b: any) => direction === 'SELL' ? b.price - a.price : a.price - b.price);
  const targets = targetZones.slice(0, 3).map((z: any, index: number) => {
    const reward = Math.abs(entry - Number(z.price));
    return { label: `TP${index + 1}`, price: Number(z.price), low: Number(z.low), high: Number(z.high),
      strength: z.strength ?? null, confluences: z.confluences ?? [], structuralCount: z.structuralCount ?? 0,
      targetType: (z.structuralCount ?? 0) > 0 ? 'STRUCTURAL' : 'EMA REFERENCE',
      riskReward: risk > 0 ? reward / risk : null, distancePercent: entry > 0 ? reward / entry * 100 : null };
  });
  const firstTargetRR = targets[0]?.riskReward ?? null;
  const validRisk = Number.isFinite(risk) && risk > 0 && (direction === 'BUY' ? stopLoss < entry : stopLoss > entry);
  const trendRegime = levels.trendRegime ?? 'NEUTRAL';
  const trendAligned = (direction === 'BUY' && trendRegime === 'BULLISH') || (direction === 'SELL' && trendRegime === 'BEARISH');
  const countertrend = (direction === 'BUY' && trendRegime === 'BEARISH') || (direction === 'SELL' && trendRegime === 'BULLISH');
  const rsi = Number(setup.rsi14 ?? rejection?.rsi14 ?? reversal?.rsi ?? levels.rsi14);
  const rsiConfirmed = Number.isFinite(rsi) && (direction === 'BUY' ? rsi > 50 : rsi < 50);
  const divergenceConfirmed = direction === 'BUY' ? levels.bullishDivergence === true : levels.bearishDivergence === true;
  const volume = Number(setup.volumeRatio ?? rejection?.volumeRatio ?? reversal?.volumeRatio);
  const volumeConfirmation = !Number.isFinite(volume) ? 'UNAVAILABLE' : volume >= 1.5 ? 'STRONG' : volume >= 1 ? 'NORMAL' : 'WEAK';
  const rsiConfirmation = rsiConfirmed ? (divergenceConfirmed ? 'CONFIRMED + DIVERGENCE' : 'CONFIRMED') : 'WEAK';
  const structuralTargets = targets.filter((t: any) => t.targetType === 'STRUCTURAL').length;
  const structureQuality = structuralTargets >= 2 ? 'STRONG' : structuralTargets === 1 ? 'MODERATE' : 'WEAK';
  const trendlineConfirmed = direction === 'BUY'
    ? trendline?.side === 'SUPPORT' && trendline?.direction === 'ASCENDING'
    : trendline?.side === 'RESISTANCE' && trendline?.direction === 'DESCENDING';
  const trendPoints = trendAligned ? 20 : countertrend ? 0 : 10;
  const wickPoints = Math.min(20, Math.max(0, Number(setup.wickRatio ?? rejection?.wickRatio) || 0) * 20);
  const volumePoints = !Number.isFinite(volume) ? 4 : volume >= 2 ? 15 : volume >= 1.5 ? 12 : volume >= 1 ? 8 : 2;
  const momentumPoints = (rsiConfirmed ? 8 : 0) + (divergenceConfirmed ? 5 : 0);
  const structurePoints = structuralTargets >= 2 ? 20 : structuralTargets === 1 ? 12 : 4;
  const strategyPoints = setup.sourceType === 'FAKE BREAKOUT REVERSAL' ? 12 : setup.sourceType === 'ZONE REJECTION REVERSAL' ? 8 : 5;
  const trendlinePoints = trendlineConfirmed ? 5 : 0;
  const qualityScore = Math.round(Math.min(100, trendPoints + wickPoints + volumePoints + momentumPoints + structurePoints + strategyPoints + trendlinePoints));
  const scorePass = qualityScore >= (countertrend ? 70 : 60);
  const breakoutConflict = ((breakout?.status === 'BREAKOUT ATTEMPT' || breakout?.status === 'BREAKOUT HOLDING' || breakout?.status === 'POTENTIAL FAKE BREAKOUT') && breakout.direction === 'BUY' && direction === 'SELL') ||
    ((breakout?.status === 'BREAKDOWN ATTEMPT' || breakout?.status === 'BREAKDOWN HOLDING' || breakout?.status === 'POTENTIAL FAKE BREAKDOWN') && breakout.direction === 'SELL' && direction === 'BUY');
  const tradeEligible = validRisk && targets.length >= 1 && Number.isFinite(firstTargetRR) && firstTargetRR >= 1.5 && scorePass && !breakoutConflict;
  const status = expired ? 'EXPIRED' : invalidatedBeforeTrigger && !triggered ? 'NO TRADE' : !tradeEligible ? 'NO TRADE' : pendingStatus;
  const setupType = countertrend ? 'COUNTERTREND' : trendAligned ? 'TREND ALIGNED' : 'MIXED / NEUTRAL';
  // Classify the setup against the 4H regime; do not confuse a 15M countertrend signal
  // with a confirmed 4H trend reversal.
  const marketContext = trendRegime === 'BULLISH' || trendRegime === 'BEARISH'
    ? `${trendRegime} 4H TREND`
    : trendRegime === 'NEUTRAL' || levels.emaRegime === 'MIXED'
      ? 'SIDEWAYS / MIXED 4H'
      : '4H TREND UNAVAILABLE';
  const marketPhase = trendAligned
    ? 'PULLBACK → CONTINUATION SETUP'
    : countertrend
      ? 'COUNTERTREND / POSSIBLE REVERSAL'
      : trendRegime === 'NEUTRAL' || levels.emaRegime === 'MIXED'
        ? 'SIDEWAYS / NO CLEAR TREND'
        : 'UNCLASSIFIED';
  const strategy = setup.sourceType;
  return {
    available: true, status, direction, entry, setupClose, triggerPrice, livePrice: Number.isFinite(live) ? live : null,
    triggerBuffer, stopLoss, risk, atr14: Number.isFinite(atr) ? atr : null, atrBuffer,
    stopDistancePercent: entry > 0 ? risk / entry * 100 : null, targets,
    riskReward: targets.map((target: any) => target.riskReward), qualityScore,
    trendRegime, emaRegime: levels.emaRegime ?? 'UNAVAILABLE',
    marketPhase, marketContext, setupType, strategy,
    breakoutStatus: breakout?.status ?? 'NO ACTIVE BREAKOUT',
    breakoutZone: breakout?.level ? {
      side: breakout.zoneSide ?? breakout.level.zoneSide ?? (breakout.direction === 'BUY' ? 'RESISTANCE' : breakout.direction === 'SELL' ? 'SUPPORT' : '—'),
      low: breakout.level.low, high: breakout.level.high, price: breakout.level.price
    } : null,
    breakoutPrice: breakout?.breakoutPrice ?? null, breakoutExtreme: breakout?.breakoutExtreme ?? null,
    reclaimPrice: breakout?.reclaimPrice ?? null, trendAligned, countertrend, volumeConfirmation,
    volumeRatio: Number.isFinite(volume) ? volume : null, rsiConfirmation,
    rsi14: Number.isFinite(rsi) ? rsi : null, divergenceConfirmed, trendlineConfirmed,
    structureQuality, structuralTargetCount: structuralTargets, requiredRR: 1.5,
    expired, triggered, candleCloseTime, ageCandles: setup.ageCandles ?? null,
    zone: { ...zone, side: direction === 'SELL' ? 'resistance' : 'support' }, timestamp: setup.timestamp ?? candleCloseTime,
    reason: expired ? 'Pending setup expired after four 15M candles' :
      invalidatedBeforeTrigger && !triggered ? 'Stop invalidated before entry trigger' :
      !tradeEligible ? (breakoutConflict ? 'Opposing 15M breakout is still holding beyond the 4H zone' : !validRisk ? 'Invalid structural stop' :
        !targets.length ? 'No valid opposing 4H target' : !Number.isFinite(firstTargetRR) || firstTargetRR < 1.5 ? 'Nearest opposing 4H target is below minimum TP1 R:R of 1:1.5' :
        `Quality ${qualityScore}/100 below threshold`) :
      triggered ? `${strategy} trigger crossed; entry estimate uses trigger price` :
      `Waiting for live price to cross the ${strategy.toLowerCase()} trigger`
  };
}

function TablePagination({ page, setPage, totalRows, pageSize = 40 }: {
  page: number;
  setPage: (page: number) => void;
  totalRows: number;
  pageSize?: number;
}) {
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const first = totalRows === 0 ? 0 : safePage * pageSize + 1;
  const last = Math.min(totalRows, (safePage + 1) * pageSize);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-700 px-2 py-2 text-xs text-gray-400">
      <span>Showing {first}–{last} of {totalRows} · {pageSize} per page</span>
      <div className="flex items-center gap-2">
        <button type="button" disabled={safePage <= 0}
          onClick={() => setPage(Math.max(0, safePage - 1))}
          className="rounded border border-gray-600 px-2 py-1 disabled:opacity-40 disabled:cursor-not-allowed">Previous</button>
        <span>Page {safePage + 1} / {totalPages}</span>
        <button type="button" disabled={safePage >= totalPages - 1}
          onClick={() => setPage(Math.min(totalPages - 1, safePage + 1))}
          className="rounded border border-gray-600 px-2 py-1 disabled:opacity-40 disabled:cursor-not-allowed">Next</button>
      </div>
    </div>
  );
}

function getFoundationMarketCondition(signal: any): string {
  if (!signal || !signal.mainTrend || !Number.isFinite(Number(signal.currentPrice))) return 'DATA UNAVAILABLE';
  if (signal.bullishBreakout === true) return 'BULLISH BREAKOUT';
  if (signal.bearishBreakout === true) return 'BEARISH BREAKDOWN';
  const trend = signal.mainTrend?.trend;
  const price = Number(signal.currentPrice);
  const ema70 = Number(signal.ema70);
  const ema200 = Number(signal.ema200);
  if (trend === 'bullish') {
    return Number.isFinite(ema70) && price < ema70 ? 'BEARISH PULLBACK' : 'BULLISH TREND';
  }
  if (trend === 'bearish') {
    return Number.isFinite(ema70) && price > ema70 ? 'BULLISH RECOVERY' : 'BEARISH TREND';
  }
  if (Number.isFinite(ema70) && Number.isFinite(ema200) && Math.abs((ema70 - ema200) / ema200) < 0.002) return 'SIDEWAYS / EMA COMPRESSION';
  return 'MIXED / UNCONFIRMED';
}

function getFoundationBreakoutStatus(signal: any): string {
  if (!signal) return 'DATA UNAVAILABLE';
  if (signal.bullishBreakout === true) return 'BULLISH BREAKOUT';
  if (signal.bearishBreakout === true) return 'BEARISH BREAKDOWN';
  if (signal.bullishBreakout === false && signal.bearishBreakout === false) return 'NO BREAKOUT';
  return 'UNCONFIRMED';
}


function calculateExtremeUpsidePotential(args: {
  candles15m: Candle[]; candles1h: Candle[]; candles4h: Candle[];
  accumulation: any; quoteVolume24h: number | null;
}) {
  const { candles15m, candles1h, candles4h, accumulation, quoteVolume24h } = args;
  const now = Date.now();
  const validCompleted = (rows: Candle[]) => rows.filter(c =>
    Number.isFinite(c.closeTime) && c.closeTime <= now &&
    Number.isFinite(c.close) && c.close > 0 &&
    Number.isFinite(c.volume) && c.volume >= 0 &&
    Number.isFinite(c.high) && Number.isFinite(c.low) && c.high >= c.low
  );
  // Filter and validate each timeframe once. All EUP components below reuse
  // these arrays rather than repeatedly traversing the same candle history.
  const m15 = validCompleted(candles15m);
  const h1 = validCompleted(candles1h);
  const h4 = validCompleted(candles4h);
  const parts: Record<string, { score: number | null; max: number; detail: string }> = {};
  const clamp = (n: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, n));

  // Accumulation: reuse the existing multi-timeframe accumulation detector.
  const accConfidence = Number(accumulation?.confidence);
  parts.accumulation = {
    score: Number.isFinite(accConfidence) ? Math.round(clamp(accConfidence / 100) * 20) : null,
    max: 20,
    detail: Number.isFinite(accConfidence) ? `${Math.round(accConfidence)}% existing accumulation confidence` : 'Unavailable'
  };

  // Relative volume: latest completed candle vs the preceding 20 completed candles.
  const relVol = (rows: Candle[]) => {
    if (rows.length < 21) return null;
    const recent = rows[rows.length - 1];
    let baselineSum = 0;
    for (let i = rows.length - 21; i < rows.length - 1; i++) baselineSum += rows[i].volume;
    const baseline = baselineSum / 20;
    return baseline > 0 ? recent.volume / baseline : null;
  };
  const rv15 = relVol(m15), rv4 = relVol(h4);
  const bestRV = [rv15, rv4].filter((v): v is number => v !== null && Number.isFinite(v));
  const volumeScore = bestRV.length ? Math.round(clamp((Math.max(...bestRV) - 1) / 2) * 20) : null;
  parts.volume = { score: volumeScore, max: 20, detail: bestRV.length ? `15m ${rv15?.toFixed(2) ?? '—'}× · 4h ${rv4?.toFixed(2) ?? '—'}×` : 'Insufficient completed candles' };

  // Structure: EMA alignment and higher-low progression, using completed candles only.
  const structureFor = (rows: Candle[]) => {
    if (rows.length < 205) return null;
    const closes = rows.map(c => c.close);
    const ema50 = calculateEMA(closes, 50);
    const ema200 = calculateEMA(closes, 200);
    const e50 = ema50[ema50.length - 1];
    const e200 = ema200[ema200.length - 1];
    const price = closes[closes.length - 1];
    const recent = rows.slice(-8);
    const firstLow = Math.min(...recent.slice(0, 4).map(c => c.low));
    const lastLow = Math.min(...recent.slice(4).map(c => c.low));
    return (price > e50 ? 1 : 0) + (e50 > e200 ? 1 : 0) + (lastLow > firstLow ? 1 : 0);
  };
  const structures = [structureFor(h1), structureFor(h4)].filter((v): v is number => v !== null);
  parts.structure = {
    score: structures.length ? Math.round((structures.reduce((a,b)=>a+b,0) / (structures.length * 3)) * 20) : null,
    max: 20,
    detail: structures.length ? `${structures.reduce((a,b)=>a+b,0)} of ${structures.length * 3} structure checks` : 'Insufficient 1h/4h history'
  };

  // Compression: compare recent 10 candle ranges with the prior 30.
  const compressionFor = (rows: Candle[]) => {
    if (rows.length < 41) return null;
    let recentSum = 0, priorSum = 0;
    for (let i = rows.length - 10; i < rows.length; i++) {
      recentSum += (rows[i].high - rows[i].low) / Math.max(rows[i].close, Number.EPSILON);
    }
    for (let i = rows.length - 40; i < rows.length - 10; i++) {
      priorSum += (rows[i].high - rows[i].low) / Math.max(rows[i].close, Number.EPSILON);
    }
    // Preserve the original comparison: most recent 10 vs preceding 30.
    const recent = recentSum / 10;
    const prior = priorSum / 30;
    return prior > 0 ? recent / prior : null;
  };
  const compression = compressionFor(h4);
  parts.compression = {
    score: compression === null ? null : Math.round(clamp((1.25 - compression) / 0.75) * 15),
    max: 15,
    detail: compression === null ? 'Insufficient 4h history' : `Recent range / prior range: ${compression.toFixed(2)}`
  };

  // Futures positioning is deliberately not guessed: OI and taker flow are not yet fetched.
  parts.positioning = { score: null, max: 15, detail: 'Open Interest / taker flow not yet integrated' };

  const liquidityScore = quoteVolume24h !== null && Number.isFinite(quoteVolume24h)
    ? Math.round(clamp(quoteVolume24h / 5_000_000) * 10) : null;
  parts.liquidity = { score: liquidityScore, max: 10, detail: quoteVolume24h !== null ? `24h quote volume $${quoteVolume24h.toLocaleString('en-US',{maximumFractionDigits:0})}` : 'Unavailable' };

  const scored = Object.values(parts).filter(p => p.score !== null);
  const availableMax = scored.reduce((sum,p)=>sum+p.max,0);
  const earned = scored.reduce((sum,p)=>sum+(p.score ?? 0),0);
  const score = availableMax > 0 ? Math.round(earned / availableMax * 100) : 0;
  const coverage = Math.round(availableMax);
  const stage = coverage < 60 ? 'INSUFFICIENT DATA'
    : score >= 90 ? 'EXCEPTIONAL CONDITIONS'
    : score >= 75 ? 'STRONG EXPANSION SETUP'
    : score >= 60 ? 'ACCUMULATION CANDIDATE'
    : score >= 40 ? 'EARLY WATCH' : 'LOW EVIDENCE';
  const latest = m15.slice(-2);
  const prior = m15.slice(-22, -2);
  let breakoutStatus = 'UNCONFIRMED';
  let breakoutDetail = 'Need at least 2 completed 15m candles and 5 prior candles to assess breakout levels';
  if (latest.length >= 2 && prior.length >= 5) {
    const resistance = Math.max(...prior.map(c => c.high));
    const support = Math.min(...prior.map(c => c.low));
    const last = latest[latest.length - 1];
    // "Pre-breakout" is a watch zone, not a breakout: the latest completed
    // close is within 1% below the prior-20-candle resistance.
    const distanceToResistancePct = resistance > 0
      ? ((resistance - last.close) / resistance) * 100
      : Number.POSITIVE_INFINITY;
    if (last.close > resistance) {
      breakoutStatus = 'BREAKOUT CONFIRMED';
      breakoutDetail = 'Completed 15m candle closed above the previous 20-candle resistance';
    } else if (last.close < support) {
      breakoutStatus = 'BREAKDOWN';
      breakoutDetail = 'Completed 15m candle closed below the previous 20-candle support';
    } else if (last.high > resistance) {
      breakoutStatus = 'BREAKOUT DEVELOPING';
      breakoutDetail = 'Candle high crossed resistance, but its close did not hold above it';
    } else if (distanceToResistancePct >= 0 && distanceToResistancePct <= 1) {
      breakoutStatus = 'PRE-BREAKOUT';
      breakoutDetail = `Completed 15m close is ${distanceToResistancePct.toFixed(2)}% below resistance (1% watch zone)`;
    } else {
      breakoutStatus = 'NOT BROKEN OUT';
      breakoutDetail = `No breakout; price is ${distanceToResistancePct.toFixed(2)}% below resistance`;
    }
  }
  return { score, coverage, stage, breakoutStatus, breakoutDetail, parts };
}

type MarketCategory =
  | 'Bitcoin' | 'DeFi' | 'Meme' | 'Layer 1' | 'Layer 2'
  | 'AI' | 'Gaming / Metaverse' | 'RWA' | 'Infrastructure / Oracle'
  | 'Exchange / Launchpad' | 'Other / Unclassified';

const MARKET_CATEGORY_OPTIONS: MarketCategory[] = [
  'Bitcoin', 'DeFi', 'Meme', 'Layer 1', 'Layer 2', 'AI',
  'Gaming / Metaverse', 'RWA', 'Infrastructure / Oracle',
  'Exchange / Launchpad', 'Other / Unclassified'
];

// Explicit primary-category mapping: unknown symbols stay unclassified.
// This mapping is intentionally local and requires maintenance as listings change.
const MARKET_CATEGORY_BY_BASE: Record<string, MarketCategory> = {};
const assignMarketCategory = (category: MarketCategory, bases: string[]) => {
  for (const base of bases) MARKET_CATEGORY_BY_BASE[base] = category;
};
assignMarketCategory('Bitcoin', ['BTC']);
assignMarketCategory('DeFi', ['AAVE','UNI','LINK','MKR','SKY','COMP','CRV','SNX','SUSHI','1INCH','LDO','PENDLE','RUNE','DYDX','GMX','CAKE','JUP','RAY','ENA','EIGEN','JTO','ETHFI','LQTY','AERO','CVX','BAL','YFI','SFP','PERP','DODO','KNC','FXS','SPELL','LRC']);
assignMarketCategory('Meme', ['DOGE','SHIB','PEPE','FLOKI','BONK','WIF','BOME','1000SATS','ORDI','MEME','NEIRO','TURBO','POPCAT','PONKE','BRETT','MEW','GOAT','PNUT','ACT','1000CHEEMS','1000BONK','1000PEPE','MOG','WHY','MYRO','CATI','TOSHI']);
assignMarketCategory('Layer 1', ['ETH','SOL','BNB','ADA','AVAX','DOT','ATOM','NEAR','APT','SUI','SEI','TON','TRX','XRP','LTC','BCH','ETC','FIL','ICP','KAS','ALGO','VET','FTM','S','INJ','TIA','EGLD','XLM','HBAR','XTZ','EOS','NEO','IOTA','ZIL','FLOW','MINA','ROSE','CFX','KAVA','CORE','ZEC','DASH']);
assignMarketCategory('Layer 2', ['ARB','OP','MATIC','POL','STRK','METIS','MANTA','IMX','ZK','ZKSYNC','BLAST','MNT','SKL','CELR','BOBA','LPT']);
assignMarketCategory('AI', ['FET','AGIX','OCEAN','TAO','RENDER','RNDR','WLD','ARKM','AI','PHB','NMR','GRT','IO','ATH','AIXBT','VIRTUAL']);
assignMarketCategory('Gaming / Metaverse', ['AXS','SAND','MANA','GALA','ENJ','ILV','MAGIC','YGG','RONIN','PIXEL','PORTAL','SUPER','ALICE','APE','GMT','BEAMX','BIGTIME','NOT']);
assignMarketCategory('RWA', ['ONDO','OM','POLYX','CFG','TRU','CHEX','GFI','CPOOL','MPL','RSR','XAUT','PAXG']);
assignMarketCategory('Infrastructure / Oracle', ['API3','BAND','TRB','W','WORMHOLE','AR','STORJ','ANKR','ENS','POKT']);
assignMarketCategory('Exchange / Launchpad', ['OKB','LEO','KCS','GT','BGB','MX','HOOK','ID','LAUNCHCOIN','TST']);
const getMarketCategory = (symbol: string): MarketCategory => {
  const normalized = String(symbol ?? '').toUpperCase();
  const base = normalized.endsWith('USDT') ? normalized.slice(0, -4) : normalized;
  return MARKET_CATEGORY_BY_BASE[base] ?? 'Other / Unclassified';
};

const PHILIPPINE_DATE_TIME_FORMATTER = new Intl.DateTimeFormat('en-PH', {
  timeZone: 'Asia/Manila',
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export default function Home() {
const [signals, setSignals] = useState<any[]>([]);
  // Coin similarity is a local snapshot comparison: it reuses the existing
  // analyzed signal rows and never starts another Binance request cycle.
  const [similarityPanelExpanded, setSimilarityPanelExpanded] = useState(false);
  const [similarityReferenceSymbol, setSimilarityReferenceSymbol] = useState('');
  const [similarityMinimumScore, setSimilarityMinimumScore] = useState(80);
  // Dedicated all-symbol 24H ticker snapshot: market breadth must not depend
  // on which technical-analysis batches have finished or on stale signal rows.
  const [marketBreadthTickerSnapshot, setMarketBreadthTickerSnapshot] = useState<any[]>([]);
  const [marketBreadthSnapshotUpdatedAt, setMarketBreadthSnapshotUpdatedAt] = useState<number | null>(null);
  const [isRefreshingMarketBreadth, setIsRefreshingMarketBreadth] = useState(false);
  const [marketBreadthRefreshError, setMarketBreadthRefreshError] = useState<string | null>(null);
  const marketBreadthRefreshInFlightRef = useRef(false);
  const analyzedSymbolSet = useMemo(() => new Set(signals.map((s: any) => s.symbol)), [signals]);
  // Latest all-symbol Binance USDⓈ-M funding-rate snapshot.
  const [fundingRates, setFundingRates] = useState<Record<string, number>>({});
  // Complete Binance Futures symbol universe currently eligible for scanning.
  // This is intentionally separate from `signals`: a symbol can be active on
  // Binance before its technical analysis batch has completed.
  const [activeFuturesSymbols, setActiveFuturesSymbols] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  // Defer expensive table filtering during rapid typing; the input itself stays immediate.
  const deferredSearch = useDeferredValue(search);
  const searchTerm = deferredSearch.trim().toLowerCase();
  const [lastUpdatedMap, setLastUpdatedMap] = useState<{ [symbol: string]: number }>({});
  const [loading, setLoading] = useState(false);
  const [scannerStatus, setScannerStatus] = useState<'starting' | 'scanning' | 'waiting' | 'rate-limited' | 'error'> ('starting');
  const [scannerProgress, setScannerProgress] = useState({ completed: 0, total: 0 });
  const [scannerCurrentSymbols, setScannerCurrentSymbols] = useState<string[]>([]);
  const [lastScannerBatchAt, setLastScannerBatchAt] = useState<number | null>(null);
  const [isRefreshingScanner, setIsRefreshingScanner] = useState(false);
  const manualScannerRefreshRequestedRef = useRef(false);
  const manualScannerRefreshInProgressRef = useRef(false);
  const [nextScanAt, setNextScanAt] = useState<number | null>(null);
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const favoriteCounts = useMemo(() => {
    let favoriteTotal = 0;
    let otherTotal = 0;
    for (const signal of signals) {
      if (favorites.has(signal.symbol)) favoriteTotal++;
      else otherTotal++;
    }
    return { favorites: favoriteTotal, notFavorites: otherTotal };
  }, [signals, favorites]);
const [coinListView, setCoinListView] = useState<'not-favorites' | 'favorites' | 'all'>('not-favorites');
  const [sortField, setSortField] = useState<string>('symbol');
const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
const [tablePage, setTablePage] = useState(0);
const [possibleReversalPage, setPossibleReversalPage] = useState(0);
const [confirmedReversalPage, setConfirmedReversalPage] = useState(0);
const [srRejectionPage, setSrRejectionPage] = useState(0);
const [zoneTradePage, setZoneTradePage] = useState(0);
const [dailyReversalPage, setDailyReversalPage] = useState(0);
const TABLE_PAGE_SIZE = 40;
const [trendFilters, setTrendFilters] = useState<string[]>([]);
  const [signalFilter, setSignalFilter] = useState<string | null>(null);
	  const [timeframe, setTimeframe] = useState('15m');
  const timeframes = ['15m', '2h', '4h', '1d', '1M'];
	
  


useEffect(() => {
  const stored = localStorage.getItem("favorites");
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) {
        setFavorites(new Set(parsed)); // Convert array back to Set
      }
    } catch (err) {
      console.error("Failed to parse favorites:", err);
    }
  }
}, []);

useEffect(() => {
  localStorage.setItem("favorites", JSON.stringify(Array.from(favorites))); // Convert Set to array before storing
}, [favorites]);

const toggleFavorite = (symbol: string) => {
  setFavorites((prev) => {
    const newSet = new Set(prev);
    if (newSet.has(symbol)) {
      newSet.delete(symbol);
    } else {
      newSet.add(symbol);
    }
    return newSet;
  });
};

const openBinanceChart = (symbol: string) => {
  const normalizedSymbol = String(symbol ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9_]+$/.test(normalizedSymbol)) return;
  window.open(`https://www.binance.bh/en-BH/futures/${encodeURIComponent(normalizedSymbol)}`, '_blank', 'noopener,noreferrer');
};

const [rsi14Filter, setRsi14Filter] = useState<'all' | 'above50' | 'below50'>('all');
const [priceChange24hFilter, setPriceChange24hFilter] = useState<'all' | 'green' | 'red'>('all');
const [msiFilter, setMsiFilter] = useState<'all' | 'strong-bullish' | 'bullish' | 'neutral' | 'bearish' | 'strong-bearish'>('all');
const [marketCategoryFilter, setMarketCategoryFilter] = useState<'all' | MarketCategory>('all');
const [todayPhChangeFilter, setTodayPhChangeFilter] = useState<'all' | 'green' | 'red'>('all');
const [previous8amPhCloseFilter, setPrevious8amPhCloseFilter] = useState<'all' | 'above' | 'below' | 'equal' | 'na'>('all');
const [lagged8amPhCloseFilter, setLagged8amPhCloseFilter] = useState<'all' | 'above' | 'below' | 'equal' | 'na'>('all');
const [ph0745CandlePatternFilter, setPh0745CandlePatternFilter] = useState<'all' | 'DOJI' | 'SPINNING TOP' | 'BULLISH CANDLE' | 'BEARISH CANDLE' | 'NO DATA'>('all');
const [ema14InsideEMA70EMA200Filter, setEma14InsideEMA70EMA200Filter] = useState<'all' | 'inside' | 'outside' | 'na'>('all');
const [ema50InsideEMA100EMA200Filter, setEma50InsideEMA100EMA200Filter] = useState<'all' | 'inside' | 'outside' | 'na'>('all');
const [eupStageFilter, setEupStageFilter] = useState<'all' | 'watch' | 'accumulation' | 'strong' | 'exceptional' | 'not-broken' | 'pre-breakout' | 'developing' | 'confirmed' | 'breakdown'>('all');
const [accumulationFilter, setAccumulationFilter] = useState<'all' | 'confirmed' | 'strong' | 'early-15m' | 'multi-timeframe'>('all');
const [weakPumpDumpFilter, setWeakPumpDumpFilter] = useState<'all' | 'pump-no-strong' | 'dump-no-strong'>('all');
const [accumulationSortOrder, setAccumulationSortOrder] = useState<'asc' | 'desc'>('desc');
const [weakPumpDumpSortOrder, setWeakPumpDumpSortOrder] = useState<'asc' | 'desc'>('desc');
const [eupPriceChangeSort, setEupPriceChangeSort] = useState<'none' | 'asc' | 'desc'>('none');
const [foundationConditionFilter, setFoundationConditionFilter] = useState<'all' | 'bullish' | 'bearish' | 'recovery' | 'pullback' | 'no-breakout'>('all');
const [possibleReversalTableFilter, setPossibleReversalTableFilter] = useState<'all' | 'buy' | 'sell'>('all');
const [possibleReversalSortOrder, setPossibleReversalSortOrder] = useState<'asc' | 'desc'>('desc');
const [possibleReversalExpanded, setPossibleReversalExpanded] = useState(true);
const [tradeSetupFilter, setTradeSetupFilter] = useState<'all' | 'buy' | 'sell'>('all');
const [confirmedReversalTableFilter, setConfirmedReversalTableFilter] = useState<'all' | 'buy' | 'sell'>('all');
const [confirmedReversalSortOrder, setConfirmedReversalSortOrder] = useState<'asc' | 'desc'>('desc');
const [confirmedReversalExpanded, setConfirmedReversalExpanded] = useState(true);
const [srRejectionExpanded, setSrRejectionExpanded] = useState(false);
const [srRejectionFilter, setSrRejectionFilter] = useState<'all' | 'confirmed' | 'breakout' | 'testing' | 'waiting'>('all');
const [zoneTradeExpanded, setZoneTradeExpanded] = useState(false);
const [dailyReversalExpanded, setDailyReversalExpanded] = useState(false);
const [dailyReversalFilter, setDailyReversalFilter] = useState<'all' | 'bullish' | 'bearish'>('all');
// Heavy specialist analyses are opt-in. Refs let the long-running scanner loop
// read the latest UI choices without restarting its Binance request cycle.
const srRejectionEnabledRef = useRef(srRejectionExpanded);
const zoneTradeEnabledRef = useRef(zoneTradeExpanded);
const dailyReversalEnabledRef = useRef(dailyReversalExpanded);
srRejectionEnabledRef.current = srRejectionExpanded;
zoneTradeEnabledRef.current = zoneTradeExpanded;
dailyReversalEnabledRef.current = dailyReversalExpanded;

const [fundingRateFilter, setFundingRateFilter] = useState<'all' | 'positive' | 'negative' | 'neutral'>('all');
const [mtfAlignmentFilter, setMtfAlignmentFilter] = useState<'all' | '5' | '4' | '3' | '2' | '1' | '0' | 'na'>('all');
const [mtfTrendDirectionFilter, setMtfTrendDirectionFilter] = useState<'all' | 'bullish' | 'bearish' | 'mixed' | 'na'>('all');
const [dailyTrendDirectionFilter, setDailyTrendDirectionFilter] = useState<'all' | 'bullish' | 'bearish' | 'na'>('all');
const [dailyBoxBaseFilter, setDailyBoxBaseFilter] = useState<'all' | 'found' | 'bullish' | 'bearish' | 'confirmed' | 'expansion' | 'none' | 'na'>('all');
const [dailyBoxPriceLocationFilter, setDailyBoxPriceLocationFilter] = useState<'all' | 'above' | 'inside' | 'below'>('all');
const [dailyBoxExtremeCandleFilter, setDailyBoxExtremeCandleFilter] = useState<'all' | 'same-candle'>('all');
const [dailyRsiStructureFilter, setDailyRsiStructureFilter] = useState<'all' | 'bullish-aligned' | 'bearish-aligned' | 'rsi-above' | 'rsi-below' | 'rsi-consolidating' | 'support-holding' | 'resistance-holding' | 'structure-broken' | 'na'>('all');
const [dailyInvertedLevelsFilter, setDailyInvertedLevelsFilter] = useState<'all' | 'support-above-resistance' | 'normal' | 'na'>('all');
const [sessionRsiExtremeFilter, setSessionRsiExtremeFilter] = useState<'all' | 'current-low-30' | 'current-high-70' | 'previous-low-30' | 'previous-high-70' | 'na'>('all');
const [previousDivergence15mFilter, setPreviousDivergence15mFilter] = useState<'all' | 'bullish' | 'bearish' | 'none' | 'both' | 'na'>('all');
const [previousDivergence2hFilter, setPreviousDivergence2hFilter] = useState<'all' | 'bullish' | 'bearish' | 'none' | 'both' | 'na'>('all');
const [previousDivergence4hFilter, setPreviousDivergence4hFilter] = useState<'all' | 'bullish' | 'bearish' | 'none' | 'both' | 'na'>('all');
const [previousDivergence1dFilter, setPreviousDivergence1dFilter] = useState<'all' | 'bullish' | 'bearish' | 'none' | 'both' | 'na'>('all');
const [dailyBullishDivergenceFilter, setDailyBullishDivergenceFilter] = useState<'all' | 'yes' | 'no' | 'na'>('all');
const [dailyBearishDivergenceFilter, setDailyBearishDivergenceFilter] = useState<'all' | 'yes' | 'no' | 'na'>('all');
const [previousDivergence1MFilter, setPreviousDivergence1MFilter] = useState<'all' | 'bullish' | 'bearish' | 'none' | 'both' | 'na'>('all');
const [previousBreakout15mFilter, setPreviousBreakout15mFilter] = useState<'all' | 'bullish' | 'bearish' | 'both' | 'none' | 'na'>('all');
const [previousBreakout2hFilter, setPreviousBreakout2hFilter] = useState<'all' | 'bullish' | 'bearish' | 'both' | 'none' | 'na'>('all');
const [previousBreakout4hFilter, setPreviousBreakout4hFilter] = useState<'all' | 'bullish' | 'bearish' | 'both' | 'none' | 'na'>('all');
const [previousBreakout1dFilter, setPreviousBreakout1dFilter] = useState<'all' | 'bullish' | 'bearish' | 'both' | 'none' | 'na'>('all');
const [previousBreakout1MFilter, setPreviousBreakout1MFilter] = useState<'all' | 'bullish' | 'bearish' | 'both' | 'none' | 'na'>('all');
// This filter is intentionally exclusive to the live/current 1M monthly candle.
const [currentMonthlyBreakout1MFilter, setCurrentMonthlyBreakout1MFilter] = useState<'all' | 'bullish' | 'bearish' | 'both' | 'none' | 'na'>('all');
const [rsi14Change15mFilter, setRsi14Change15mFilter] = useState<'all' | 'weakening' | 'strengthening' | 'unchanged' | 'na'>('all');
const [rsi14Change2hFilter, setRsi14Change2hFilter] = useState<'all' | 'weakening' | 'strengthening' | 'unchanged' | 'na'>('all');
const [rsi14Change4hFilter, setRsi14Change4hFilter] = useState<'all' | 'weakening' | 'strengthening' | 'unchanged' | 'na'>('all');
const [rsi14Change1dFilter, setRsi14Change1dFilter] = useState<'all' | 'weakening' | 'strengthening' | 'unchanged' | 'na'>('all');
const [rsi14Change1MFilter, setRsi14Change1MFilter] = useState<'all' | 'weakening' | 'strengthening' | 'unchanged' | 'na'>('all');
const [touchedEMA200Filter, setTouchedEMA200Filter] = useState<'all' | 'yes' | 'no'>('all');
const [touchedEMA100Filter, setTouchedEMA100Filter] = useState<'all' | 'yes' | 'no'>('all');
const [touchedEMA200PreviousFilter, setTouchedEMA200PreviousFilter] = useState<'all' | 'yes' | 'no'>('all');
const [touchedEMA100PreviousFilter, setTouchedEMA100PreviousFilter] = useState<'all' | 'yes' | 'no'>('all');
const [ema70200CrossFilter, setEma70200CrossFilter] = useState<'all' | 'bullish' | 'bearish' | 'no'>('all');



const getPumpDump = (s: any) => s?.rsi14 ? getRecentRSIDiff(s.rsi14, 14) : null;
const getSignalValue = (s: any) => getSignal(s)?.trim() || 'NO DATA';

// The legacy signal label groups weak pump and weak dump into one message.
// This helper separates them using the same RSI direction and the same
// getSignal() result, without changing any existing signal thresholds.
const getWeakPumpDumpCategory = (s: any): 'PUMP - NO STRONG SIGNAL' | 'DUMP - NO STRONG SIGNAL' | null => {
  if (getSignalValue(s).toUpperCase() !== 'NO STRONG SIGNAL') return null;
  const pd = getPumpDump(s);
  if (!pd) return null;
  if (pd.direction === 'pump') return 'PUMP - NO STRONG SIGNAL';
  if (pd.direction === 'dump') return 'DUMP - NO STRONG SIGNAL';
  return null;
};

const getAccumulationTimeframeCount = (accumulation: any) =>
  ['15m', '1h', '4h'].filter(tf => accumulation?.timeframes?.[tf]?.isAccum === true).length;
const formatSignalExtremeTime = (timestamp: number | null | undefined) =>
  Number.isFinite(timestamp)
    ? new Date(timestamp as number).toLocaleString('en-PH', {
        timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false
      })
    : 'N/A';
const getPumpDumpStrength = (s: any) => {
  const pd = getPumpDump(s);
  if (!pd) return null;
  return pd.direction === 'dump' ? pd.dumpStrength : pd.pumpStrength;
};
const getBooleanValue = (value: any) => value ? 1 : 0;

const getSortValue = (s: any, field: string): any => {
  switch (field) {
    case 'symbol': return s.symbol ?? '';
    case 'currentPrice': return Number(s.currentPrice);
    case 'fundingRate': return Number.isFinite(fundingRates[s.symbol]) ? fundingRates[s.symbol] : null;
    case 'priceChangePercent': return Number(s.priceChangePercent);
    case 'pumpDump': return getPumpDumpStrength(s);
    case 'latestRSI': return typeof s.latestRSI === 'number' ? s.latestRSI : null;
    case 'sessionRsiCurrentMin': return Number.isFinite(s.currentSessionRsi14Extremes?.min) ? Number(s.currentSessionRsi14Extremes.min) : null;
    case 'sessionRsiCurrentMax': return Number.isFinite(s.currentSessionRsi14Extremes?.max) ? Number(s.currentSessionRsi14Extremes.max) : null;
    case 'sessionRsiPreviousMin': return Number.isFinite(s.previousSessionRsi14Extremes?.min) ? Number(s.previousSessionRsi14Extremes.min) : null;
    case 'sessionRsiPreviousMax': return Number.isFinite(s.previousSessionRsi14Extremes?.max) ? Number(s.previousSessionRsi14Extremes.max) : null;
    case 'breakoutFailure': return getBooleanValue(s.breakoutFailure);
    case 'touchedEMA200Today': return getBooleanValue(s.touchedEMA200Today);
    case 'touchedEMA100Today': return getBooleanValue(s.touchedEMA100Today);
    case 'touchedEMA200PreviousSession': return getBooleanValue(s.touchedEMA200PreviousSession);
    case 'touchedEMA100PreviousSession': return getBooleanValue(s.touchedEMA100PreviousSession);
    case 'latestCandleInsideEMA50EMA70': return getBooleanValue(s.latestCandleInsideEMA50EMA70);
    case 'ema70200Cross': return s.ema70200Cross?.timestamp ?? null;
    case 'signal': return getSignalValue(s);
    case 'drop': return getBooleanValue(s.mainTrend?.trend === 'bullish' && didDropFromPeak(10, s.priceChangePercent, 5));
    case 'recovery': return getBooleanValue(s.mainTrend?.trend === 'bearish' && didRecoverFromLow(-40, s.priceChangePercent, 10));
    case 'bullishBreakout': return getBooleanValue(s.bullishBreakout);
    case 'bearishBreakout': return getBooleanValue(s.bearishBreakout);
    case 'prevClose': return s.prevClosedGreen ? 1 : s.prevClosedRed ? -1 : 0;
    case 'oneDayTwoRedCloses': return s.oneDayTwoPreviousRedCloses === true ? 1 : s.oneDayTwoPreviousRedCloses === false ? 0 : null;
    case 'oneDayThreePointBearishDivergence': return getBooleanValue(s.oneDayThreePointBearishDivergence?.divergence);
    case 'mainTrend': return s.mainTrend?.trend ?? '';
    case 'bearishCollapse': return getBooleanValue(s.bearishCollapse?.signal);
    case 'bullishSpike': return getBooleanValue(s.bullishSpike?.signal);
    case 'bearishReversal': return getBooleanValue(s.bearishReversal?.signal);
    case 'bullishReversal': return getBooleanValue(s.bullishReversal?.signal);
    case 'divergenceFromLevel': return getBooleanValue(s.divergenceFromLevel === true || s.divergenceFromLevel === 'true');
    case 'bearishDivergence': return getBooleanValue(s.bearishDivergence?.divergence);
    case 'bullishDivergence': return getBooleanValue(s.bullishDivergence?.divergence);
    case 'highestVolumeColorPrev': return s.highestVolumeColorPrev ?? '';
    case 'bullishVolumeDivergence': return getBooleanValue(s.bullishVolumeDivergence?.divergence);
    case 'isVolumeSpike': return getBooleanValue(s.isVolumeSpike);
    case 'ema14InsideResults': return getBooleanValue(s.ema14InsideResults?.some((r: any) => r.inside));
    case 'gap': return typeof s.gap === 'number' ? s.gap : null;
    case 'gap1': return typeof s.gap1 === 'number' ? s.gap1 : null;
    case 'gapFromLowToEMA200': return typeof s.gapFromLowToEMA200 === 'number' ? s.gapFromLowToEMA200 : null;
    case 'gapFromHighToEMA200': return typeof s.gapFromHighToEMA200 === 'number' ? s.gapFromHighToEMA200 : null;
    case 'ema200Bounce': return getBooleanValue(s.ema200Bounce);
    case 'ema14Bounce': return getBooleanValue(s.ema14Bounce);
    case 'ema70Bounce': return getBooleanValue(s.ema70Bounce);
    case 'hasBullishEngulfing': return getBooleanValue(s.hasBullishEngulfing);
    case 'hasBearishEngulfing': return getBooleanValue(s.hasBearishEngulfing);
    case 'testedPrevHigh': return getBooleanValue(s.testedPrevHigh);
    case 'testedPrevLow': return getBooleanValue(s.testedPrevLow);
    case 'topPattern': return s.isDoubleTopFailure ? 3 : s.isDoubleTop ? 2 : s.isDescendingTop ? 1 : 0;
    case 'bottomPattern': return s.isDoubleBottomFailure ? 3 : s.isDoubleBottom ? 2 : s.isAscendingBottom ? 1 : 0;
    default: return s[field];
  }
};


const trend200ConditionMatches = (s: any, key: string): boolean => {
  switch (key) {
    case 'bullishNearSupport':
      return s.mainTrend?.trend === 'bullish' && s.mainTrend?.isNear === true;
    case 'bearishNearResistance':
      return s.mainTrend?.trend === 'bearish' && s.mainTrend?.isNear === true;
    case 'bullishBreakup':
      return s.mainTrend?.trend === 'bullish' && s.mainTrend?.breakout === true;
    case 'bearishBreakdown':
      return s.mainTrend?.trend === 'bearish' && s.mainTrend?.breakout === true;
    case 'bullishDojiAfterBreakout':
      return s.mainTrend?.trend === 'bullish' && s.mainTrend?.isDojiAfterBreakout === true;
    case 'bearishDojiAfterBreakout':
      return s.mainTrend?.trend === 'bearish' && s.mainTrend?.isDojiAfterBreakout === true;
    default:
      return false;
  }
};

const trendKeyToBooleanField: Record<string, keyof any> = {
  bullishBreakout: 'bullishBreakout',
  bearishBreakout: 'bearishBreakout',
  prevCloseGreen: 'prevClosedGreen',
  prevCloseRed: 'prevClosedRed',
};

const trendFilterMatches = (s: any, key: string, selectedTimeframe: string): boolean => {
  if (key === 'bullishDivergence') return s.multiTimeframeAlignment?.[selectedTimeframe]?.bullishDivergence?.divergence === true;
  if (key === 'bearishDivergence') return s.multiTimeframeAlignment?.[selectedTimeframe]?.bearishDivergence?.divergence === true;
  if (key === 'bullishMainTrend') return s.mainTrend?.trend === 'bullish';
  if (key === 'bearishMainTrend') return s.mainTrend?.trend === 'bearish';
  // No breakout means both breakout checks explicitly returned false.
  // Null/undefined values are unavailable data, not a confirmed no-breakout state.
  if (key === 'noBreakout') return s.bullishBreakout === false && s.bearishBreakout === false;

  const field = trendKeyToBooleanField[key];
  if (!field) return false;
  if (field === 'prevClosedGreen' || field === 'prevClosedRed') return s[field] === true;
  const value = s[field];
  return value === true || value?.signal === true;
};

// Calculate each coin's MSI once per signal/funding snapshot. The filter and
// market-wide aggregate share this map to avoid duplicate indicator work.
const coinMsiBySymbol: Map<string, MSIResult> = useMemo(() => {
  const bySymbol = new Map<string, MSIResult>();
  for (const signal of signals) {
    bySymbol.set(signal.symbol, calculateCoinMSI(signal, fundingRates[signal.symbol]));
  }
  return bySymbol;
}, [signals, fundingRates]);

// Compare normalized technical snapshots, not raw token prices. This is a
// similarity score (not a statistical return-correlation coefficient): each
// feature contributes only when both coins have valid data.
const coinSimilarityResults = useMemo(() => {
  const reference = signals.find((item: any) => item?.symbol === similarityReferenceSymbol) ?? signals[0] ?? null;
  if (!reference) return { referenceSymbol: '', rows: [] as any[] };

  const makeFeatures = (item: any) => {
    const toFiniteNumber = (value: any): number | null => {
      if (value === null || value === undefined || value === '') return null;
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    };
    const price = toFiniteNumber(item?.currentPrice);
    const features: Record<string, number> = {};
    const rsi = toFiniteNumber(item?.latestRSI);
    if (rsi !== null && rsi >= 0 && rsi <= 100) features.rsi14 = rsi;
    const change = toFiniteNumber(item?.priceChangePercent);
    if (change !== null) features.change24h = change;
    const emaFields: Array<[string, string]> = [
      ['ema14', 'ema14'], ['ema50', 'ema50'], ['ema70', 'ema70'],
      ['ema100', 'ema100'], ['ema200', 'ema200']
    ];
    if (price !== null && price > 0) {
      for (const [key, field] of emaFields) {
        const ema = toFiniteNumber(item?.[field]);
        if (ema !== null && ema > 0) features[`priceVs${key}`] = ((price - ema) / price) * 100;
      }
      const sessionHigh = toFiniteNumber(item?.previousSessionHigh);
      const sessionLow = toFiniteNumber(item?.previousSessionLow);
      if (sessionHigh !== null && sessionLow !== null && sessionHigh > sessionLow) {
        features.previousSessionRangePosition = (price - sessionLow) / (sessionHigh - sessionLow);
      }
    }
    const funding = toFiniteNumber(fundingRates[item?.symbol]);
    if (funding !== null) features.fundingRatePct = funding * 100;
    return features;
  };

  const tolerances: Record<string, number> = {
    rsi14: 20, change24h: 20,
    priceVsema14: 5, priceVsema50: 5, priceVsema70: 5,
    priceVsema100: 5, priceVsema200: 5,
    previousSessionRangePosition: 0.5, fundingRatePct: 0.1
  };
  const referenceFeatures = makeFeatures(reference);
  const rows = signals
    .filter((item: any) => item?.symbol && item.symbol !== reference.symbol)
    .map((item: any) => {
      const candidateFeatures = makeFeatures(item);
      let total = 0;
      let matched = 0;
      const matchedFeatures: string[] = [];
      for (const key of Object.keys(tolerances)) {
        const a = referenceFeatures[key];
        const b = candidateFeatures[key];
        if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
        const similarity = Math.max(0, 1 - Math.abs(a - b) / tolerances[key]);
        total += similarity;
        matched++;
        if (similarity >= 0.7) matchedFeatures.push(key);
      }
      const score = matched >= 4 ? Math.round((total / matched) * 100) : null;
      return {
        symbol: item.symbol,
        score,
        matchedFeatureCount: matched,
        matchedFeatures,
        mainTrend: item?.mainTrend?.trend ?? 'unavailable',
        referenceTrend: reference?.mainTrend?.trend ?? 'unavailable',
        signal: item,
      };
    })
    .filter((row: any) => row.score !== null)
    .sort((a: any, b: any) => b.score - a.score || String(a.symbol).localeCompare(String(b.symbol)));
  return { referenceSymbol: reference.symbol, rows };
}, [signals, fundingRates, similarityReferenceSymbol]);

// Global symbol lookup uses the already-loaded Binance active-contract universe.
// It does not trigger candle/ticker requests and can show contracts still waiting
// for their normal scanner analysis batch.
const globalSymbolSearchResults = useMemo(() => {
  if (!searchTerm) return [];
  const analyzedSymbols = new Set(signals.map((signal: any) => String(signal?.symbol ?? '').toUpperCase()));
  return activeFuturesSymbols
    .filter((symbol) => String(symbol).toLowerCase().includes(searchTerm))
    .map((symbol) => ({
      symbol,
      analyzed: analyzedSymbols.has(String(symbol).toUpperCase()),
      status: analyzedSymbols.has(String(symbol).toUpperCase())
        ? 'ANALYZED'
        : (loading || scannerStatus === 'starting' || scannerStatus === 'scanning' || scannerStatus === 'waiting')
          ? 'WAITING FOR ANALYSIS'
          : 'ANALYSIS UNAVAILABLE'
    }))
    .sort((a, b) => {
      const aExact = a.symbol.toLowerCase() === searchTerm ? 0 : 1;
      const bExact = b.symbol.toLowerCase() === searchTerm ? 0 : 1;
      return aExact - bExact || a.symbol.localeCompare(b.symbol);
    })
    .slice(0, 40);
}, [searchTerm, activeFuturesSymbols, signals, loading, scannerStatus]);

const filteredSignals = useMemo(() => signals.filter((s) => {
  const symbol = s.symbol?.toLowerCase() || '';
  const matchesSearch = !searchTerm || symbol.includes(searchTerm);
  // Search narrows the symbol list but never bypasses the active filters.
  // This keeps every selected filter consistent, including during direct symbol lookup.
  const isFavorite = favorites.has(s.symbol);
  const matchesFavoriteView =
    coinListView === 'all' ||
    (coinListView === 'favorites' && isFavorite) ||
    (coinListView === 'not-favorites' && !isFavorite);
  if (!matchesSearch || !matchesFavoriteView) return false;
  if (marketCategoryFilter !== 'all' && getMarketCategory(s.symbol) !== marketCategoryFilter) return false;
  const dailyBox = s.dailyBoxBase;
  if (dailyBoxBaseFilter !== 'all') {
    if (dailyBoxBaseFilter === 'na' && dailyBox?.available === true) return false;
    if (dailyBoxBaseFilter === 'found' && !(dailyBox?.available === true &&
      Number.isFinite(dailyBox.boxHigh) && Number.isFinite(dailyBox.boxLow))) return false;
    if (dailyBoxBaseFilter === 'bullish' && dailyBox?.direction !== 'BULLISH') return false;
    if (dailyBoxBaseFilter === 'bearish' && dailyBox?.direction !== 'BEARISH') return false;
    if (dailyBoxBaseFilter === 'confirmed' && dailyBox?.confirmed !== true) return false;
    if (dailyBoxBaseFilter === 'expansion' && dailyBox?.expansion !== true) return false;
    if (dailyBoxBaseFilter === 'none' && !(dailyBox?.available && dailyBox.boxHigh === null)) return false;
  }
  // Independent live-price location filter; applies to the current ticker price
  // already attached to each result and never triggers a Binance request.
  if (dailyBoxPriceLocationFilter !== 'all') {
    const expectedLocation = dailyBoxPriceLocationFilter === 'above' ? 'ABOVE BOX HIGH'
      : dailyBoxPriceLocationFilter === 'below' ? 'BELOW BOX LOW' : 'INSIDE BOX';
    if (dailyBox?.priceLocation !== expectedLocation) return false;
  }
  // Match 1D boxes whose highest and lowest prices were formed by the same
  // completed daily candle. Compare candle open and close times, not prices.
  if (dailyBoxExtremeCandleFilter !== 'all') {
    const hasBothExtremeTimes = Number.isFinite(dailyBox?.highCandleTime) &&
      Number.isFinite(dailyBox?.lowCandleTime) &&
      Number.isFinite(dailyBox?.highCandleCloseTime) &&
      Number.isFinite(dailyBox?.lowCandleCloseTime);
    const sameExtremeCandle = hasBothExtremeTimes &&
      dailyBox.highCandleTime === dailyBox.lowCandleTime &&
      dailyBox.highCandleCloseTime === dailyBox.lowCandleCloseTime;
    if (!hasBothExtremeTimes) return false;
    if (dailyBoxExtremeCandleFilter === 'same-candle' && !sameExtremeCandle) return false;
  }

  // 1D RSI14 + price-structure holding is independent of the Box Base filters.
  const dailyRsiStructure = s.dailyRsiStructure;
  if (dailyRsiStructureFilter !== 'all') {
    if (dailyRsiStructureFilter === 'na' && dailyRsiStructure?.available === true) return false;
    if (dailyRsiStructureFilter === 'bullish-aligned' && dailyRsiStructure?.bullishAligned !== true) return false;
    if (dailyRsiStructureFilter === 'bearish-aligned' && dailyRsiStructure?.bearishAligned !== true) return false;
    if (dailyRsiStructureFilter === 'rsi-above' && !(dailyRsiStructure?.zone === 'ABOVE_50' && dailyRsiStructure.candlesAboveOrBelowCount >= 8)) return false;
    if (dailyRsiStructureFilter === 'rsi-below' && !(dailyRsiStructure?.zone === 'BELOW_50' && dailyRsiStructure.candlesAboveOrBelowCount >= 8)) return false;
    if (dailyRsiStructureFilter === 'rsi-consolidating' && dailyRsiStructure?.rsiConsolidating !== true) return false;
    if (dailyRsiStructureFilter === 'support-holding' && dailyRsiStructure?.bullishSupportHolding !== true) return false;
    if (dailyRsiStructureFilter === 'resistance-holding' && dailyRsiStructure?.bearishResistanceHolding !== true) return false;
    if (dailyRsiStructureFilter === 'structure-broken' && dailyRsiStructure?.structureBroken !== true) return false;
    if (dailyRsiStructureFilter !== 'na' && dailyRsiStructure?.available !== true) return false;
  }

  // Independent inverted-level filter: deliberately separate from RSI/structure state.
  if (dailyInvertedLevelsFilter !== 'all') {
    const levels = s.dailyRsiStructure;
    const hasBothLevels = levels?.available === true &&
      Number.isFinite(Number(levels.support)) &&
      Number.isFinite(Number(levels.resistance));
    if (dailyInvertedLevelsFilter === 'na' && hasBothLevels) return false;
    if (dailyInvertedLevelsFilter === 'support-above-resistance' &&
      !(hasBothLevels && Number(levels.support) > Number(levels.resistance))) return false;
    if (dailyInvertedLevelsFilter === 'normal' &&
      !(hasBothLevels && Number(levels.support) < Number(levels.resistance))) return false;
  }

  // Session RSI extreme filters are local and use completed 15m RSI samples only.
  if (sessionRsiExtremeFilter !== 'all') {
    const current = s.currentSessionRsi14Extremes;
    const previous = s.previousSessionRsi14Extremes;
    if (sessionRsiExtremeFilter === 'current-low-30' && !(current?.available === true && Number(current.min) <= 30)) return false;
    if (sessionRsiExtremeFilter === 'current-high-70' && !(current?.available === true && Number(current.max) >= 70)) return false;
    if (sessionRsiExtremeFilter === 'previous-low-30' && !(previous?.available === true && Number(previous.min) <= 30)) return false;
    if (sessionRsiExtremeFilter === 'previous-high-70' && !(previous?.available === true && Number(previous.max) >= 70)) return false;
    if (sessionRsiExtremeFilter === 'na' && (current?.available === true || previous?.available === true)) return false;
  }

  // Multi-timeframe filters use each timeframe's own Main Trend and its own
  // Position Signal alignment. Incomplete data is never counted as aligned.
  const mtf = s.multiTimeframeAlignment;
  const mtfItems = ['15m', '2h', '4h', '1d', '1M'].map((tf) => mtf?.[tf]);
  const mtfAvailableCount = mtfItems.filter((item) => item && item.aligned !== null && item.aligned !== undefined).length;
  const mtfDataComplete = mtfAvailableCount === mtfItems.length;
  const mtfAlignedCount = mtfItems.filter((item) => item?.aligned === true).length;

  if (mtfAlignmentFilter !== 'all') {
    if (mtfAlignmentFilter === 'na') {
      if (mtfDataComplete) return false;
    } else {
      // A numeric alignment count is meaningful only when all five timeframe
      // results are present. Missing rows must not be counted as unaligned.
      if (!mtfDataComplete || mtfAlignedCount !== Number(mtfAlignmentFilter)) return false;
    }
  }

  const previousDivergenceFilters: Array<[string, string]> = [
    ['15m', previousDivergence15mFilter],
    ['2h', previousDivergence2hFilter],
    ['4h', previousDivergence4hFilter],
    ['1d', previousDivergence1dFilter],
    ['1M', previousDivergence1MFilter]
  ];
  for (const [tf, selected] of previousDivergenceFilters) {
    if (selected === 'all') continue;
    const previousDivergence = mtf?.[tf]?.previousSessionDivergence;
    if (selected === 'na') {
      if (previousDivergence?.available === true) return false;
    } else if (previousDivergence?.available !== true || previousDivergence.signal !== selected.toUpperCase()) {
      return false;
    }
  }

  // Previous Closed Session Breakout evaluates ONLY the previous completed
  // session against the immediately preceding completed session. The current
  // session is intentionally excluded from this breakout filter.
  const previousBreakoutFilters: Array<[string, string]> = [
    ['15m', previousBreakout15mFilter],
    ['2h', previousBreakout2hFilter],
    ['4h', previousBreakout4hFilter],
    ['1d', previousBreakout1dFilter],
    ['1M', previousBreakout1MFilter]
  ];
  for (const [tf, selected] of previousBreakoutFilters) {
    if (selected === 'all') continue;
    const previousBreakout = mtf?.[tf]?.previousSessionBreakout;
    if (selected === 'na') {
      if (previousBreakout?.available === true) return false;
    } else if (previousBreakout?.available !== true || previousBreakout.signal !== selected.toUpperCase()) {
      return false;
    }
  }

  // This filter is exclusive to the current, still-forming Binance 1M candle.
  if (currentMonthlyBreakout1MFilter !== 'all') {
    const currentMonthlyBreakout = mtf?.['1M']?.currentMonthlyExtremeBreakout;
    if (currentMonthlyBreakout1MFilter === 'na') {
      if (currentMonthlyBreakout?.available === true) return false;
    } else if (currentMonthlyBreakout?.available !== true ||
      currentMonthlyBreakout.signal !== currentMonthlyBreakout1MFilter.toUpperCase()) {
      return false;
    }
  }

  // Dedicated 1D divergence filters always read the daily timeframe result,
  // independent of the main scanner timeframe and generic divergence filters.
  const dailyBullishDivergence = mtf?.['1d']?.bullishDivergence;
  if (dailyBullishDivergenceFilter !== 'all') {
    if (dailyBullishDivergenceFilter === 'na') {
      if (dailyBullishDivergence?.available === true) return false;
    } else if (dailyBullishDivergence?.available !== true ||
      (dailyBullishDivergenceFilter === 'yes' && dailyBullishDivergence.divergence !== true) ||
      (dailyBullishDivergenceFilter === 'no' && dailyBullishDivergence.divergence !== false)) {
      return false;
    }
  }

  const dailyBearishDivergence = mtf?.['1d']?.bearishDivergence;
  if (dailyBearishDivergenceFilter !== 'all') {
    if (dailyBearishDivergenceFilter === 'na') {
      if (dailyBearishDivergence?.available === true) return false;
    } else if (dailyBearishDivergence?.available !== true ||
      (dailyBearishDivergenceFilter === 'yes' && dailyBearishDivergence.divergence !== true) ||
      (dailyBearishDivergenceFilter === 'no' && dailyBearishDivergence.divergence !== false)) {
      return false;
    }
  }

  const rsi14ChangeFilters: Array<[string, string]> = [
    ['15m', rsi14Change15mFilter],
    ['2h', rsi14Change2hFilter],
    ['4h', rsi14Change4hFilter],
    ['1d', rsi14Change1dFilter],
    ['1M', rsi14Change1MFilter]
  ];
  for (const [tf, selected] of rsi14ChangeFilters) {
    if (selected === 'all') continue;
    const rsiChange = mtf?.[tf]?.rsi14Change;
    if (selected === 'na') {
      if (rsiChange?.available === true) return false;
    } else if (rsiChange?.available !== true || rsiChange.status !== selected.toUpperCase()) {
      return false;
    }
  }

  if (mtfTrendDirectionFilter !== 'all') {
    const availableTrends = mtfItems.map((item) => item?.mainTrend);
    const trendsComplete = availableTrends.length === mtfItems.length &&
      availableTrends.every((trend) => trend === 'bullish' || trend === 'bearish');
    if (mtfTrendDirectionFilter === 'na') {
      if (trendsComplete) return false;
    } else {
      // Bullish, bearish and mixed are classifications of the complete five-TF
      // set. Partial data is unavailable, not a mixed market condition.
      if (!trendsComplete) return false;
      const allBullish = availableTrends.every((trend) => trend === 'bullish');
      const allBearish = availableTrends.every((trend) => trend === 'bearish');
      if (mtfTrendDirectionFilter === 'bullish' && !allBullish) return false;
      if (mtfTrendDirectionFilter === 'bearish' && !allBearish) return false;
      if (mtfTrendDirectionFilter === 'mixed' && (allBullish || allBearish)) return false;
    }
  }

  // Dedicated 1D trend filter: reuse the daily timeframe's existing Main Trend
  // result. This is independent of MTF-wide alignment and RSI14 momentum change.
  if (dailyTrendDirectionFilter !== 'all') {
    const dailyMainTrend = mtf?.['1d']?.mainTrend;
    if (dailyTrendDirectionFilter === 'na') {
      if (dailyMainTrend === 'bullish' || dailyMainTrend === 'bearish') return false;
    } else if (dailyMainTrend !== dailyTrendDirectionFilter) {
      return false;
    }
  }

  // 24H price-change color filter uses the existing Binance ticker field.
  if (priceChange24hFilter !== 'all') {
    const change = Number.parseFloat(String(s.priceChangePercent ?? ''));
    if (!Number.isFinite(change)) return false;
    if (priceChange24hFilter === 'green' && change <= 0) return false;
    if (priceChange24hFilter === 'red' && change >= 0) return false;
  }

  // MSI filter uses the scanner's expanded existing-data Market Sentiment Index.
  if (msiFilter !== 'all') {
    const classification = coinMsiBySymbol.get(s.symbol)?.classification ?? 'INSUFFICIENT DATA';
    const expected = ({
      'strong-bullish': 'STRONG BULLISH', bullish: 'BULLISH', neutral: 'NEUTRAL',
      bearish: 'BEARISH', 'strong-bearish': 'STRONG BEARISH'
    } as const)[msiFilter];
    if (classification !== expected) return false;
  }

  // Previous 8AM PH Close filter compares the live/current price against the
  // fixed close of the previous completed 07:45–08:00 AM PH candle.
  // The reference does not roll forward during the active 8AM–8AM PH session.
  if (previous8amPhCloseFilter !== 'all') {
    const previousCloseStatus = String(s.phPreviousCloseLiveStatus ?? '').toUpperCase();
    if (previous8amPhCloseFilter === 'na') {
      if (previousCloseStatus !== 'REFERENCE UNAVAILABLE') return false;
    } else {
      const expectedStatus = previous8amPhCloseFilter === 'equal' ? 'AT REFERENCE' : previous8amPhCloseFilter.toUpperCase();
      if (previousCloseStatus !== expectedStatus) return false;
    }
  }

  // Lagged 8AM PH Close: compare current/live price with the older fixed session close.
  if (lagged8amPhCloseFilter !== 'all') {
    const laggedStatus = String(s.phLaggedCloseLiveStatus ?? '').toUpperCase();
    if (lagged8amPhCloseFilter === 'na') {
      if (laggedStatus !== 'REFERENCE UNAVAILABLE') return false;
    } else if (laggedStatus !== (lagged8amPhCloseFilter === 'equal' ? 'AT REFERENCE' : lagged8amPhCloseFilter.toUpperCase())) return false;
  }

  // 07:45–08:00 AM PH candle-pattern filter is independent from all price filters.
  if (ph0745CandlePatternFilter !== 'all' &&
      s.ph0745CandlePattern !== ph0745CandlePatternFilter) return false;

  // EMA14 position filter uses the latest 15m EMA values only.
  // "Inside" means EMA14 is strictly between EMA70 and EMA200, regardless of their order.
  const latestEMA14Position = Array.isArray(s.ema14InsideResults)
    ? s.ema14InsideResults[s.ema14InsideResults.length - 1]
    : null;
  const ema14PositionAvailable = latestEMA14Position &&
    Number.isFinite(latestEMA14Position.ema14) &&
    Number.isFinite(latestEMA14Position.ema70) &&
    Number.isFinite(latestEMA14Position.ema200);
  if (ema14InsideEMA70EMA200Filter === 'inside' &&
      (!ema14PositionAvailable || latestEMA14Position.inside !== true)) return false;
  if (ema14InsideEMA70EMA200Filter === 'outside' &&
      (!ema14PositionAvailable || latestEMA14Position.inside !== false)) return false;
  if (ema14InsideEMA70EMA200Filter === 'na' && ema14PositionAvailable) return false;

  // EMA50 position filter mirrors the existing 15m EMA14 position filter.
  // "Inside" is strictly between EMA100 and EMA200, regardless of their order.
  const latestEMA50Position = Array.isArray(s.ema50InsideResults)
    ? s.ema50InsideResults[s.ema50InsideResults.length - 1]
    : null;
  const ema50PositionAvailable = Boolean(latestEMA50Position) &&
    Number.isFinite(latestEMA50Position?.ema50) &&
    Number.isFinite(latestEMA50Position?.ema100) &&
    Number.isFinite(latestEMA50Position?.ema200);
  if (ema50InsideEMA100EMA200Filter === 'inside' &&
      (!ema50PositionAvailable || latestEMA50Position.inside !== true)) return false;
  if (ema50InsideEMA100EMA200Filter === 'outside' &&
      (!ema50PositionAvailable || latestEMA50Position.inside !== false)) return false;
  if (ema50InsideEMA100EMA200Filter === 'na' && ema50PositionAvailable) return false;

  // Today PH color filter is independent from the rolling 24h price-change filter.
  if (todayPhChangeFilter !== 'all') {
    const todayChange = s.todayChangePercent;
    if (todayChange === null || todayChange === undefined || !Number.isFinite(Number(todayChange))) return false;
    if (todayPhChangeFilter === 'green' && Number(todayChange) <= 0) return false;
    if (todayPhChangeFilter === 'red' && Number(todayChange) >= 0) return false;
  }

  if (fundingRateFilter !== 'all') {
    const rate = fundingRates[s.symbol];
    if (!Number.isFinite(rate)) return false;
    if (fundingRateFilter === 'positive' && rate <= 0) return false;
    if (fundingRateFilter === 'negative' && rate >= 0) return false;
    if (fundingRateFilter === 'neutral' && rate !== 0) return false;
  }

  if (foundationConditionFilter !== 'all') {
    const condition = getFoundationMarketCondition(s);
    const breakoutStatus = getFoundationBreakoutStatus(s);
    if (foundationConditionFilter === 'bullish' && !['BULLISH TREND', 'BULLISH BREAKOUT', 'BULLISH RECOVERY'].includes(condition)) return false;
    if (foundationConditionFilter === 'bearish' && !['BEARISH TREND', 'BEARISH BREAKDOWN', 'BEARISH PULLBACK'].includes(condition)) return false;
    if (foundationConditionFilter === 'recovery' && condition !== 'BULLISH RECOVERY') return false;
    if (foundationConditionFilter === 'pullback' && condition !== 'BEARISH PULLBACK') return false;
    if (foundationConditionFilter === 'no-breakout' && breakoutStatus !== 'NO BREAKOUT') return false;
  }

  // Selected Trend Filters are combined with AND logic.
  if (trendFilters.length > 0 && !trendFilters.every((key) => trendFilterMatches(s, key, timeframe))) {
    return false;
  }

  // Match the exact BUY/SELL possible-pullback rules displayed in the 15m Possible Pullback column.
  if (tradeSetupFilter !== 'all') {
    const setupItem = s.multiTimeframeAlignment?.['15m'];
    const sellSetup = setupItem?.bullishBreakout === true && setupItem?.bearishDivergence?.divergence === true;
    const buySetup = setupItem?.bearishBreakout === true && setupItem?.bullishDivergence?.divergence === true;
    if (tradeSetupFilter === 'buy' && !buySetup) return false;
    if (tradeSetupFilter === 'sell' && !sellSetup) return false;
  }

  if (signalFilter && getSignalValue(s) !== signalFilter) return false;

  // Weak pump/dump filters distinguish directional RSI movement when the
  // existing strength classifier returns the shared NO STRONG SIGNAL label.
  if (weakPumpDumpFilter !== 'all') {
    const weakCategory = getWeakPumpDumpCategory(s);
    if (weakPumpDumpFilter === 'pump-no-strong' && weakCategory !== 'PUMP - NO STRONG SIGNAL') return false;
    if (weakPumpDumpFilter === 'dump-no-strong' && weakCategory !== 'DUMP - NO STRONG SIGNAL') return false;
  }

  // Accumulation filters reuse each symbol's existing 15m/1h/4h OHLCV analysis.
  // Missing timeframe data is excluded rather than treated as a negative result.
  if (accumulationFilter !== 'all') {
    const acc = s.accumulation;
    if (acc?.available !== true) return false;
    const timeframeAccumulationCount = getAccumulationTimeframeCount(acc);
    if (accumulationFilter === 'confirmed' && acc.isAccum !== true) return false;
    if (accumulationFilter === 'strong' &&
        (acc.isAccum !== true || acc.confidence == null || acc.confidence === '' || !Number.isFinite(Number(acc.confidence)) || Number(acc.confidence) < 75)) return false;
    if (accumulationFilter === 'early-15m' && acc.timeframes?.['15m']?.isAccum !== true) return false;
    if (accumulationFilter === 'multi-timeframe' && timeframeAccumulationCount < 2) return false;
  }

  if (rsi14Filter !== 'all') {
    const rsi = typeof s.latestRSI === 'number' ? s.latestRSI : null;
    if (rsi === null) return false;
    if (rsi14Filter === 'above50' && rsi <= 50) return false;
    if (rsi14Filter === 'below50' && rsi >= 50) return false;
  }

  if (touchedEMA200Filter !== 'all' && (s.touchedEMA200Today ? 'yes' : 'no') !== touchedEMA200Filter) return false;
  if (touchedEMA100Filter !== 'all' && (s.touchedEMA100Today ? 'yes' : 'no') !== touchedEMA100Filter) return false;
  if (touchedEMA200PreviousFilter !== 'all' && (s.touchedEMA200PreviousSession ? 'yes' : 'no') !== touchedEMA200PreviousFilter) return false;
  if (touchedEMA100PreviousFilter !== 'all' && (s.touchedEMA100PreviousSession ? 'yes' : 'no') !== touchedEMA100PreviousFilter) return false;

  if (ema70200CrossFilter !== 'all') {
    const crossDirection = s.ema70200Cross?.direction ?? 'none';
    const wanted = ema70200CrossFilter === 'no' ? 'none' : ema70200CrossFilter;
    if (crossDirection !== wanted) return false;
  }

  return true;
}), [
  signals, searchTerm, favorites, coinListView, coinMsiBySymbol, marketCategoryFilter,
  fundingRateFilter, fundingRates, mtfAlignmentFilter, mtfTrendDirectionFilter, dailyTrendDirectionFilter,
  previousDivergence15mFilter, previousDivergence2hFilter, previousDivergence4hFilter, previousDivergence1dFilter, previousDivergence1MFilter,
  previousBreakout15mFilter, previousBreakout2hFilter, previousBreakout4hFilter, previousBreakout1dFilter, previousBreakout1MFilter, currentMonthlyBreakout1MFilter,
  dailyBullishDivergenceFilter, dailyBearishDivergenceFilter, dailyBoxBaseFilter, dailyBoxPriceLocationFilter, dailyBoxExtremeCandleFilter, dailyRsiStructureFilter, dailyInvertedLevelsFilter, sessionRsiExtremeFilter,
  rsi14Change15mFilter, rsi14Change2hFilter, rsi14Change4hFilter, rsi14Change1dFilter, rsi14Change1MFilter,
  previous8amPhCloseFilter, lagged8amPhCloseFilter, timeframe,
  trendFilters, signalFilter, weakPumpDumpFilter, accumulationFilter, priceChange24hFilter, msiFilter, todayPhChangeFilter, ph0745CandlePatternFilter,
  ema14InsideEMA70EMA200Filter, ema50InsideEMA100EMA200Filter, foundationConditionFilter, tradeSetupFilter,
  rsi14Filter, touchedEMA200Filter,
  touchedEMA100Filter, touchedEMA200PreviousFilter, touchedEMA100PreviousFilter,
  ema70200CrossFilter
]);

// One uniform sorting pipeline: FILTER FIRST, then SORT. Never mutate React state.
// Cache each row's active sort value once, then sort the decorated rows.
// This avoids repeatedly recalculating derived values (notably RSI pump/dump
// strength and funding-rate lookups) inside the O(n log n) comparator.
const filteredAndSortedSignals = useMemo(() => {
  const sessionRsiSortActive = [
    'sessionRsiCurrentMin', 'sessionRsiCurrentMax',
    'sessionRsiPreviousMin', 'sessionRsiPreviousMax'
  ].includes(sortField);
  const specializedSort = sessionRsiSortActive
    ? null
    : accumulationFilter !== 'all'
      ? { key: 'accumulation', order: accumulationSortOrder as 'asc' | 'desc' }
      : weakPumpDumpFilter !== 'all'
        ? { key: 'pumpDump', order: weakPumpDumpSortOrder as 'asc' | 'desc' }
        : null;

  const decorated = filteredSignals.map((signal: any, index: number) => ({
    signal,
    value: specializedSort
      ? (specializedSort.key === 'accumulation'
          ? (signal?.accumulation?.confidence != null && signal.accumulation.confidence !== '' && Number.isFinite(Number(signal.accumulation.confidence)) ? Number(signal.accumulation.confidence) : null)
          : getPumpDumpStrength(signal))
      : getSortValue(signal, sortField),
    index,
  }));
  decorated.sort((a, b) => {
    const aMissing = a.value === null || a.value === undefined ||
      (typeof a.value === 'number' && !Number.isFinite(a.value));
    const bMissing = b.value === null || b.value === undefined ||
      (typeof b.value === 'number' && !Number.isFinite(b.value));
    if (aMissing && bMissing) {
      return String(a.signal.symbol ?? '').localeCompare(String(b.signal.symbol ?? ''));
    }
    if (aMissing) return 1;
    if (bMissing) return -1;

    let result = typeof a.value === 'number' && typeof b.value === 'number'
      ? a.value - b.value
      : String(a.value).localeCompare(String(b.value), undefined, { numeric: true, sensitivity: 'base' });
    if (result !== 0) {
      const activeOrder = specializedSort?.order ?? sortOrder;
      return activeOrder === 'asc' ? result : -result;
    }
    const symbolTieBreak = String(a.signal.symbol ?? '').localeCompare(String(b.signal.symbol ?? ''));
    return symbolTieBreak || (a.index - b.index);
  });
  return decorated.map(item => item.signal);
}, [filteredSignals, fundingRates, sortField, sortOrder, accumulationFilter, weakPumpDumpFilter, accumulationSortOrder, weakPumpDumpSortOrder]);

const eupRows = useMemo(() => {
  // EUP inherits the complete Main Scanner filter pipeline. This keeps both
  // tables synchronized while preserving EUP's own classification filter
  // and independent score-based ordering.
  return filteredSignals.filter((s: any) => {
    if (!s?.extremeUpsidePotential) return false;
    const eup = s.extremeUpsidePotential;
    if (eup.coverage < 60) return false;
    if (eupStageFilter === 'watch' && eup.stage !== 'EARLY WATCH') return false;
    if (eupStageFilter === 'accumulation' && eup.stage !== 'ACCUMULATION CANDIDATE') return false;
    if (eupStageFilter === 'strong' && eup.stage !== 'STRONG EXPANSION SETUP') return false;
    if (eupStageFilter === 'exceptional' && eup.stage !== 'EXCEPTIONAL CONDITIONS') return false;
    if (eupStageFilter === 'not-broken' && eup.breakoutStatus !== 'NOT BROKEN OUT') return false;
    if (eupStageFilter === 'pre-breakout' && eup.breakoutStatus !== 'PRE-BREAKOUT') return false;
    if (eupStageFilter === 'developing' && eup.breakoutStatus !== 'BREAKOUT DEVELOPING') return false;
    if (eupStageFilter === 'confirmed' && eup.breakoutStatus !== 'BREAKOUT CONFIRMED') return false;
    if (eupStageFilter === 'breakdown' && eup.breakoutStatus !== 'BREAKDOWN') return false;
    return true;
  }).sort((a: any, b: any) => {
    if (eupPriceChangeSort !== 'none') {
      const av = Number(a.priceChangePercent);
      const bv = Number(b.priceChangePercent);
      const aMissing = !Number.isFinite(av);
      const bMissing = !Number.isFinite(bv);
      if (aMissing !== bMissing) return aMissing ? 1 : -1;
      if (!aMissing && !bMissing && av !== bv) {
        return eupPriceChangeSort === 'asc' ? av - bv : bv - av;
      }
    }
    return (b.extremeUpsidePotential.score - a.extremeUpsidePotential.score) ||
      String(a.symbol).localeCompare(String(b.symbol));
  });
}, [filteredSignals, eupStageFilter, eupPriceChangeSort]);

// Table 1 is the master view for every table. Build its symbol rank once so
// Tables 2–6 can inherit the exact same order with a cheap O(n log n) rank sort,
// rather than recalculating the active sort value for every secondary table.
const masterOrderIndex = useMemo(() => {
  const index = new Map<string, number>();
  filteredAndSortedSignals.forEach((signal: any, position: number) => {
    if (signal?.symbol) index.set(signal.symbol, position);
  });
  return index;
}, [filteredAndSortedSignals]);

const masterVisibleSymbolSet = useMemo(
  () => new Set(masterOrderIndex.keys()),
  [masterOrderIndex]
);

const sortByMasterOrder = (rows: any[]) => [...rows].sort((a: any, b: any) => {
  const aRank = masterOrderIndex.get(a?.symbol) ?? Number.MAX_SAFE_INTEGER;
  const bRank = masterOrderIndex.get(b?.symbol) ?? Number.MAX_SAFE_INTEGER;
  if (aRank !== bRank) return aRank - bRank;
  return String(a?.symbol ?? '').localeCompare(String(b?.symbol ?? ''));
});

const srRejectionRows = useMemo(() => sortByMasterOrder(signals.filter((s: any) => {
  if (!masterVisibleSymbolSet.has(s.symbol)) return false;
  const symbolMatches = !searchTerm || String(s.symbol ?? '').toLowerCase().includes(searchTerm);
  const isFavorite = favorites.has(s.symbol);
  const favoriteMatches = coinListView === 'all' ||
    (coinListView === 'favorites' ? isFavorite : !isFavorite);
  if (!symbolMatches || !favoriteMatches) return false;
  const status = s.strict15MRejection?.status;
  if (srRejectionFilter === 'confirmed') return status === 'REJECTION CONFIRMED';
  if (srRejectionFilter === 'breakout') return status === 'BREAKOUT CONFIRMED';
  if (srRejectionFilter === 'testing') return status === 'TESTING' || status === 'REJECTION FORMING';
  if (srRejectionFilter === 'waiting') return status === 'WAITING FOR TEST';
  return true;
})), [signals, masterVisibleSymbolSet, searchTerm, favorites, coinListView, srRejectionFilter, sortField, sortOrder]);

const dailyReversalRows = useMemo(() => sortByMasterOrder(signals.filter((s: any) => {
  if (!masterVisibleSymbolSet.has(s.symbol)) return false;
  const d = s.dailyReversal;
  if (!d?.available || d.direction === 'NONE') return false;
  if (dailyReversalFilter === 'bullish' && d.direction !== 'BULLISH') return false;
  if (dailyReversalFilter === 'bearish' && d.direction !== 'BEARISH') return false;
  if (searchTerm && !String(s.symbol ?? '').toLowerCase().includes(searchTerm)) return false;
  if (coinListView === 'favorites' && !favorites.has(s.symbol)) return false;
  if (coinListView === 'not-favorites' && favorites.has(s.symbol)) return false;
  return true;
})), [signals, dailyReversalFilter, searchTerm, coinListView, favorites, masterVisibleSymbolSet, sortField, sortOrder]);
const zoneTradeRows = useMemo(() => {
  if (!zoneTradeExpanded) return [];
  const query = searchTerm;
  const rows = signals.filter((signal: any) => {
    if (!masterVisibleSymbolSet.has(signal.symbol)) return false;
    if (!signal.zoneTradePlan) return false;
    if (query && !String(signal.symbol ?? '').toLowerCase().includes(query)) return false;
    if (coinListView === 'favorites' && !favorites.has(signal.symbol)) return false;
    if (coinListView === 'not-favorites' && favorites.has(signal.symbol)) return false;
    return true;
  });
  return sortByMasterOrder(rows);
}, [signals, zoneTradeExpanded, searchTerm, coinListView, favorites, masterVisibleSymbolSet, sortField, sortOrder]);

// Dedicated reversal tables are sourced from the complete analyzed signal set,
// then constrained by Table 1's master filters and sort order.
const possibleReversalTableSignals = useMemo(() => {
  if (!possibleReversalExpanded) return [];
  const rows = signals
  .filter((s) => masterVisibleSymbolSet.has(s.symbol))
  .filter((s) => {
    const item = s.multiTimeframeAlignment?.['15m'];
    const reversalSignal = item?.possibleReversal?.signal;
    const continuationSignal = item?.confirmedReversal?.signal;
    // Confirmed continuation has priority over an early possible-reversal warning.
    return (reversalSignal === 'BUY' || reversalSignal === 'SELL') &&
      continuationSignal !== 'BUY' && continuationSignal !== 'SELL';
  })
  .filter((s) => possibleReversalTableFilter === 'all' ||
    s.multiTimeframeAlignment?.['15m']?.possibleReversal?.signal === possibleReversalTableFilter.toUpperCase())
  .filter((s) => !searchTerm || String(s.symbol ?? '').toLowerCase().includes(searchTerm))
  .filter((s) => coinListView === 'all' ||
    (coinListView === 'favorites' ? favorites.has(s.symbol) : !favorites.has(s.symbol)));
  return sortByMasterOrder(rows);
}, [signals, possibleReversalTableFilter, possibleReversalExpanded,
    searchTerm, coinListView, favorites, masterVisibleSymbolSet, sortField, sortOrder]);

const confirmedReversalTableSignals = useMemo(() => {
  if (!confirmedReversalExpanded) return [];
  const rows = signals
  .filter((s) => masterVisibleSymbolSet.has(s.symbol))
  .filter((s) => {
    const signal = s.multiTimeframeAlignment?.['15m']?.confirmedReversal?.signal;
    return signal === 'BUY' || signal === 'SELL';
  })
  .filter((s) => confirmedReversalTableFilter === 'all' ||
    s.multiTimeframeAlignment?.['15m']?.confirmedReversal?.signal === confirmedReversalTableFilter.toUpperCase())
  .filter((s) => !searchTerm || String(s.symbol ?? '').toLowerCase().includes(searchTerm))
  .filter((s) => coinListView === 'all' ||
    (coinListView === 'favorites' ? favorites.has(s.symbol) : !favorites.has(s.symbol)));
  return sortByMasterOrder(rows);
}, [signals, confirmedReversalTableFilter, confirmedReversalExpanded,
    searchTerm, coinListView, favorites, masterVisibleSymbolSet, sortField, sortOrder]);

// Pagination is display-only: all scans, filters and master sorting operate on the complete datasets.
const pageSlice = (rows: any[], page: number) => rows.slice(
  Math.min(page, Math.max(0, Math.ceil(rows.length / TABLE_PAGE_SIZE) - 1)) * TABLE_PAGE_SIZE,
  (Math.min(page, Math.max(0, Math.ceil(rows.length / TABLE_PAGE_SIZE) - 1)) + 1) * TABLE_PAGE_SIZE
);
const visiblePossibleReversalRows = useMemo(() => pageSlice(possibleReversalTableSignals, possibleReversalPage), [possibleReversalTableSignals, possibleReversalPage]);
const visibleConfirmedReversalRows = useMemo(() => pageSlice(confirmedReversalTableSignals, confirmedReversalPage), [confirmedReversalTableSignals, confirmedReversalPage]);
const visibleSrRejectionRows = useMemo(() => pageSlice(srRejectionRows, srRejectionPage), [srRejectionRows, srRejectionPage]);
const visibleZoneTradeRows = useMemo(() => pageSlice(zoneTradeRows, zoneTradePage), [zoneTradeRows, zoneTradePage]);
const visibleDailyReversalRows = useMemo(() => pageSlice(dailyReversalRows, dailyReversalPage), [dailyReversalRows, dailyReversalPage]);



const downloadScannerData = (format: 'csv' | 'json', symbolFilter?: string) => {
  const exportSignals = symbolFilter
    ? signals.filter((item: any) => String(item?.symbol ?? '').toUpperCase() === symbolFilter.toUpperCase())
    : signals;
  if (!exportSignals.length) return;
  const exportedAt = new Date().toISOString();
  const exportFundingRates = symbolFilter
    ? { [symbolFilter]: fundingRates[symbolFilter] }
    : fundingRates;
  let content = '';
  let mimeType = 'text/plain;charset=utf-8';
  let extension = format;
  if (format === 'json') {
    content = JSON.stringify({
      exportedAt, timezone: 'Asia/Manila', timeframe,
      scope: symbolFilter ? 'single-symbol' : 'all-analyzed-symbols',
      symbol: symbolFilter ?? null, count: exportSignals.length,
      fundingRates: exportFundingRates, signals: exportSignals
    }, null, 2);
    mimeType = 'application/json;charset=utf-8';
  } else {
    const headers = [
      'symbol','timeframe','currentPrice','priceChangePercent24h','latestRSI14',
      'ema14','ema50','ema70','ema100','ema200','fundingRate',
      'previousSessionHigh','previousSessionLow','currentSessionHigh','currentSessionLow',
      'mainTrend','bullishBreakout','bearishBreakout','dailyBoxDirection','dailyBoxHigh','dailyBoxLow',
      'dailyRsiBullishAligned','dailyRsiBearishAligned'
    ];
    const cell = (value: any) => {
      const raw = value === null || value === undefined ? '' : String(value);
      return `"${raw.replace(/"/g, '""')}"`;
    };
    const rows = exportSignals.map((item: any) => [
      item.symbol, timeframe, item.currentPrice, item.priceChangePercent, item.latestRSI,
      item.ema14, item.ema50, item.ema70, item.ema100, item.ema200,
      fundingRates[item.symbol], item.previousSessionHigh, item.previousSessionLow,
      item.currentSessionHigh, item.currentSessionLow, item.mainTrend?.trend,
      item.bullishBreakout, item.bearishBreakout, item.dailyBoxBase?.direction,
      item.dailyBoxBase?.boxHigh, item.dailyBoxBase?.boxLow,
      item.dailyRsiStructure?.bullishAligned, item.dailyRsiStructure?.bearishAligned
    ].map(cell).join(','));
    content = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
    mimeType = 'text/csv;charset=utf-8';
  }
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  const scopeName = symbolFilter ? `${symbolFilter}-` : '';
  anchor.download = `binance-futures-${scopeName}${timeframe}-snapshot-${exportedAt.replace(/[:.]/g, '-')}.${extension}`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

// Render only one page of results. The scanner still analyzes every eligible
// symbol; pagination limits DOM work rather than reducing market coverage.
const totalTablePages = Math.max(1, Math.ceil(filteredAndSortedSignals.length / TABLE_PAGE_SIZE));
const visibleTableSignals = useMemo(() => {
  const safePage = Math.min(tablePage, totalTablePages - 1);
  const start = safePage * TABLE_PAGE_SIZE;
  return filteredAndSortedSignals.slice(start, start + TABLE_PAGE_SIZE);
}, [filteredAndSortedSignals, tablePage, totalTablePages]);

// Return to the first page when the user's view/filter/sort changes. Do not
// reset on incoming scan batches, so the current page remains stable.
useEffect(() => {
  setTablePage(0);
  setPossibleReversalPage(0);
  setConfirmedReversalPage(0);
  setSrRejectionPage(0);
  setZoneTradePage(0);
  setDailyReversalPage(0);
}, [searchTerm, coinListView, favorites, trendFilters, signalFilter, weakPumpDumpFilter, accumulationFilter, timeframe,
    marketCategoryFilter, priceChange24hFilter, msiFilter, todayPhChangeFilter, previous8amPhCloseFilter, lagged8amPhCloseFilter,
    ph0745CandlePatternFilter, ema14InsideEMA70EMA200Filter, ema50InsideEMA100EMA200Filter, foundationConditionFilter, tradeSetupFilter,
    fundingRateFilter, mtfAlignmentFilter, mtfTrendDirectionFilter, dailyTrendDirectionFilter,
    previousDivergence15mFilter, previousDivergence2hFilter, previousDivergence4hFilter, previousDivergence1dFilter, previousDivergence1MFilter,
  previousBreakout15mFilter, previousBreakout2hFilter, previousBreakout4hFilter, previousBreakout1dFilter, previousBreakout1MFilter, currentMonthlyBreakout1MFilter,
    dailyBullishDivergenceFilter, dailyBearishDivergenceFilter, dailyBoxBaseFilter, dailyBoxPriceLocationFilter,
    dailyBoxExtremeCandleFilter, dailyRsiStructureFilter, dailyInvertedLevelsFilter, sessionRsiExtremeFilter,
    rsi14Change15mFilter, rsi14Change2hFilter, rsi14Change4hFilter, rsi14Change1dFilter, rsi14Change1MFilter,
    rsi14Filter, touchedEMA200Filter, touchedEMA100Filter, touchedEMA200PreviousFilter, touchedEMA100PreviousFilter,
    ema70200CrossFilter, accumulationSortOrder, weakPumpDumpSortOrder, sortField, sortOrder]);

// Keep each table on its first page when its own local filter changes.
useEffect(() => { setPossibleReversalPage(0); }, [possibleReversalTableFilter]);
useEffect(() => { setConfirmedReversalPage(0); }, [confirmedReversalTableFilter]);
useEffect(() => { setSrRejectionPage(0); }, [srRejectionFilter]);
useEffect(() => { setDailyReversalPage(0); }, [dailyReversalFilter]);

const toggleSort = (field: string) => {
  if (sortField === field) {
    setSortOrder(prev => prev === 'asc' ? 'desc' : 'asc');
  } else {
    setSortField(field);
    setSortOrder('asc');
  }
};

const summaryCounts = useMemo(() => {
// 🔹 Count statistics
const bullishMainTrendCount = filteredSignals.filter(
  (s) => s.mainTrend?.trend === 'bullish'
).length;

const bearishMainTrendCount = filteredSignals.filter(
  (s) => s.mainTrend?.trend === 'bearish'
).length;

const bullishNearSupportCount = filteredSignals.filter(
  (s) => trend200ConditionMatches(s, 'bullishNearSupport')
).length;

const bearishNearResistanceCount = filteredSignals.filter(
  (s) => trend200ConditionMatches(s, 'bearishNearResistance')
).length;

const bullishBreakupCount = filteredSignals.filter(
  (s) => trend200ConditionMatches(s, 'bullishBreakup')
).length;

const bearishBreakdownCount = filteredSignals.filter(
  (s) => trend200ConditionMatches(s, 'bearishBreakdown')
).length;

const bullishDojiAfterBreakoutCount = filteredSignals.filter(
  (s) => trend200ConditionMatches(s, 'bullishDojiAfterBreakout')
).length;

const bearishDojiAfterBreakoutCount = filteredSignals.filter(
  (s) => trend200ConditionMatches(s, 'bearishDojiAfterBreakout')
).length;

const bullishBreakoutCount = filteredSignals.filter(
  (s) => s.bullishBreakout === true
).length;

const bearishBreakoutCount = filteredSignals.filter(
  (s) => s.bearishBreakout === true
).length;

const noBreakoutCount = filteredSignals.filter(
  (s) => s.bullishBreakout === false && s.bearishBreakout === false
).length;

const breakoutFailureCount = filteredSignals.filter(
  (s) => s.breakoutFailure === true
).length;

const testedPrevHighCount = filteredSignals.filter(
  (s) => s.testedPrevHigh === true
).length;

const testedPrevLowCount = filteredSignals.filter(
  (s) => s.testedPrevLow === true
).length;

const bullishReversalCount = filteredSignals.filter(
  (s) => s.bullishReversal?.signal === true
).length;

const bearishReversalCount = filteredSignals.filter(
  (s) => s.bearishReversal?.signal === true
).length;

const bullishDivergenceCount = filteredSignals.filter(
  (s) => s.bullishDivergence?.divergence === true
).length;

const bearishDivergenceCount = filteredSignals.filter(
  (s) => s.bearishDivergence?.divergence === true
).length;

const prevCloseGreenCount = filteredSignals.filter(
  (s) => s.prevClosedGreen === true
).length;

const prevCloseRedCount = filteredSignals.filter(
  (s) => s.prevClosedRed === true
).length;

const oneDayTwoRedClosesCount = filteredSignals.filter(
  (s) => s.oneDayTwoPreviousRedCloses === true
).length;

const oneDayThreePointBearishDivergenceCount = filteredSignals.filter(
  (s) => s.oneDayThreePointBearishDivergence?.divergence === true
).length;

// For bullishSpike, check the .signal property inside the object
const bullishSpikeCount = filteredSignals.filter(
  (s) => s.bullishSpike?.signal === true
).length;

// For bearishCollapse, check the .signal property inside the object
const bearishCollapseCount = filteredSignals.filter(
  (s) => s.bearishCollapse?.signal === true
).length;

const ema14InsideResultsCount = filteredSignals.filter(
  (s) => s.ema14InsideResults?.some(r => r.inside)
).length;

// 🔹 Price Change Statistics
// 24H summary is intentionally independent of active table filters, matching
// the all-symbol Funding Rate Summary behavior.
const greenPriceChangeCount = signals.filter(
  (t) => Number.parseFloat(String(t.priceChangePercent ?? '')) > 0
).length;

const redPriceChangeCount = signals.filter(
  (t) => Number.parseFloat(String(t.priceChangePercent ?? '')) < 0
).length;

 const greenVolumeCount = filteredSignals.filter(
  (s) => s.highestVolumeColorPrev === 'green'
).length;

const redVolumeCount = filteredSignals.filter(
  (s) => s.highestVolumeColorPrev === 'red'
).length;

// Funding counts cover the complete active USDT-perpetual universe, not only
// coins whose technical-analysis batch has already reached the table.
const fundingRateUniverse = activeFuturesSymbols.length > 0
  ? activeFuturesSymbols
  : Object.keys(fundingRates);
const positiveFundingCount = fundingRateUniverse.filter(
  (symbol) => Number.isFinite(fundingRates[symbol]) && fundingRates[symbol] > 0
).length;
const negativeFundingCount = fundingRateUniverse.filter(
  (symbol) => Number.isFinite(fundingRates[symbol]) && fundingRates[symbol] < 0
).length;
const neutralFundingCount = fundingRateUniverse.filter(
  (symbol) => Number.isFinite(fundingRates[symbol]) && fundingRates[symbol] === 0
).length;

	const divergenceFromLevelCount = filteredSignals.filter(
  (s) => s.divergenceFromLevel === 'true'
).length;

	
return {
  bullishMainTrendCount,
  bearishMainTrendCount,
  bullishNearSupportCount,
  bearishNearResistanceCount,
  bullishBreakupCount,
  bearishBreakdownCount,
  bullishDojiAfterBreakoutCount,
  bearishDojiAfterBreakoutCount,
  bullishBreakoutCount,
  bearishBreakoutCount,
  noBreakoutCount,
  breakoutFailureCount,
  testedPrevHighCount,
  testedPrevLowCount,
  bullishReversalCount,
  bearishReversalCount,
  bullishDivergenceCount,
  bearishDivergenceCount,
  prevCloseGreenCount,
  prevCloseRedCount,
  oneDayTwoRedClosesCount,
  oneDayThreePointBearishDivergenceCount,
  bullishSpikeCount,
  bearishCollapseCount,
  ema14InsideResultsCount,
  greenPriceChangeCount,
  redPriceChangeCount,
  greenVolumeCount,
  redVolumeCount,
  fundingRateUniverse,
  positiveFundingCount,
  negativeFundingCount,
  neutralFundingCount,
  divergenceFromLevelCount
};
}, [filteredSignals, fundingRates, activeFuturesSymbols, signals]);

// Today PH breadth reuses the scanner's already-calculated values.
// It intentionally counts analyzed signal rows only: no extra Binance requests.
const todayPhBreadth = useMemo(() => {
  let bullish = 0;
  let bearish = 0;
  let unavailable = 0;

  for (const signal of signals) {
    const value = signal?.todayChangePercent;
    if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) {
      unavailable++;
      continue;
    }
    const change = Number(value);
    if (change > 0) bullish++;
    else if (change < 0) bearish++;
    else unavailable++;
  }

  const classified = bullish + bearish;
  return {
    bullish,
    bearish,
    unavailable,
    classified,
    net: bullish - bearish,
    bullishPercent: classified ? (bullish / classified) * 100 : null,
    bearishPercent: classified ? (bearish / classified) * 100 : null,
    analyzed: signals.length,
  };
}, [signals]);


type MarketBreadth = {
  winners: number;
  stable: number;
  losers: number;
  valid: number;
  bullishPercent: number | null;
  bearishPercent: number | null;
  participationPercent: number | null;
  imbalance: number | null;
  coveragePercent: number | null;
  isReliable: boolean;
  classification: string;
};

// Reuses the scanner's already-loaded Binance 24H ticker field. Invalid or
// missing values are excluded; no extra API request or candle download occurs.
function calculateMarketBreadth(items: any[], expectedUniverseSize = 0): MarketBreadth {
  let winners = 0;
  let stable = 0;
  let losers = 0;

  for (const item of items) {
    const raw = item?.priceChangePercent;
    const change = raw == null || raw === '' ? Number.NaN : Number(raw);
    if (!Number.isFinite(change)) continue;
    if (change >= 5) winners++;
    else if (change <= -5) losers++;
    else stable++;
  }

  const valid = winners + stable + losers;
  const bullishPercent = valid ? winners / valid * 100 : null;
  const bearishPercent = valid ? losers / valid * 100 : null;
  const participationPercent = valid ? (winners + losers) / valid * 100 : null;
  const imbalance = valid ? (winners - losers) / valid * 100 : null;
  const coveragePercent = expectedUniverseSize > 0
    ? Math.min(100, valid / expectedUniverseSize * 100)
    : null;
  // A breadth sample is not used as a market-wide vote until at least 80%
  // of the active USDT perpetual universe has valid 24H ticker data.
  const isReliable = coveragePercent !== null && coveragePercent >= 80;

  let classification = 'INSUFFICIENT DATA';
  if (valid > 0 && !isReliable) classification = 'PARTIAL SAMPLE';
  else if (valid > 0) {
    if ((participationPercent ?? 0) < 20) classification = 'LOW DIRECTIONAL PARTICIPATION';
    else if ((imbalance ?? 0) >= 20 && (participationPercent ?? 0) >= 35) classification = 'STRONG BULLISH BREADTH';
    else if ((imbalance ?? 0) >= 10) classification = 'BULLISH BREADTH';
    else if ((imbalance ?? 0) <= -20 && (participationPercent ?? 0) >= 35) classification = 'STRONG BEARISH BREADTH';
    else if ((imbalance ?? 0) <= -10) classification = 'BEARISH BREADTH';
    else classification = 'MIXED MARKET';
  }

  return { winners, stable, losers, valid, bullishPercent, bearishPercent, participationPercent, imbalance, coveragePercent, isReliable, classification };
}

// Breadth is a distinct market-wide component. It receives 20% of the
// directional percentage blend; the existing coin-level MSI retains 80%.
// The 24H change category was removed from coin MSI above to prevent duplication.
function incorporateMarketBreadth(msi: MSIResult, breadth: MarketBreadth): MSIResult {
  if (breadth.valid === 0 || !breadth.isReliable || msi.bullishPercent === null || msi.bearishPercent === null) return msi;

  const BREADTH_WEIGHT = 0.20;
  const COIN_MSI_WEIGHT = 1 - BREADTH_WEIGHT;
  const bullishPercent = msi.bullishPercent * COIN_MSI_WEIGHT
    + (breadth.bullishPercent ?? 0) * BREADTH_WEIGHT;
  const bearishPercent = msi.bearishPercent * COIN_MSI_WEIGHT
    + (breadth.bearishPercent ?? 0) * BREADTH_WEIGHT;
  const directionalTotal = bullishPercent + bearishPercent;
  const directionalAgreement = directionalTotal > 0 ? bullishPercent / directionalTotal * 100 : null;

  let classification: MSIResult['classification'] = 'INSUFFICIENT DATA';
  if (msi.eligibleCoins > 0 && directionalAgreement !== null) {
    const strongCoverage = msi.dataCoverage * MSI_CATEGORY_COUNT >= 8;
    if (strongCoverage && bullishPercent >= 60 && directionalAgreement >= 75) classification = 'STRONG BULLISH';
    else if (strongCoverage && bearishPercent >= 60 && directionalAgreement <= 25) classification = 'STRONG BEARISH';
    else if (bullishPercent >= 45 && directionalAgreement >= 60) classification = 'BULLISH';
    else if (bearishPercent >= 45 && directionalAgreement <= 40) classification = 'BEARISH';
    else classification = 'NEUTRAL';
  }

  return { ...msi, bullishPercent, bearishPercent, directionalAgreement, score: bullishPercent, classification };
}


// Market breadth is sourced from a dedicated all-symbol Binance ticker
// snapshot, not from progressively refreshed technical-analysis signal rows.
const marketBreadth = useMemo(
  () => calculateMarketBreadth(marketBreadthTickerSnapshot, activeFuturesSymbols.length),
  [marketBreadthTickerSnapshot, activeFuturesSymbols.length]
);

// Manual breadth refresh is independent of the scanner's candle/batch cycle.
// It fetches one all-symbol 24H ticker snapshot and publishes it atomically.
const refreshMarketBreadth = async () => {
  if (marketBreadthRefreshInFlightRef.current || activeFuturesSymbols.length === 0) return;
  marketBreadthRefreshInFlightRef.current = true;
  setIsRefreshingMarketBreadth(true);
  setMarketBreadthRefreshError(null);

  try {
    const response = await fetch('https://fapi.binance.com/fapi/v1/ticker/24hr', {
      cache: 'no-store'
    });
    if (!response.ok) {
      throw new Error(`Binance returned HTTP ${response.status}`);
    }

    const tickerRows = await response.json();
    if (!Array.isArray(tickerRows)) {
      throw new Error('Unexpected Binance 24H ticker response');
    }

    const activeSet = new Set(activeFuturesSymbols);
    const nextSnapshot: Array<{ symbol: string; priceChangePercent: string; quoteVolume: string }> = [];
    for (const ticker of tickerRows) {
      if (typeof ticker?.symbol !== 'string' || !activeSet.has(ticker.symbol)) continue;
      nextSnapshot.push({
        symbol: ticker.symbol,
        priceChangePercent: ticker.priceChangePercent,
        quoteVolume: ticker.quoteVolume
      });
    }

    if (nextSnapshot.length === 0) {
      throw new Error('No active USDT perpetual ticker data was returned');
    }

    const updatedAt = Date.now();
    setMarketBreadthTickerSnapshot(nextSnapshot);
    setMarketBreadthSnapshotUpdatedAt(updatedAt);
    setMarketBreadthSnapshotCycle(prev => prev + 1);
  } catch (error: any) {
    console.warn('Manual 24H market breadth refresh failed:', error);
    setMarketBreadthRefreshError(error?.message || 'Refresh failed. Please try again.');
  } finally {
    marketBreadthRefreshInFlightRef.current = false;
    setIsRefreshingMarketBreadth(false);
  }
};

type MarketBreadthDynamics = {
  bullishDelta: number | null;
  bearishDelta: number | null;
  stablePercent: number | null;
  directionalParticipationPercent: number | null;
  neutralizationDelta: number | null;
  directionalParticipationDelta: number | null;
  neutralizationPhase: string;
  momentum: string;
  btcChange: number | null;
  altImbalance: number | null;
  divergence: string;
  completedSnapshots: number;
};
const [marketBreadthSnapshotCycle, setMarketBreadthSnapshotCycle] = useState(0);
const [marketBreadthDynamics, setMarketBreadthDynamics] = useState<MarketBreadthDynamics>({
  bullishDelta: null,
  bearishDelta: null,
  stablePercent: null,
  directionalParticipationPercent: null,
  neutralizationDelta: null,
  directionalParticipationDelta: null,
  neutralizationPhase: 'WAITING FOR FULL-MARKET TICKER SNAPSHOT',
  momentum: 'WAITING FOR FULL-MARKET TICKER SNAPSHOT',
  btcChange: null,
  altImbalance: null,
  divergence: 'WAITING FOR DATA',
  completedSnapshots: 0
});
const previousCompletedBreadthRef = useRef<MarketBreadth | null>(null);
const lastProcessedBreadthSnapshotCycleRef = useRef(0);

// Momentum is compared only after a successful all-symbol 24H ticker refresh,
// not after individual technical-analysis batches.
useEffect(() => {
  if (marketBreadthSnapshotCycle <= lastProcessedBreadthSnapshotCycleRef.current) return;
  lastProcessedBreadthSnapshotCycleRef.current = marketBreadthSnapshotCycle;

  if (!marketBreadth.isReliable || marketBreadth.bullishPercent === null || marketBreadth.bearishPercent === null) {
    setMarketBreadthDynamics({
      bullishDelta: null,
      bearishDelta: null,
      stablePercent: null,
      directionalParticipationPercent: null,
      neutralizationDelta: null,
      directionalParticipationDelta: null,
      neutralizationPhase: 'INSUFFICIENT FULL-MARKET TICKER COVERAGE',
      momentum: 'INSUFFICIENT FULL-MARKET TICKER COVERAGE',
      btcChange: null,
      altImbalance: null,
      divergence: 'INSUFFICIENT DATA',
      completedSnapshots: marketBreadthSnapshotCycle
    });
    previousCompletedBreadthRef.current = null;
    return;
  }

  const previous = previousCompletedBreadthRef.current;
  const bullishDelta = previous?.bullishPercent == null ? null : marketBreadth.bullishPercent - previous.bullishPercent;
  const bearishDelta = previous?.bearishPercent == null ? null : marketBreadth.bearishPercent - previous.bearishPercent;
  const imbalanceDelta = previous?.imbalance == null || marketBreadth.imbalance == null
    ? null
    : marketBreadth.imbalance - previous.imbalance;
  const stablePercent = marketBreadth.valid > 0
    ? marketBreadth.stable / marketBreadth.valid * 100
    : null;
  const previousStablePercent = previous && previous.valid > 0
    ? previous.stable / previous.valid * 100
    : null;
  const neutralizationDelta = stablePercent === null || previousStablePercent === null
    ? null
    : stablePercent - previousStablePercent;
  const directionalParticipationPercent = marketBreadth.participationPercent;
  const directionalParticipationDelta = directionalParticipationPercent === null || previous?.participationPercent == null
    ? null
    : directionalParticipationPercent - previous.participationPercent;

  let neutralizationPhase = 'BASELINE — WAITING FOR NEXT FULL-MARKET TICKER SNAPSHOT';
  if (neutralizationDelta !== null && directionalParticipationDelta !== null) {
    if (neutralizationDelta >= 2 && directionalParticipationDelta <= -2) {
      neutralizationPhase = 'MARKET COMPRESSION — NEUTRALIZATION RISING';
    } else if (neutralizationDelta <= -2 && directionalParticipationDelta >= 2) {
      if (imbalanceDelta !== null && imbalanceDelta >= 2) neutralizationPhase = 'BULLISH DIRECTIONAL EXPANSION';
      else if (imbalanceDelta !== null && imbalanceDelta <= -2) neutralizationPhase = 'BEARISH DIRECTIONAL EXPANSION';
      else neutralizationPhase = 'DIRECTIONAL EXPANSION — DIRECTION NOT CLEAR';
    } else if (neutralizationDelta >= 2) {
      neutralizationPhase = 'NEUTRALIZATION RISING';
    } else if (neutralizationDelta <= -2) {
      neutralizationPhase = 'NEUTRALIZATION FALLING';
    } else {
      neutralizationPhase = 'NEUTRALIZATION STABLE';
    }
  }

  let momentum = 'BASELINE — WAITING FOR NEXT FULL-MARKET TICKER SNAPSHOT';
  if (imbalanceDelta !== null) {
    if (imbalanceDelta >= 2) momentum = 'BULLISH BREADTH IMPROVING';
    else if (imbalanceDelta <= -2) momentum = 'BEARISH BREADTH IMPROVING';
    else momentum = 'BREADTH MOMENTUM STABLE';
  }

  let validBtcChange: number | null = null;
  let altWinners = 0;
  let altStable = 0;
  let altLosers = 0;
  for (const item of marketBreadthTickerSnapshot) {
    const symbol = String(item?.symbol ?? '').toUpperCase();
    const raw = item?.priceChangePercent;
    const change = raw == null || raw === '' ? Number.NaN : Number(raw);
    if (symbol === 'BTCUSDT') {
      validBtcChange = Number.isFinite(change) ? change : null;
      continue;
    }
    if (!Number.isFinite(change)) continue;
    if (change >= 5) altWinners++;
    else if (change <= -5) altLosers++;
    else altStable++;
  }
  const altValid = altWinners + altStable + altLosers;
  const altExpected = Math.max(0, activeFuturesSymbols.length - (activeFuturesSymbols.includes('BTCUSDT') ? 1 : 0));
  const altCoverage = altExpected > 0 ? altValid / altExpected * 100 : 0;
  const altImbalance = altValid > 0 && altCoverage >= 80
    ? (altWinners - altLosers) / altValid * 100
    : null;

  let divergence = 'NO CLEAR BTC / ALT DIVERGENCE';
  if (validBtcChange !== null && altImbalance !== null) {
    if (validBtcChange >= 1 && altImbalance <= -10) divergence = 'BTC UP, ALTCOIN BREADTH WEAK';
    else if (validBtcChange <= -1 && altImbalance >= 10) divergence = 'BTC DOWN, ALTCOIN BREADTH STRONG';
    else if (validBtcChange >= 1 && altImbalance >= 10) divergence = 'BTC AND ALTCOINS CONFIRMING UP';
    else if (validBtcChange <= -1 && altImbalance <= -10) divergence = 'BTC AND ALTCOINS CONFIRMING DOWN';
  } else {
    divergence = 'INSUFFICIENT BTC / ALT COVERAGE';
  }

  setMarketBreadthDynamics({
    bullishDelta,
    bearishDelta,
    stablePercent,
    directionalParticipationPercent,
    neutralizationDelta,
    directionalParticipationDelta,
    neutralizationPhase,
    momentum,
    btcChange: validBtcChange,
    altImbalance,
    divergence,
    completedSnapshots: marketBreadthSnapshotCycle
  });
  previousCompletedBreadthRef.current = marketBreadth;
}, [marketBreadthSnapshotCycle, marketBreadth, marketBreadthTickerSnapshot, activeFuturesSymbols]);

// Compute MSI exactly once per analyzed coin per signal snapshot. Both the
// market aggregate and row cells reuse this same result map.
const msiSnapshot = useMemo(() => {
  const results = Array.from(coinMsiBySymbol.values());
  return {
    bySymbol: coinMsiBySymbol,
    overall: incorporateMarketBreadth(aggregateMSIResults(results), marketBreadth)
  };
}, [coinMsiBySymbol, marketBreadth]);
const overallMarketMSI = msiSnapshot.overall;

// Market-bias transition monitor. It observes already-computed MSI snapshots;
// it does not fetch data, recalculate indicators, or override coin-level bias.
type MarketTransitionState = {
  label: string;
  detail: string;
  previousClassification: string;
  currentClassification: string;
  bullishDelta: number | null;
  bearishDelta: number | null;
  consecutiveUpdates: number;
  elapsedMs: number;
  isWarning: boolean;
};
const [marketTransition, setMarketTransition] = useState<MarketTransitionState>({
  label: 'BASELINE — WAITING FOR NEXT SNAPSHOT',
  detail: 'The first valid MSI snapshot establishes the baseline. Transition detection begins after the next scanner update.',
  previousClassification: '—',
  currentClassification: overallMarketMSI.classification,
  bullishDelta: null,
  bearishDelta: null,
  consecutiveUpdates: 0,
  elapsedMs: 0,
  isWarning: false
});
const previousMarketMSIRef = useRef<MSIResult | null>(null);
const transitionCandidateRef = useRef<{ key: string; count: number; startedAt: number }>({ key: '', count: 0, startedAt: 0 });
const formatTransitionElapsed = (elapsedMs: number) => {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
};

useEffect(() => {
  const current = overallMarketMSI;
  const previous = previousMarketMSIRef.current;

  if (
    current.classification === 'INSUFFICIENT DATA' ||
    current.bullishPercent === null ||
    current.bearishPercent === null ||
    current.eligibleCoins < 1
  ) {
    transitionCandidateRef.current = { key: '', count: 0, startedAt: 0 };
    setMarketTransition({
      label: 'INSUFFICIENT DATA',
      detail: 'Not enough eligible coin data to evaluate market-bias transitions.',
      previousClassification: previous?.classification ?? '—',
      currentClassification: current.classification,
      bullishDelta: null,
      bearishDelta: null,
      consecutiveUpdates: 0,
      elapsedMs: 0,
      isWarning: false
    });
    previousMarketMSIRef.current = current;
    return;
  }

  if (
    !previous ||
    previous.bullishPercent === null ||
    previous.bearishPercent === null ||
    previous.classification === 'INSUFFICIENT DATA'
  ) {
    previousMarketMSIRef.current = current;
    setMarketTransition({
      label: 'BASELINE ESTABLISHED',
      detail: 'Waiting for another completed scanner snapshot to detect whether sentiment is strengthening or weakening.',
      previousClassification: previous?.classification ?? '—',
      currentClassification: current.classification,
      bullishDelta: null,
      bearishDelta: null,
      consecutiveUpdates: 0,
      elapsedMs: 0,
      isWarning: false
    });
    return;
  }

  const bullishDelta = current.bullishPercent - previous.bullishPercent;
  const bearishDelta = current.bearishPercent - previous.bearishPercent;
  const previousWasBullish = previous.classification.includes('BULLISH');
  const previousWasBearish = previous.classification.includes('BEARISH');
  const currentlyBullish = current.classification.includes('BULLISH');
  const currentlyBearish = current.classification.includes('BEARISH');

  let candidateKey = '';
  let earlyLabel = '';
  let detail = '';

  if (currentlyBearish) {
    candidateKey = 'BEARISH_CONFIRMED';
    earlyLabel = 'BEARISH REGIME';
    detail = 'Overall MSI now meets the bearish classification thresholds. This is a regime classification, not merely an early warning.';
  } else if (currentlyBullish) {
    candidateKey = 'BULLISH_CONFIRMED';
    earlyLabel = 'BULLISH REGIME';
    detail = 'Overall MSI now meets the bullish classification thresholds. This is a regime classification, not merely an early warning.';
  } else if ((previousWasBullish || current.bullishPercent >= 40) && (bullishDelta <= -3 || bearishDelta >= 3)) {
    candidateKey = 'BEARISH_TRANSITION';
    earlyLabel = 'BULLISH WEAKENING → BEARISH TRANSITION';
    detail = 'Bullish share is falling or bearish share is rising by at least 3 percentage points versus the previous scanner snapshot. Bearish bias is not confirmed yet.';
  } else if ((previousWasBearish || current.bearishPercent >= 40) && (bullishDelta >= 3 || bearishDelta <= -3)) {
    candidateKey = 'BULLISH_TRANSITION';
    earlyLabel = 'BEARISH WEAKENING → BULLISH RECOVERY';
    detail = 'Bearish share is falling or bullish share is rising by at least 3 percentage points versus the previous scanner snapshot. Bullish bias is not confirmed yet.';
  } else if (current.bearishPercent > current.bullishPercent && (previousWasBullish || bullishDelta < 0 || bearishDelta > 0)) {
    candidateKey = 'BEARISH_PRESSURE';
    earlyLabel = 'BEARISH PRESSURE BUILDING';
    detail = 'Bearish sentiment currently exceeds bullish sentiment, but the full bearish MSI classification requirements have not been met.';
  } else if (current.bullishPercent > current.bearishPercent && (previousWasBearish || bullishDelta > 0 || bearishDelta < 0)) {
    candidateKey = 'BULLISH_PRESSURE';
    earlyLabel = 'BULLISH PRESSURE BUILDING';
    detail = 'Bullish sentiment currently exceeds bearish sentiment, but the full bullish MSI classification requirements have not been met.';
  }

  if (candidateKey) {
    const prior = transitionCandidateRef.current;
    const sameCandidate = prior.key === candidateKey;
    const count = sameCandidate ? prior.count + 1 : 1;
    const startedAt = sameCandidate && prior.startedAt > 0 ? prior.startedAt : Date.now();
    const elapsedMs = Math.max(0, Date.now() - startedAt);
    transitionCandidateRef.current = { key: candidateKey, count, startedAt };

    if (candidateKey.endsWith('_CONFIRMED')) {
      earlyLabel = candidateKey === 'BEARISH_CONFIRMED' ? 'BEARISH CONFIRMED' : 'BULLISH CONFIRMED';
    } else if (count === 1) {
      earlyLabel = `EARLY WARNING: ${earlyLabel}`;
    } else if (count === 2) {
      earlyLabel = `TRANSITION DEVELOPING: ${earlyLabel}`;
    } else {
      earlyLabel = `TRANSITION PERSISTING (${count} UPDATES): ${earlyLabel}`;
    }

    setMarketTransition({
      label: earlyLabel,
      detail,
      previousClassification: previous.classification,
      currentClassification: current.classification,
      bullishDelta,
      bearishDelta,
      consecutiveUpdates: count,
      elapsedMs,
      isWarning: !candidateKey.endsWith('_CONFIRMED')
    });
  } else {
    transitionCandidateRef.current = { key: '', count: 0, startedAt: 0 };
    setMarketTransition({
      label: 'NO CLEAR TRANSITION',
      detail: 'Current sentiment changes do not meet the transition-warning threshold. Continue monitoring the next scanner snapshots.',
      previousClassification: previous.classification,
      currentClassification: current.classification,
      bullishDelta,
      bearishDelta,
      consecutiveUpdates: 0,
      elapsedMs: 0,
      isWarning: false
    });
  }

  previousMarketMSIRef.current = current;
}, [overallMarketMSI]);


// Multi-timeframe market transition monitor. Reuses each coin's existing
// multiTimeframeAlignment values; no additional candle/API requests are made.
type TimeframeMarketState = {
  timeframe: string;
  bullishPercent: number | null;
  bearishPercent: number | null;
  bullishCount: number;
  bearishCount: number;
  availableCoins: number;
  classification: string;
  rsiStrength: string;
};
const timeframeMarketSnapshot = useMemo(() => {
  const timeframes = ['15m', '2h', '4h', '1d'];
  const result: Record<string, TimeframeMarketState> = {};
  for (const timeframe of timeframes) {
    let bullishCount = 0;
    let bearishCount = 0;
    let strengthening = 0;
    let weakening = 0;
    for (const signal of signals as any[]) {
      const item = signal?.multiTimeframeAlignment?.[timeframe];
      const trend = String(item?.mainTrend ?? '').toLowerCase();
      if (trend === 'bullish') bullishCount++;
      else if (trend === 'bearish') bearishCount++;
      const rsiStatus = String(item?.rsi14Change?.status ?? '').toUpperCase();
      if (rsiStatus === 'STRENGTHENING') strengthening++;
      else if (rsiStatus === 'WEAKENING') weakening++;
    }
    const availableCoins = bullishCount + bearishCount;
    const bullishPercent = availableCoins ? bullishCount / availableCoins * 100 : null;
    const bearishPercent = availableCoins ? bearishCount / availableCoins * 100 : null;
    let classification = 'INSUFFICIENT DATA';
    if (availableCoins >= 3) {
      if (bullishPercent! >= 55) classification = 'BULLISH';
      else if (bearishPercent! >= 55) classification = 'BEARISH';
      else classification = 'MIXED';
    }
    result[timeframe] = {
      timeframe, bullishPercent, bearishPercent, bullishCount, bearishCount,
      availableCoins, classification,
      rsiStrength: strengthening > weakening ? 'RSI STRENGTHENING'
        : weakening > strengthening ? 'RSI WEAKENING' : 'RSI MIXED'
    };
  }
  return result;
}, [signals]);

type TimeframeTransitionRow = TimeframeMarketState & {
  previousClassification: string;
  change: string;
  bullishDelta: number | null;
  bearishDelta: number | null;
};
const [timeframeTransitions, setTimeframeTransitions] = useState<TimeframeTransitionRow[]>([]);
const previousTimeframeSnapshotRef = useRef<Record<string, TimeframeMarketState> | null>(null);
const [analysisScanCycle, setAnalysisScanCycle] = useState(0);
const lastProcessedTimeframeCycleRef = useRef(0);

useEffect(() => {
  if (analysisScanCycle <= lastProcessedTimeframeCycleRef.current) return;
  lastProcessedTimeframeCycleRef.current = analysisScanCycle;
  const previous = previousTimeframeSnapshotRef.current;
  const rows = ['15m', '2h', '4h', '1d'].map((timeframe) => {
    const current = timeframeMarketSnapshot[timeframe];
    const prior = previous?.[timeframe];
    const bullishDelta = prior?.bullishPercent != null && current.bullishPercent != null
      ? current.bullishPercent - prior.bullishPercent : null;
    const bearishDelta = prior?.bearishPercent != null && current.bearishPercent != null
      ? current.bearishPercent - prior.bearishPercent : null;
    let change = 'BASELINE — WAITING FOR NEXT SNAPSHOT';
    if (prior && current.classification !== 'INSUFFICIENT DATA') {
      if (prior.classification !== current.classification &&
          (current.classification === 'BULLISH' || current.classification === 'BEARISH')) {
        change = `${current.classification} REGIME SHIFT`;
      } else if ((bullishDelta ?? 0) <= -3 || (bearishDelta ?? 0) >= 3) {
        change = 'BEARISH PRESSURE INCREASING';
      } else if ((bullishDelta ?? 0) >= 3 || (bearishDelta ?? 0) <= -3) {
        change = 'BULLISH PRESSURE INCREASING';
      } else {
        change = 'NO SIGNIFICANT SHIFT';
      }
    }
    return {
      ...current,
      previousClassification: prior?.classification ?? '—',
      change,
      bullishDelta,
      bearishDelta
    };
  });
  setTimeframeTransitions(rows);
  previousTimeframeSnapshotRef.current = timeframeMarketSnapshot;
}, [timeframeMarketSnapshot, analysisScanCycle]);

// Always render four timeframe cards immediately. Transition deltas are only
// promoted after a complete scan cycle; before then, show the current available
// breadth as a clearly labelled live baseline instead of an empty panel.
const timeframeTransitionDisplayRows = useMemo(() => {
  if (timeframeTransitions.length) return timeframeTransitions;
  return ['15m', '2h', '4h', '1d'].map((timeframe) => ({
    ...timeframeMarketSnapshot[timeframe],
    previousClassification: '—',
    change: timeframeMarketSnapshot[timeframe]?.availableCoins
      ? 'COLLECTING FIRST COMPLETE SCAN'
      : 'WAITING FOR TIMEFRAME DATA',
    bullishDelta: null,
    bearishDelta: null
  }));
}, [timeframeTransitions, timeframeMarketSnapshot]);


// Dashboard counts intentionally use the complete analyzed signal set,
// independently of the table filters and pagination.
const foundationCounts = useMemo(() => signals.reduce((counts: any, signal: any) => {
  const condition = getFoundationMarketCondition(signal);
  const breakout = getFoundationBreakoutStatus(signal);
  if (condition.includes('BULLISH')) counts.bullish++;
  if (condition.includes('BEARISH')) counts.bearish++;
  if (condition === 'BULLISH RECOVERY') counts.recovery++;
  if (condition === 'BEARISH PULLBACK') counts.pullback++;
  if (breakout === 'NO BREAKOUT') counts.noBreakout++;
  return counts;
}, { bullish: 0, bearish: 0, recovery: 0, pullback: 0, noBreakout: 0 }),
[signals]);

const signalCounts = useMemo(() => {
  const counts = {
    maxZonePump: 0,
    maxZoneDump: 0,
    upperMiddleZonePump: 0,
    upperMiddleZoneDump: 0,
    balanceZonePump: 0,
    lowerMiddleZonePump: 0,
    lowerMiddleZoneDump: 0,
    balanceZoneDump: 0,
    lowestZonePump: 0,
    lowestZoneDump: 0,
    pumpNoStrong: 0,
    dumpNoStrong: 0,
    accumulationConfirmed: 0,
    accumulationStrong: 0,
    accumulationEarly15m: 0,
    accumulationMultiTimeframe: 0,
  };

  signals.forEach((s: any) => {
    const signal = getSignal(s)?.trim().toUpperCase();
    const weakPumpDump = getWeakPumpDumpCategory(s);
    if (weakPumpDump === 'PUMP - NO STRONG SIGNAL') counts.pumpNoStrong++;
    if (weakPumpDump === 'DUMP - NO STRONG SIGNAL') counts.dumpNoStrong++;

    const acc = s.accumulation;
    if (acc?.available === true && acc.isAccum === true) {
      counts.accumulationConfirmed++;
      if (Number.isFinite(Number(acc.confidence)) && Number(acc.confidence) >= 75) counts.accumulationStrong++;
    }
    if (acc?.available === true && acc.timeframes?.['15m']?.isAccum === true) counts.accumulationEarly15m++;
    if (acc?.available === true && getAccumulationTimeframeCount(acc) >= 2) counts.accumulationMultiTimeframe++;

    switch (signal) {
      case 'MAX ZONE PUMP':
        counts.maxZonePump++;
        break;
      case 'MAX ZONE DUMP':
        counts.maxZoneDump++;
        break;
      case 'UPPER-MIDDLE ZONE PUMP':
        counts.upperMiddleZonePump++;
        break;
      case 'UPPER-MIDDLE ZONE DUMP':
        counts.upperMiddleZoneDump++;
        break;
      case 'BALANCE ZONE PUMP':
        counts.balanceZonePump++;
        break;
      case 'LOWER-MIDDLE ZONE PUMP':
        counts.lowerMiddleZonePump++;
        break;
      case 'LOWER-MIDDLE ZONE DUMP':
        counts.lowerMiddleZoneDump++;
        break;
      case 'BALANCE ZONE DUMP':
        counts.balanceZoneDump++;
        break;
      case 'LOWEST ZONE PUMP':
        counts.lowestZonePump++;
        break;
      case 'LOWEST ZONE DUMP':
        counts.lowestZoneDump++;
        break;
    }
  });

  return counts;
}, [signals]);
	
  useEffect(() => {
    let isMounted = true;
    // Abort in-flight Binance requests when the timeframe changes or the page unmounts.
    // This prevents stale scan work from continuing in the background.
    const scannerAbortController = new AbortController();

    // The scanner is intentionally started in the background. The React UI
    // must never wait for exchangeInfo or the first analysis batch to render.
    setLoading(false);
    setScannerStatus('starting');
    setScannerProgress({ completed: 0, total: 0 });
    setScannerCurrentSymbols([]);
    setLastScannerBatchAt(null);
    setIsRefreshingScanner(false);
    manualScannerRefreshRequestedRef.current = false;
    manualScannerRefreshInProgressRef.current = false;
    setNextScanAt(null);
    setMarketBreadthTickerSnapshot([]);
    setMarketBreadthSnapshotUpdatedAt(null);
    previousCompletedBreadthRef.current = null;
    previousTimeframeSnapshotRef.current = null;
    setTimeframeTransitions([]);
    setMarketBreadthDynamics({
      bullishDelta: null,
      bearishDelta: null,
      stablePercent: null,
      directionalParticipationPercent: null,
      neutralizationDelta: null,
      directionalParticipationDelta: null,
      neutralizationPhase: 'WAITING FOR FULL-MARKET TICKER SNAPSHOT',
      momentum: 'WAITING FOR FULL-MARKET TICKER SNAPSHOT',
      btcChange: null,
      altImbalance: null,
      divergence: 'WAITING FOR DATA',
      completedSnapshots: lastProcessedBreadthSnapshotCycleRef.current
    });

    // Binance-safe throughput optimization:
    // - 30 symbols are analysed per scan cycle so the full market populates sooner
    //   and each symbol is revisited sooner.
    // - 4 symbols run concurrently to improve initial and recurring scan throughput.
    // - Adaptive request-weight checks and 429/418 backoff remain active.
    // - Waves remain spaced and the self-scheduling loop prevents overlapping cycles.
    // - 1M candles remain cached for 5 minutes because monthly analysis uses completed months.
    const BATCH_SIZE = 30;
    const MAX_CONCURRENT = 4;
    const WAVE_DELAY_MS = 500; // Faster normal pacing between request waves
    const BETWEEN_CYCLE_DELAY_MS = 750; // Shorter pause before the next scan batch
    const MAX_RETRIES = 3;
    const RATE_LIMIT_WEIGHT = 2400;
    const RATE_LIMIT_SOFT_CAP = 0.65;
    let currentIndex = 0;
    let symbols: string[] = [];
    let lastUsedWeight1m = 0;
    let ratePauseUntil = 0;
    let lastFundingRefreshAt = 0;
    const FUNDING_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
    // One all-symbol ticker request replaces one 24H ticker request per coin.
    // Refresh every 60 seconds; technical analysis reuses this in-memory map.
    let ticker24hBySymbol: Record<string, any> = {};
    let lastTickerRefreshAt = 0;
    const TICKER_REFRESH_INTERVAL_MS = 60 * 1000;

    const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

    const getRetryAfterMs = (response: Response, fallbackMs: number) => {
      const retryAfter = response.headers.get('Retry-After');
      const seconds = retryAfter ? Number(retryAfter) : NaN;
      return Number.isFinite(seconds) && seconds > 0
        ? Math.ceil(seconds * 1000)
        : fallbackMs;
    };

    const safeFetchJson = async <T = any>(url: string, label = 'Binance request'): Promise<T> => {
      let attempt = 0;

      while (attempt <= MAX_RETRIES) {
        if (!isMounted) throw new Error('Scanner stopped');

        const now = Date.now();
        if (ratePauseUntil > now) {
          await delay(ratePauseUntil - now);
        }

        try {
          const response = await fetch(url, { signal: scannerAbortController.signal });

          const usedWeightHeader =
            response.headers.get('X-MBX-USED-WEIGHT-1M') ||
            response.headers.get('x-mbx-used-weight-1m');

          const usedWeight = Number(usedWeightHeader);
          if (Number.isFinite(usedWeight)) {
            lastUsedWeight1m = usedWeight;
          }

          if (response.ok) {
            if (isMounted) setScannerStatus('scanning');
            return await response.json() as T;
          }

          if (response.status === 429 || response.status === 418) {
            const exponential = Math.min(30_000, 1000 * Math.pow(2, attempt));
            const retryMs = getRetryAfterMs(response, exponential);
            ratePauseUntil = Math.max(ratePauseUntil, Date.now() + retryMs);

            setScannerStatus('rate-limited');
            console.warn(
              `⚠️ ${label}: HTTP ${response.status}. Backing off ${Math.ceil(retryMs / 1000)}s.`
            );

            attempt++;
            if (attempt > MAX_RETRIES) {
              throw new Error(`${label} rate limited (${response.status})`);
            }

            await delay(retryMs);
            continue;
          }

          const body = await response.text().catch(() => '');
          throw new Error(`${label} HTTP ${response.status}${body ? `: ${body.slice(0, 180)}` : ''}`);
        } catch (err: any) {
          if (err?.name === 'AbortError' || err?.message === 'Scanner stopped') {
            throw err;
          }

          attempt++;
          if (attempt > MAX_RETRIES) throw err;

          const retryMs = Math.min(10_000, 750 * Math.pow(2, attempt - 1));
          await delay(retryMs);
        }
      }

      throw new Error(`${label} failed`);
    };

    // Timeframe-aware cache: keep the selected/live 15m data fresh, while
    // reusing slower higher-timeframe context across nearby scan cycles.
    // EUP's 1h/4h structure and relative-volume checks use COMPLETED candles,
    // so a short cache does not change their completed-candle signal semantics.
    const klineCache = new Map<string, { expiresAt: number; raw: any[] }>();
    const KLINE_CACHE_TTL_BY_INTERVAL: Record<string, number> = {
      '15m': 5_000,
      '1h': 60_000,
      '2h': 15_000,
      '4h': 30_000,
      // Daily structure is based on completed 1D candles; refresh the candle
      // snapshot every 5 minutes rather than downloading it again on every scan pass.
      '1d': 5 * 60 * 1000,
      '1M': 5 * 60 * 1000,
    };
    const fetchKlines = async (symbol: string, interval: string, label: string, limit = 500) => {
      const cacheKey = `${symbol}:${interval}:${limit}`;
      const now = Date.now();
      const cached = klineCache.get(cacheKey);
      if (cached && cached.expiresAt > now) return cached.raw;
      if (cached) klineCache.delete(cacheKey);

      const raw = await safeFetchJson<any[]>(
        `https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`,
        label
      );
      const ttl = KLINE_CACHE_TTL_BY_INTERVAL[interval] ?? 5_000;
      klineCache.set(cacheKey, { raw, expiresAt: Date.now() + ttl });

      // Prevent expired entries for symbols no longer near the scan cursor from
      // accumulating indefinitely during long-running browser sessions.
      if (klineCache.size > 1200) {
        const pruneAt = Date.now();
        klineCache.forEach((entry, key) => {
          if (entry.expiresAt <= pruneAt) klineCache.delete(key);
        });
        while (klineCache.size > 1600) {
          const oldestKey = klineCache.keys().next().value;
          if (oldestKey === undefined) break;
          klineCache.delete(oldestKey);
        }
      }
      return raw;
    };

    // Define available timeframes
const timeframes = ['15m', '2h', '4h', '1d', '1M'] as const;

// Derive Timeframe type from the array
type Timeframe = typeof timeframes[number];

type Candle = {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  closeTime: number;
  rsi?: number;
  volumeColor?: 'green' | 'red' | 'neutral';
};

// === EMA70/EMA200 session crossover — strict 08:00 PH -> 08:00 PH ===
// Only crosses that occur inside the CURRENT 08:00–08:00 PH session count.
// The first 08:00 candle may cross using the immediately preceding 07:45
// candle as its comparison candle. If no cross occurs in the session, result is NO.
function detectLatestEMA70200SessionCross(
  candles: Array<{ timestamp: number }>,
  ema70: number[],
  ema200: number[],
  sessionStart: number,
  sessionEnd: number
) {
  let latest: {
    direction: 'bullish' | 'bearish' | 'none';
    timestamp: number | null;
    candleIndex: number | null;
  } = { direction: 'none', timestamp: null, candleIndex: null };

  for (let i = 1; i < candles.length; i++) {
    const ts = candles[i]?.timestamp;
    if (!Number.isFinite(ts) || ts < sessionStart || ts >= sessionEnd) continue;

    const prev70 = ema70[i - 1];
    const prev200 = ema200[i - 1];
    const curr70 = ema70[i];
    const curr200 = ema200[i];

    if (![prev70, prev200, curr70, curr200].every(Number.isFinite)) continue;

    if (prev70 <= prev200 && curr70 > curr200) {
      latest = { direction: 'bullish', timestamp: ts, candleIndex: i };
    } else if (prev70 >= prev200 && curr70 < curr200) {
      latest = { direction: 'bearish', timestamp: ts, candleIndex: i };
    }
  }

  return latest;
}

// Unified getSessions function
const getSessions = (timeframe?: Timeframe) => {
  const now = new Date();

  if (timeframe === '1M') {
    // Binance 1M candles are calendar-month candles keyed to UTC month starts.
    // Monthly analysis uses completed monthly candles; lower timeframes retain
    // the existing Philippine 08:00–08:00 session behavior unchanged.
    const year = now.getUTCFullYear();
    const month = now.getUTCMonth();
    const sessionStart = Date.UTC(year, month, 1);
    const sessionEnd = Date.UTC(year, month + 1, 1);
    const prevSessionStart = Date.UTC(year, month - 1, 1);
    const prevSessionEnd = sessionStart;
    return { sessionStart, sessionEnd, prevSessionStart, prevSessionEnd };
  }

  if (!timeframe || timeframe === '1d') {
    // Exact daily trading session: 08:00 PH -> 08:00 PH next day.
    // Binance timestamps are UTC, so PH (UTC+8) is converted to UTC.
    // sessionEnd is EXCLUSIVE: the 07:45 candle is the final 15m candle;
    // the next 08:00 candle starts the next session.
    const year = now.getUTCFullYear();
    const month = now.getUTCMonth();
    const date = now.getUTCDate();

    const getPHMillis = (y: number, m: number, d: number, hPH: number, min: number) =>
      Date.UTC(y, m, d, hPH - 8, min);

    const today8AM_UTC = getPHMillis(year, month, date, 8, 0);

    let sessionStart: number;
    let sessionEnd: number;

    if (now.getTime() >= today8AM_UTC) {
      sessionStart = today8AM_UTC;
      sessionEnd = getPHMillis(year, month, date + 1, 8, 0);
    } else {
      sessionStart = getPHMillis(year, month, date - 1, 8, 0);
      sessionEnd = today8AM_UTC;
    }

    const prevSessionStart = sessionStart - 24 * 60 * 60 * 1000;
    const prevSessionEnd = sessionStart;

    return { sessionStart, sessionEnd, prevSessionStart, prevSessionEnd };
  } else {
    // Generic timeframe sessions (15m, 4h)
    const nowMillis = now.getTime();
    const MILLISECONDS: Record<Exclude<Timeframe, '1d' | '1M'>, number> = {
      '15m': 15 * 60 * 1000,
      '2h': 2 * 60 * 60 * 1000,
      '4h': 4 * 60 * 60 * 1000,
    };

    const tfMillis = MILLISECONDS[timeframe];
    const sessionStart = Math.floor(nowMillis / tfMillis) * tfMillis;
    const sessionEnd = sessionStart + tfMillis;
    const prevSessionStart = sessionStart - tfMillis;
    const prevSessionEnd = sessionStart;

    return { sessionStart, sessionEnd, prevSessionStart, prevSessionEnd };
  }
};

    const fetchAndAnalyze = async (symbol: string, interval: string) => {
  try {
    const raw = await fetchKlines(symbol, interval, `${symbol} klines`);
    let ticker24h = ticker24hBySymbol[symbol];

    // Fallback is only used when the all-symbol snapshot does not contain
    // this contract (for example, a newly listed symbol during refresh).
    if (!ticker24h) {
      ticker24h = await safeFetchJson<any>(
        `https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${symbol}`,
        `${symbol} 24h ticker fallback`
      );
      if (ticker24h && typeof ticker24h.symbol === 'string') {
        ticker24hBySymbol[symbol] = ticker24h;
      }
    }

        const candles: Candle[] = raw.map((c: any) => ({
          timestamp: +c[0],
          open: +c[1],
          high: +c[2],
          low: +c[3],
          close: +c[4],
          volume: +c[5],
          closeTime: +c[6],
        }));

const closes = candles.map(c => c.close);
const highs = candles.map(c => c.high);
const lows = candles.map(c => c.low);
const volumes = candles.map(c => c.volume); // ✅ Add volume here	      
const opens = candles.map(c => c.open);

	      
const ema14 = calculateEMA(closes, 14);
const ema50 = calculateEMA(closes, 50);
const ema70 = calculateEMA(closes, 70);
const ema100 = calculateEMA(closes, 100);
const ema200 = calculateEMA(closes, 200);
const rsi14 = calculateRSI(closes, 14);
      	      
candles.forEach((c, i) => {
  c.rsi = rsi14[i];
  
  // Add volume color based on candle body
  c.volumeColor =
    c.close > c.open
      ? 'green'
      : c.close < c.open
      ? 'red'
      : 'neutral';
  
  // Volume is already assumed to be present as c.volume
});

    const currentPrice = parseFloat(ticker24h.lastPrice);
    const price24hAgo = parseFloat(ticker24h.openPrice);
    const priceChangePercent = parseFloat(ticker24h.priceChangePercent);

// PH calendar-day performance, calculated from the first loaded candle at or
// after Manila midnight. Do not substitute rolling 24H data when unavailable.
const nowForDaily = Date.now();
const PH_OFFSET_MS = 8 * 60 * 60 * 1000;
const phDayStart = Math.floor((nowForDaily + PH_OFFSET_MS) / 86400000) * 86400000 - PH_OFFSET_MS;
const phDayCandles = interval === '15m' ? candles.filter(c => c.timestamp >= phDayStart && c.timestamp <= nowForDaily && Number.isFinite(c.open) && c.open > 0) : [];
const phDayOpen = phDayCandles.length ? phDayCandles[0].open : null;
const todayChangePercent = phDayOpen !== null && Number.isFinite(currentPrice)
  ? ((currentPrice - phDayOpen) / phDayOpen) * 100
  : null;
	  const isUp = priceChangePercent > 0;    	      

const lastOpen = candles.at(-1)?.open!;
const lastClose = candles.at(-1)?.close!;
const lastEMA14 = ema14.at(-1)!;
const lastEMA50 = ema50.at(-1)!;
const lastEMA70 = ema70.at(-1)!;
const latestEmaZoneCandle = candles.at(-1);
// Latest Binance kline is the currently forming candle when closeTime is still in the future.
// Match the scanner's existing EMA calculation and define 'inside EMA50/EMA70' as its live close lying between both EMA values.
const latestCandleInsideEMA50EMA70 = Boolean(
  latestEmaZoneCandle && Number.isFinite(lastEMA50) && Number.isFinite(lastEMA70) &&
  latestEmaZoneCandle.close >= Math.min(lastEMA50, lastEMA70) &&
  latestEmaZoneCandle.close <= Math.max(lastEMA50, lastEMA70)
);
const lastEMA200 = ema200.at(-1)!;


const mainTrend = Number.isFinite(ema70.at(-1)) && Number.isFinite(ema200.at(-1))
  ? getMainTrend(ema70, ema200, closes, opens, highs, lows)
  : null;
const trend = lastEMA14 > lastEMA70 ? "bullish" : "bearish";

const { sessionStart, sessionEnd, prevSessionStart, prevSessionEnd } = getSessions(interval === '1M' ? '1M' : undefined);
// Always retain the existing PH 08:00–08:00 window for lower-timeframe MTF panels,
// even when the selected scanner timeframe is 1M.
const lowerTimeframePhSession = getSessions();
        

        // ONLY COMPLETED 15m CANDLES are eligible.
        // Session boundaries are exact: 08:00 PH inclusive -> next-day 08:00 PH exclusive.
        // Therefore the 07:45 candle is the final candle of the session and the
        // next 08:00 candle belongs to the next session.
        const nowMs = Date.now();
        const candlesToday = candles.filter(c =>
          c.timestamp >= sessionStart &&
          c.timestamp < sessionEnd &&
          Number.isFinite(c.closeTime) &&
          c.closeTime <= nowMs
        );
        const candlesPrev = candles.filter(c =>
          c.timestamp >= prevSessionStart &&
          c.timestamp < prevSessionEnd &&
          Number.isFinite(c.closeTime) &&
          c.closeTime <= nowMs
        );

        const todaysLowestLow = candlesToday.length > 0 ? Math.min(...candlesToday.map(c => c.low)) : null;
        const todaysHighestHigh = candlesToday.length > 0 ? Math.max(...candlesToday.map(c => c.high)) : null;
        const prevSessionLow = candlesPrev.length > 0 ? Math.min(...candlesPrev.map(c => c.low)) : null;
        const prevSessionHigh = candlesPrev.length > 0 ? Math.max(...candlesPrev.map(c => c.high)) : null;

	     // Filter all candles that fall within the previous session range
const prevSessionCandles = candles.filter((candle) => {
  return candle.timestamp >= prevSessionStart &&
    candle.timestamp < prevSessionEnd &&
    Number.isFinite(candle.closeTime) &&
    candle.closeTime <= nowMs;
});

let prevClosedGreen: boolean | null = null;
let prevClosedRed: boolean | null = null;

if (prevSessionCandles.length >= (interval === '1M' ? 1 : 2)) {
  const firstCandle = prevSessionCandles[0];
  const lastCandle = prevSessionCandles[prevSessionCandles.length - 1];

  prevClosedGreen = lastCandle.close > firstCandle.open;
  prevClosedRed = lastCandle.close < firstCandle.open;
}

// Independent 15m / 2h / 4h / 1d / 1M metrics.
// Existing lower-timeframe session calculations retain the PH 08:00–08:00
// boundaries. The 1M timeframe uses UTC calendar-month candle boundaries.
// Reuse selected-timeframe candles/indicators and fetch other intervals in parallel.
// Yield before the heavier multi-timeframe phase to keep the dashboard responsive.
await delay(0);
if (!isMounted) throw new Error('Scanner stopped');
const alignmentTimeframes = ['15m', '2h', '4h', '1d', '1M'] as const;
type AlignmentTimeframe = typeof alignmentTimeframes[number];
const requestedTimeframes = [...alignmentTimeframes, '1h'] as const;

const loadedTimeframes = await Promise.all(requestedTimeframes.map(async (tf) => {
  if (tf === interval) return { tf, tfCandles: candles, error: null as string | null };
  try {
    const tfRaw = await fetchKlines(symbol, tf, `${symbol} ${tf} metrics klines`, tf === '1h' ? 210 : 500);
    const tfCandles: Candle[] = tfRaw.map((c: any) => ({
      timestamp: +c[0], open: +c[1], high: +c[2], low: +c[3],
      close: +c[4], volume: +c[5], closeTime: +c[6]
    }));
    return { tf, tfCandles, error: null as string | null };
  } catch (err: any) {
    return { tf, tfCandles: [] as Candle[], error: err?.message || 'Data unavailable' };
  }
}));

// Daily Box Base reuses the 1D candles already downloaded for MTF analysis.
// This is local CPU work only; it does not issue another Binance request.
const dailyBoxBaseLoaded = loadedTimeframes.find(x => x.tf === '1d');
const dailyBoxBaseCalculated = dailyBoxBaseLoaded && !dailyBoxBaseLoaded.error
  ? calculateDailyBoxBase(dailyBoxBaseLoaded.tfCandles)
  : calculateDailyBoxBase([]);
const dailyBoxLivePrice = Number.isFinite(currentPrice) && currentPrice > 0
  ? currentPrice : null;
const dailyRsiStructure = dailyBoxBaseLoaded && !dailyBoxBaseLoaded.error
  ? calculateDailyRsiStructureHolding(dailyBoxBaseLoaded.tfCandles)
  : calculateDailyRsiStructureHolding([]);
const dailyBoxBase = {
  ...dailyBoxBaseCalculated,
  recentPrice: dailyBoxLivePrice,
  priceLocation: dailyBoxLivePrice === null ? 'N/A'
    : dailyBoxBaseCalculated.boxHigh === null || dailyBoxBaseCalculated.boxLow === null ? 'N/A'
    : dailyBoxLivePrice > dailyBoxBaseCalculated.boxHigh ? 'ABOVE BOX HIGH'
    : dailyBoxLivePrice < dailyBoxBaseCalculated.boxLow ? 'BELOW BOX LOW' : 'INSIDE BOX'
};

// 08:00 PH references use Binance 15m candles (UTC timestamps):
// Previous close = today's completed 07:45–08:00 PH candle.
// Lagged close = yesterday's completed 07:45–08:00 PH candle.
// Example: on Dec 2, references must be Dec 2 and Dec 1 respectively.
const phReferenceNow = Date.now();
const phOffsetMs = 8 * 60 * 60 * 1000;
// The 08:00 AM Philippine-time boundary is exactly 00:00 UTC.
// Do not shift by +8 hours here; doing so moves the reference date back one day.
const phDayBoundaryUtc = Math.floor(phReferenceNow / 86400000) * 86400000;
// Lagged reference: previous calendar day's 07:45–08:00 PH candle.
const phReferenceCandleOpen = phDayBoundaryUtc - (1 * 86400000) - (15 * 60 * 1000);
// Previous close: current PH day's 07:45–08:00 candle, completed at 08:00 PH.
const phPreviousCloseCandleOpen = phDayBoundaryUtc - (15 * 60 * 1000);
const reference15mLoaded = loadedTimeframes.find(x => x.tf === '15m');
const completedReference15m = reference15mLoaded && !reference15mLoaded.error
  ? reference15mLoaded.tfCandles.filter(c => Number.isFinite(c.closeTime) && c.closeTime <= phReferenceNow)
  : [];
const ph0800ReferenceCandle = completedReference15m.find(c => c.timestamp === phReferenceCandleOpen) ?? null;
const phPreviousCloseCandle = completedReference15m.find(c => c.timestamp === phPreviousCloseCandleOpen) ?? null;

// Classify only the fully closed 07:45–08:00 AM PH 15m candle.
// Body-to-range thresholds: <=10% Doji; >10% to <=30% Spinning Top;
// larger bodies are directional bullish/bearish candles.
const ph0745CandleBodyPercent = phPreviousCloseCandle &&
  Number.isFinite(phPreviousCloseCandle.open) &&
  Number.isFinite(phPreviousCloseCandle.close) &&
  Number.isFinite(phPreviousCloseCandle.high) &&
  Number.isFinite(phPreviousCloseCandle.low) &&
  phPreviousCloseCandle.high > phPreviousCloseCandle.low
    ? (Math.abs(phPreviousCloseCandle.close - phPreviousCloseCandle.open) /
        (phPreviousCloseCandle.high - phPreviousCloseCandle.low)) * 100
    : null;
const ph0745CandlePattern =
  !phPreviousCloseCandle || ph0745CandleBodyPercent === null
    ? 'NO DATA'
    : ph0745CandleBodyPercent <= 10
      ? 'DOJI'
      : ph0745CandleBodyPercent <= 30
        ? 'SPINNING TOP'
        : phPreviousCloseCandle.close > phPreviousCloseCandle.open
          ? 'BULLISH CANDLE'
          : phPreviousCloseCandle.close < phPreviousCloseCandle.open
            ? 'BEARISH CANDLE'
            : 'DOJI';

const latestCompleted15mCandle = completedReference15m.length
  ? completedReference15m[completedReference15m.length - 1]
  : null;
const ph0800ReferenceClose = ph0800ReferenceCandle && Number.isFinite(ph0800ReferenceCandle.close)
  ? ph0800ReferenceCandle.close : null;
const phPreviousCloseReference = phPreviousCloseCandle && Number.isFinite(phPreviousCloseCandle.close)
  ? phPreviousCloseCandle.close : null;
const phPreviousCloseLiveStatus = phPreviousCloseReference === null || !Number.isFinite(currentPrice)
  ? 'REFERENCE UNAVAILABLE'
  : currentPrice > phPreviousCloseReference ? 'ABOVE'
  : currentPrice < phPreviousCloseReference ? 'BELOW' : 'AT REFERENCE';
const phLaggedCloseLiveStatus = ph0800ReferenceClose === null || !Number.isFinite(currentPrice)
  ? 'REFERENCE UNAVAILABLE'
  : currentPrice > ph0800ReferenceClose ? 'ABOVE'
  : currentPrice < ph0800ReferenceClose ? 'BELOW' : 'AT REFERENCE';
const phPreviousCloseChangePercent = phPreviousCloseReference === null || !Number.isFinite(currentPrice) || phPreviousCloseReference === 0
  ? null
  : ((currentPrice - phPreviousCloseReference) / phPreviousCloseReference) * 100;
const ph0800Latest15mClose = latestCompleted15mCandle && Number.isFinite(latestCompleted15mCandle.close)
  ? latestCompleted15mCandle.close : null;
const ph0800LiveStatus = ph0800ReferenceClose === null || !Number.isFinite(currentPrice)
  ? 'REFERENCE UNAVAILABLE'
  : currentPrice > ph0800ReferenceClose ? 'ABOVE'
  : currentPrice < ph0800ReferenceClose ? 'BELOW' : 'AT REFERENCE';
const ph0800ConfirmedStatus = ph0800ReferenceClose === null || ph0800Latest15mClose === null
  ? 'NOT CONFIRMED'
  : ph0800Latest15mClose > ph0800ReferenceClose ? '15M CLOSE ABOVE'
  : ph0800Latest15mClose < ph0800ReferenceClose ? '15M CLOSE BELOW'
  : '15M CLOSE AT LEVEL';
const ph0800BreakStatus = ph0800ReferenceClose === null || !Number.isFinite(currentPrice)
  ? 'N/A'
  : currentPrice > ph0800ReferenceClose && ph0800Latest15mClose !== null && ph0800Latest15mClose <= ph0800ReferenceClose
    ? 'LIVE BREAKOUT — NOT CONFIRMED'
    : currentPrice < ph0800ReferenceClose && ph0800Latest15mClose !== null && ph0800Latest15mClose >= ph0800ReferenceClose
      ? 'LIVE BREAKDOWN — NOT CONFIRMED'
      : ph0800ConfirmedStatus === '15M CLOSE ABOVE' ? 'ABOVE — 15M CONFIRMED'
      : ph0800ConfirmedStatus === '15M CLOSE BELOW' ? 'BELOW — 15M CONFIRMED'
      : ph0800LiveStatus;


const accumulationSensitivity = 50;
const accumulation15mLoaded = loadedTimeframes.find(x => x.tf === '15m');
const accumulation1hLoaded = loadedTimeframes.find(x => x.tf === '1h');
const accumulation4hLoaded = loadedTimeframes.find(x => x.tf === '4h');
const accumulation = combineMultiTimeframeAccumulation([
  {
    tf: '15m',
    result: accumulation15mLoaded && !accumulation15mLoaded.error
      ? detectAccumulationGeneric(accumulation15mLoaded.tfCandles, 30, accumulationSensitivity)
      : { isAccum: false, score: 0, reasons: [], confidence: 0, relSD: 0, available: false }
  },
  {
    tf: '1h',
    result: accumulation1hLoaded && !accumulation1hLoaded.error
      ? detectAccumulationGeneric(accumulation1hLoaded.tfCandles, 30, accumulationSensitivity)
      : { isAccum: false, score: 0, reasons: [], confidence: 0, relSD: 0, available: false }
  },
  {
    tf: '4h',
    result: accumulation4hLoaded && !accumulation4hLoaded.error
      ? detectAccumulationGeneric(accumulation4hLoaded.tfCandles, 20, accumulationSensitivity)
      : { isAccum: false, score: 0, reasons: [], confidence: 0, relSD: 0, available: false }
  }
], accumulationSensitivity);

const multiTimeframeAlignment: Record<string, any> = {};
for (const loaded of loadedTimeframes) {
  // Yield between timeframe calculations so the browser can paint and process
  // user input during a long scan without changing indicator calculations.
  await delay(0);
  if (!isMounted) throw new Error('Scanner stopped');
  const tf = loaded.tf;
  if (tf === '1h') continue; // 1h is fetched with 30 candles for accumulation only.
  try {
    const minimumCandles = tf === '1M' ? 15 : 200;
    if (loaded.error || loaded.tfCandles.length < minimumCandles) {
      throw new Error(loaded.error || `Insufficient candle history (need ${minimumCandles})`);
    }

    const tfCandles = loaded.tfCandles;
    const tfCloses = tfCandles.map(c => c.close);
    const tfOpens = tfCandles.map(c => c.open);
    const tfHighs = tfCandles.map(c => c.high);
    const tfLows = tfCandles.map(c => c.low);

    // Reuse selected-timeframe indicator arrays instead of calculating them twice.
    const tfEMA14 = tf === interval ? ema14 : calculateEMA(tfCloses, 14);
    const tfEMA50 = tf === interval ? ema50 : calculateEMA(tfCloses, 50);
    const tfEMA70 = tf === interval ? ema70 : calculateEMA(tfCloses, 70);
    const tfEMA100 = tf === interval ? ema100 : calculateEMA(tfCloses, 100);
    const tfEMA200 = tf === interval ? ema200 : calculateEMA(tfCloses, 200);
    const tfRSI14 = tf === interval ? rsi14 : calculateRSI(tfCloses, 14);
    const tfMainTrend = tf === interval
      ? mainTrend
      : Number.isFinite(tfEMA70.at(-1)) && Number.isFinite(tfEMA200.at(-1))
      ? getMainTrend(tfEMA70, tfEMA200, tfCloses, tfOpens, tfHighs, tfLows)
      : null;

    // Monthly candles are evaluated against their own calendar month. All
    // existing 15m/2h/4h/1d session calculations keep their previous PH window.
    const tfSession = tf === '1M' ? getSessions('1M') : lowerTimeframePhSession;

    const completedIndexed = tfCandles
      .map((c, index) => ({ c, index }))
      .filter(({ c }) => Number.isFinite(c.closeTime) && c.closeTime <= nowMs);

    const currentSessionIndexed = completedIndexed.filter(({ c }) =>
      c.timestamp >= tfSession.sessionStart && c.timestamp < tfSession.sessionEnd
    );
    // For 1M, select the actual Binance monthly kline by its UTC month-open
    // timestamp. Do not synthesize a month from daily/intraday candles or rely
    // on PH session boundaries. Other timeframes keep their existing sessions.
    const previousSessionIndexed = (tf === '1M'
      ? tfCandles.map((c, index) => ({ c, index })).filter(({ c }) =>
          c.timestamp === tfSession.prevSessionStart &&
          Number.isFinite(c.closeTime) &&
          c.closeTime <= nowMs &&
          c.closeTime < tfSession.prevSessionEnd
        )
      : completedIndexed.filter(({ c }) =>
          c.timestamp >= tfSession.prevSessionStart && c.timestamp < tfSession.prevSessionEnd
        )
    );

    const previousSessionCandles = previousSessionIndexed.map(({ c }) => c);
    const previousSessionOpen = previousSessionCandles.length >= 1
      ? previousSessionCandles[0].open : null;
    const previousSessionClose = previousSessionCandles.length >= 1
      ? previousSessionCandles[previousSessionCandles.length - 1].close : null;
    const previousClose = previousSessionOpen === null || previousSessionClose === null
      ? null
      : previousSessionClose > previousSessionOpen ? 'green'
      : previousSessionClose < previousSessionOpen ? 'red' : 'neutral';

    const positionSignal = previousClose === 'green'
      ? 'SELL — Resistance Failure'
      : previousClose === 'red'
      ? 'BUY — Support Failure'
      : null;

    const aligned = positionSignal && tfMainTrend?.trend
      ? ((tfMainTrend.trend === 'bullish' && previousClose === 'red') ||
         (tfMainTrend.trend === 'bearish' && previousClose === 'green'))
      : null;

    // Classify the countertrend level independently for each timeframe.
    // BUY against a bearish Main Trend is countertrend resistance.
    // SELL against a bullish Main Trend is countertrend support.
    const countertrendType = aligned === null
      ? 'N/A'
      : aligned
      ? 'WITH MAIN TREND'
      : positionSignal?.startsWith('BUY')
      ? 'COUNTERTREND — RESISTANCE'
      : positionSignal?.startsWith('SELL')
      ? 'COUNTERTREND — SUPPORT'
      : 'N/A';

    const previousSessionHigh = previousSessionIndexed.length
      ? Math.max(...previousSessionIndexed.map(({ c }) => c.high)) : null;
    const previousSessionLow = previousSessionIndexed.length
      ? Math.min(...previousSessionIndexed.map(({ c }) => c.low)) : null;
    const currentSessionHigh = currentSessionIndexed.length
      ? Math.max(...currentSessionIndexed.map(({ c }) => c.high)) : null;
    const currentSessionLow = currentSessionIndexed.length
      ? Math.min(...currentSessionIndexed.map(({ c }) => c.low)) : null;

    // Active RSI price divergence uses completed candles and compares the
    // previous completed session with the current session. For 1D only, use
    // UTC calendar-month boundaries (e.g. Jan 1 -> Feb 1); do not alter the
    // existing 15m / 2h / 4h 08:00–08:00 PH session calculations or the
    // other 1D session-based metrics above.
    const divergenceSession = tf === '1d' ? getSessions('1M') : tfSession;
    const divergenceCurrentIndexed = completedIndexed.filter(({ c }) =>
      c.timestamp >= divergenceSession.sessionStart && c.timestamp < divergenceSession.sessionEnd
    );
    const divergencePreviousIndexed = completedIndexed.filter(({ c }) =>
      c.timestamp >= divergenceSession.prevSessionStart && c.timestamp < divergenceSession.prevSessionEnd
    );
    // Previous-closed-session divergence compares the last fully completed
    // session against the completed session immediately before it.
    // 1D and 1M divergence use calendar-month sessions; 15m/2h/4h use
    // their existing timeframe session boundaries.
    const isMonthlyDivergenceSession = tf === '1d' || tf === '1M';
    const previousSessionDate = new Date(divergenceSession.prevSessionStart);
    const divergencePriorSessionStart = isMonthlyDivergenceSession
      ? Date.UTC(previousSessionDate.getUTCFullYear(), previousSessionDate.getUTCMonth() - 1, 1)
      : divergenceSession.prevSessionStart - (divergenceSession.sessionStart - divergenceSession.prevSessionStart);
    const divergencePriorIndexed = completedIndexed.filter(({ c }) =>
      c.timestamp >= divergencePriorSessionStart && c.timestamp < divergenceSession.prevSessionStart
    );

    const previousSessionLastIndex = divergencePreviousIndexed.length
      ? divergencePreviousIndexed[divergencePreviousIndexed.length - 1].index : -1;
    const currentSessionLastIndex = divergenceCurrentIndexed.length
      ? divergenceCurrentIndexed[divergenceCurrentIndexed.length - 1].index : -1;
    const previousHighItem = divergencePreviousIndexed.length
      ? divergencePreviousIndexed.reduce((best, item) => item.c.high > best.c.high ? item : best) : null;
    const currentHighItem = divergenceCurrentIndexed.length
      ? divergenceCurrentIndexed.reduce((best, item) => item.c.high > best.c.high ? item : best) : null;
    const previousLowItem = divergencePreviousIndexed.length
      ? divergencePreviousIndexed.reduce((best, item) => item.c.low < best.c.low ? item : best) : null;
    const currentLowItem = divergenceCurrentIndexed.length
      ? divergenceCurrentIndexed.reduce((best, item) => item.c.low < best.c.low ? item : best) : null;
    const divergencePreviousHigh = previousHighItem?.c.high ?? null;
    const divergenceCurrentHigh = currentHighItem?.c.high ?? null;
    const divergencePreviousLow = previousLowItem?.c.low ?? null;
    const divergenceCurrentLow = currentLowItem?.c.low ?? null;
    const previousSessionRSI = previousSessionLastIndex >= 0
      ? tfRSI14[previousSessionLastIndex] : NaN;
    const currentSessionRSI = currentSessionLastIndex >= 0
      ? tfRSI14[currentSessionLastIndex] : NaN;

    // Today's-session Possible Reversal: compare today's price breakout against
    // the previous session extreme, while RSI uses today's own RSI extreme
    // versus the latest completed RSI in today's session.
    const sessionRSIItems = currentSessionIndexed
      .map(({ c, index }) => ({ c, index, rsi: tfRSI14[index] }))
      .filter(item => Number.isFinite(item.rsi));
    const highestSessionRSIItem = sessionRSIItems.length
      ? sessionRSIItems.reduce((best, item) => item.rsi > best.rsi ? item : best)
      : null;
    const lowestSessionRSIItem = sessionRSIItems.length
      ? sessionRSIItems.reduce((best, item) => item.rsi < best.rsi ? item : best)
      : null;
    const possibleReversalDataAvailable = Boolean(
      previousSessionIndexed.length && currentSessionIndexed.length &&
      Number.isFinite(currentSessionRSI) && sessionRSIItems.length
    );
    const possibleReversalSell = possibleReversalDataAvailable &&
      tfMainTrend?.trend === 'bullish' &&
      currentSessionHigh !== null && previousSessionHigh !== null &&
      currentSessionHigh > previousSessionHigh &&
      highestSessionRSIItem !== null && currentSessionRSI < highestSessionRSIItem.rsi;
    const possibleReversalBuy = possibleReversalDataAvailable &&
      tfMainTrend?.trend === 'bearish' &&
      currentSessionLow !== null && previousSessionLow !== null &&
      currentSessionLow < previousSessionLow &&
      lowestSessionRSIItem !== null && currentSessionRSI > lowestSessionRSIItem.rsi;
    const possibleReversal = {
      available: possibleReversalDataAvailable && Boolean(tfMainTrend?.trend),
      signal: possibleReversalSell ? 'SELL' : possibleReversalBuy ? 'BUY' : 'WAIT',
      mainTrend: tfMainTrend?.trend ?? null,
      previousPrice: possibleReversalSell ? previousSessionHigh : possibleReversalBuy ? previousSessionLow : null,
      breakoutPrice: possibleReversalSell ? currentSessionHigh : possibleReversalBuy ? currentSessionLow : null,
      rsiExtreme: possibleReversalSell ? highestSessionRSIItem?.rsi ?? null : possibleReversalBuy ? lowestSessionRSIItem?.rsi ?? null : null,
      currentRSI: Number.isFinite(currentSessionRSI) ? currentSessionRSI : null,
      priceTimestamp: possibleReversalSell ? currentHighItem?.c.timestamp ?? null : possibleReversalBuy ? currentLowItem?.c.timestamp ?? null : null,
      rsiExtremeTimestamp: possibleReversalSell ? highestSessionRSIItem?.c.timestamp ?? null : possibleReversalBuy ? lowestSessionRSIItem?.c.timestamp ?? null : null,
      currentRSITimestamp: currentSessionLastIndex >= 0 ? tfCandles[currentSessionLastIndex].timestamp : null
    };

    // Confirmed reversal uses the latest fully closed candle on this timeframe.
    // Confirmation requires its close to be beyond all five existing EMAs and RSI14
    // to be on the matching side of 50. EMA21 is intentionally not used.
    const latestCompletedIndex = completedIndexed.length
      ? completedIndexed[completedIndexed.length - 1].index : -1;
    const confirmedClose = latestCompletedIndex >= 0 ? tfCandles[latestCompletedIndex].close : NaN;
    const confirmedRSI = latestCompletedIndex >= 0 ? tfRSI14[latestCompletedIndex] : NaN;
    const confirmedEmaValues = latestCompletedIndex >= 0 ? [
      tfEMA14[latestCompletedIndex], tfEMA50[latestCompletedIndex],
      tfEMA70[latestCompletedIndex], tfEMA100[latestCompletedIndex],
      tfEMA200[latestCompletedIndex]
    ] : [];
    const confirmedDataAvailable = Number.isFinite(confirmedClose) &&
      Number.isFinite(confirmedRSI) && confirmedEmaValues.length === 5 &&
      confirmedEmaValues.every(Number.isFinite);
    const confirmedBelowAll = confirmedDataAvailable && confirmedEmaValues.every(value => confirmedClose < value);
    const confirmedAboveAll = confirmedDataAvailable && confirmedEmaValues.every(value => confirmedClose > value);
    const confirmedReversal = {
      available: confirmedDataAvailable,
      signal: confirmedBelowAll && confirmedRSI < 50 ? 'SELL'
        : confirmedAboveAll && confirmedRSI > 50 ? 'BUY' : 'WAIT',
      close: Number.isFinite(confirmedClose) ? confirmedClose : null,
      rsi14: Number.isFinite(confirmedRSI) ? confirmedRSI : null,
      ema14: Number.isFinite(confirmedEmaValues[0]) ? confirmedEmaValues[0] : null,
      ema50: Number.isFinite(confirmedEmaValues[1]) ? confirmedEmaValues[1] : null,
      ema70: Number.isFinite(confirmedEmaValues[2]) ? confirmedEmaValues[2] : null,
      ema100: Number.isFinite(confirmedEmaValues[3]) ? confirmedEmaValues[3] : null,
      ema200: Number.isFinite(confirmedEmaValues[4]) ? confirmedEmaValues[4] : null,
      timestamp: latestCompletedIndex >= 0 ? tfCandles[latestCompletedIndex].timestamp : null
    };

    const divergenceDataAvailable = Boolean(divergencePreviousIndexed.length && divergenceCurrentIndexed.length &&
      Number.isFinite(divergencePreviousHigh) && Number.isFinite(divergenceCurrentHigh) &&
      Number.isFinite(divergencePreviousLow) && Number.isFinite(divergenceCurrentLow) &&
      Number.isFinite(previousSessionRSI) && Number.isFinite(currentSessionRSI));
    const bearishDivergence = {
      available: divergenceDataAvailable,
      divergence: divergenceDataAvailable && divergenceCurrentHigh! > divergencePreviousHigh! && currentSessionRSI < previousSessionRSI,
      type: 'bearish',
      previousPrice: divergencePreviousHigh,
      currentPrice: divergenceCurrentHigh,
      previousRSI: Number.isFinite(previousSessionRSI) ? previousSessionRSI : null,
      currentRSI: Number.isFinite(currentSessionRSI) ? currentSessionRSI : null,
      previousTimestamp: previousHighItem?.c.timestamp ?? null,
      currentTimestamp: currentHighItem?.c.timestamp ?? null
    };
    const bullishDivergence = {
      available: divergenceDataAvailable,
      divergence: divergenceDataAvailable && divergenceCurrentLow! < divergencePreviousLow! && currentSessionRSI > previousSessionRSI,
      type: 'bullish',
      previousPrice: divergencePreviousLow,
      currentPrice: divergenceCurrentLow,
      previousRSI: Number.isFinite(previousSessionRSI) ? previousSessionRSI : null,
      currentRSI: Number.isFinite(currentSessionRSI) ? currentSessionRSI : null,
      previousTimestamp: previousLowItem?.c.timestamp ?? null,
      currentTimestamp: currentLowItem?.c.timestamp ?? null
    };

    const priorSessionHighItem = divergencePriorIndexed.length
      ? divergencePriorIndexed.reduce((best, item) => item.c.high > best.c.high ? item : best) : null;
    const priorSessionLowItem = divergencePriorIndexed.length
      ? divergencePriorIndexed.reduce((best, item) => item.c.low < best.c.low ? item : best) : null;
    const previousClosedSessionHighItem = divergencePreviousIndexed.length
      ? divergencePreviousIndexed.reduce((best, item) => item.c.high > best.c.high ? item : best) : null;
    const previousClosedSessionLowItem = divergencePreviousIndexed.length
      ? divergencePreviousIndexed.reduce((best, item) => item.c.low < best.c.low ? item : best) : null;
    const priorSessionLastIndex = divergencePriorIndexed.length
      ? divergencePriorIndexed[divergencePriorIndexed.length - 1].index : -1;
    const priorSessionRSI = priorSessionLastIndex >= 0 ? tfRSI14[priorSessionLastIndex] : NaN;
    const previousClosedSessionRSI = previousSessionLastIndex >= 0
      ? tfRSI14[previousSessionLastIndex] : NaN;
    const previousSessionDivergenceAvailable = Boolean(
      divergencePriorIndexed.length && divergencePreviousIndexed.length &&
      priorSessionHighItem && priorSessionLowItem &&
      previousClosedSessionHighItem && previousClosedSessionLowItem &&
      Number.isFinite(priorSessionRSI) && Number.isFinite(previousClosedSessionRSI)
    );
    const previousSessionBearishDivergence = previousSessionDivergenceAvailable &&
      previousClosedSessionHighItem!.c.high > priorSessionHighItem!.c.high &&
      previousClosedSessionRSI < priorSessionRSI;
    const previousSessionBullishDivergence = previousSessionDivergenceAvailable &&
      previousClosedSessionLowItem!.c.low < priorSessionLowItem!.c.low &&
      previousClosedSessionRSI > priorSessionRSI;
    const previousSessionDivergence = {
      available: previousSessionDivergenceAvailable,
      bearish: previousSessionBearishDivergence,
      bullish: previousSessionBullishDivergence,
      signal: !previousSessionDivergenceAvailable ? 'N/A'
        : previousSessionBearishDivergence && previousSessionBullishDivergence ? 'BOTH'
        : previousSessionBearishDivergence ? 'BEARISH'
        : previousSessionBullishDivergence ? 'BULLISH' : 'NONE',
      previousSessionHigh: previousClosedSessionHighItem?.c.high ?? null,
      priorSessionHigh: priorSessionHighItem?.c.high ?? null,
      previousSessionLow: previousClosedSessionLowItem?.c.low ?? null,
      priorSessionLow: priorSessionLowItem?.c.low ?? null,
      previousSessionRSI: Number.isFinite(previousClosedSessionRSI) ? previousClosedSessionRSI : null,
      priorSessionRSI: Number.isFinite(priorSessionRSI) ? priorSessionRSI : null,
      previousSessionTimestamp: divergencePreviousIndexed.at(-1)?.c.timestamp ?? null,
      priorSessionTimestamp: divergencePriorIndexed.at(-1)?.c.timestamp ?? null
    };

    // Previous Closed Session Breakout compares the previous completed
    // session's high/low range with the immediately preceding completed
    // session's high/low range. This mirrors the existing wick-based breakout
    // formula; the current session is deliberately excluded.
    // 15m/2h/4h/1d use PH 08:00–08:00 sessions; 1M uses calendar months.
    const otherPreviousSessionStart = tf === '1M'
      ? Date.UTC(
          new Date(tfSession.prevSessionStart).getUTCFullYear(),
          new Date(tfSession.prevSessionStart).getUTCMonth() - 1,
          1
        )
      : tfSession.prevSessionStart - (tfSession.sessionStart - tfSession.prevSessionStart);
    // 1M previous breakout must compare two real, closed Binance monthly
    // candles: previous calendar month versus the calendar month before it.
    // The exact month-open timestamp prevents mixing intervals or partial bars.
    const otherPreviousSessionIndexed = (tf === '1M'
      ? tfCandles.map((c, index) => ({ c, index })).filter(({ c }) =>
          c.timestamp === otherPreviousSessionStart &&
          Number.isFinite(c.closeTime) &&
          c.closeTime <= nowMs &&
          c.closeTime < tfSession.prevSessionStart
        )
      : completedIndexed.filter(({ c }) =>
          c.timestamp >= otherPreviousSessionStart && c.timestamp < tfSession.prevSessionStart
        )
    );

    // Require both reference sessions to be complete, not merely non-empty.
    // This prevents newly listed contracts or incomplete kline history from
    // being incorrectly classified as a valid NO BREAKOUT / breakout.
    const timeframeCandleMs: Record<string, number> = {
      '15m': 15 * 60 * 1000,
      '2h': 2 * 60 * 60 * 1000,
      '4h': 4 * 60 * 60 * 1000,
      '1d': 24 * 60 * 60 * 1000
    };
    const hasCompleteExtremeSession = (
      items: Array<{ c: Candle; index: number }>,
      start: number,
      end: number
    ): boolean => {
      const candleMs = tf === '1M' ? null : timeframeCandleMs[tf];
      const expectedCount = tf === '1M' ? 1
        : candleMs && (end - start) % candleMs === 0
          ? (end - start) / candleMs
          : 0;
      if (!expectedCount || items.length !== expectedCount) return false;

      for (let i = 0; i < expectedCount; i++) {
        const candle = items[i]?.c;
        const expectedTimestamp = tf === '1M' ? start : start + i * (candleMs as number);
        if (!candle || candle.timestamp !== expectedTimestamp ||
            !Number.isFinite(candle.high) || !Number.isFinite(candle.low) ||
            candle.high <= 0 || candle.low <= 0 || candle.high < candle.low) {
          return false;
        }
      }
      return true;
    };

    const previousExtremeSessionComplete = hasCompleteExtremeSession(
      previousSessionIndexed, tfSession.prevSessionStart, tfSession.prevSessionEnd
    );
    const priorExtremeSessionComplete = hasCompleteExtremeSession(
      otherPreviousSessionIndexed, otherPreviousSessionStart, tfSession.prevSessionStart
    );

    let otherPreviousHigh: number | null = null;
    let otherPreviousLow: number | null = null;
    for (const { c } of otherPreviousSessionIndexed) {
      if (!Number.isFinite(c.high) || !Number.isFinite(c.low)) continue;
      otherPreviousHigh = otherPreviousHigh === null ? c.high : Math.max(otherPreviousHigh, c.high);
      otherPreviousLow = otherPreviousLow === null ? c.low : Math.min(otherPreviousLow, c.low);
    }

    const previousSessionBreakoutAvailable =
      previousExtremeSessionComplete &&
      priorExtremeSessionComplete &&
      Number.isFinite(previousSessionHigh) &&
      Number.isFinite(previousSessionLow) &&
      Number.isFinite(otherPreviousHigh) &&
      Number.isFinite(otherPreviousLow);

    // High and low are independent wick-based comparisons. Equality is not a break.
    const previousSessionHighBreakout =
      previousSessionBreakoutAvailable && previousSessionHigh! > otherPreviousHigh!;
    const previousSessionLowBreakout =
      previousSessionBreakoutAvailable && previousSessionLow! < otherPreviousLow!;
    const previousSessionBullishBreakout = previousSessionHighBreakout;
    const previousSessionBearishBreakout = previousSessionLowBreakout;
    const previousSessionBreakout = {
      available: previousSessionBreakoutAvailable,
      bullish: previousSessionBullishBreakout,
      bearish: previousSessionBearishBreakout,
      highBreakout: previousSessionHighBreakout,
      lowBreakout: previousSessionLowBreakout,
      both: previousSessionBullishBreakout && previousSessionBearishBreakout,
      signal: !previousSessionBreakoutAvailable ? 'N/A'
        : previousSessionBullishBreakout && previousSessionBearishBreakout ? 'BOTH'
        : previousSessionBullishBreakout ? 'BULLISH'
        : previousSessionBearishBreakout ? 'BEARISH' : 'NONE',
      previousSessionHigh,
      previousSessionLow,
      priorSessionHigh: otherPreviousHigh,
      priorSessionLow: otherPreviousLow,
      previousSessionTimestamp: previousSessionIndexed.at(-1)?.c.timestamp ?? null,
      priorSessionTimestamp: otherPreviousSessionIndexed.at(-1)?.c.timestamp ?? null
    };

    // 1M-only live breakout: compare the currently forming Binance monthly
    // candle's running wick extremes against the previous completed monthly
    // candle. Do not use completedIndexed here because that intentionally
    // excludes the open month. Do not synthesize monthly values from lower TFs.
    const currentMonthlyCandle = tf === '1M'
      ? tfCandles.find(c => c.timestamp === tfSession.sessionStart &&
          Number.isFinite(c.timestamp) && c.timestamp <= nowMs &&
          Number.isFinite(c.high) && Number.isFinite(c.low) &&
          c.high > 0 && c.low > 0 && c.high >= c.low)
      : undefined;
    const currentMonthlyHigh = currentMonthlyCandle?.high ?? null;
    const currentMonthlyLow = currentMonthlyCandle?.low ?? null;
    const currentMonthlyBreakoutAvailable = tf === '1M' &&
      currentMonthlyCandle !== undefined &&
      Number.isFinite(previousSessionHigh) && Number.isFinite(previousSessionLow);
    const currentMonthlyHighBreakout = currentMonthlyBreakoutAvailable &&
      currentMonthlyHigh! > previousSessionHigh!;
    const currentMonthlyLowBreakout = currentMonthlyBreakoutAvailable &&
      currentMonthlyLow! < previousSessionLow!;
    const currentMonthlyExtremeBreakout = {
      available: currentMonthlyBreakoutAvailable,
      bullish: currentMonthlyHighBreakout,
      bearish: currentMonthlyLowBreakout,
      highBreakout: currentMonthlyHighBreakout,
      lowBreakout: currentMonthlyLowBreakout,
      both: currentMonthlyHighBreakout && currentMonthlyLowBreakout,
      signal: !currentMonthlyBreakoutAvailable ? 'N/A'
        : currentMonthlyHighBreakout && currentMonthlyLowBreakout ? 'BOTH'
        : currentMonthlyHighBreakout ? 'BULLISH'
        : currentMonthlyLowBreakout ? 'BEARISH' : 'NONE',
      currentMonthHigh: currentMonthlyHigh,
      currentMonthLow: currentMonthlyLow,
      previousMonthHigh: previousSessionHigh,
      previousMonthLow: previousSessionLow,
      currentMonthTimestamp: currentMonthlyCandle?.timestamp ?? null,
      previousMonthTimestamp: previousSessionIndexed.at(-1)?.c.timestamp ?? null
    };

    const bullishBreakout = currentSessionHigh !== null && previousSessionHigh !== null
      ? currentSessionHigh > previousSessionHigh : null;
    const bearishBreakout = currentSessionLow !== null && previousSessionLow !== null
      ? currentSessionLow < previousSessionLow : null;

    // Reuse the completed-candle index already calculated for Confirmed Reversal.
    const latestRSI14 = latestCompletedIndex >= 0
      ? tfRSI14[latestCompletedIndex] : NaN;
    // RSI14 Strengthening/Weakening reference rules:
    // - 1D: exact Binance UTC daily candle opening on the 1st of the PREVIOUS
    //   calendar month (e.g. Dec 12 -> Nov 1; Jan 1 -> Dec 1).
    // - 15m: preserve the exact previous session 07:45–08:00 PH candle.
    // - 2h/4h: preserve the existing Philippine 08:00 session boundary.
    // - 1M: preserve the last fully completed monthly candle.
    // The 1D monthly reference is exact; never fall back to a nearby candle.
    let currentRunningCandleIndex = -1;
    for (let i = 0; i < tfCandles.length; i++) {
      const candle = tfCandles[i];
      if (
        Number.isFinite(candle.timestamp) &&
        Number.isFinite(candle.closeTime) &&
        candle.timestamp <= nowMs &&
        candle.closeTime > nowMs &&
        (currentRunningCandleIndex < 0 ||
          candle.timestamp > tfCandles[currentRunningCandleIndex].timestamp)
      ) {
        currentRunningCandleIndex = i;
      }
    }

    let referenceCandleIndex = -1;
    if (tf === '1d') {
      // Binance 1D klines are keyed by UTC calendar-day opening timestamps.
      // Anchor the comparison to the first daily candle of the previous
      // calendar month, not yesterday's / previous PH-session candle.
      const nowDate = new Date(nowMs);
      const previousMonthFirstDay = Date.UTC(
        nowDate.getUTCFullYear(),
        nowDate.getUTCMonth() - 1,
        1
      );
      referenceCandleIndex = tfCandles.findIndex(candle =>
        candle.timestamp === previousMonthFirstDay &&
        Number.isFinite(candle.closeTime) && candle.closeTime <= nowMs
      );
    } else {
      const rsiReferenceBoundary = tf === '1M'
        ? tfSession.sessionStart
        : lowerTimeframePhSession.sessionStart;
      for (let i = 0; i < tfCandles.length; i++) {
        const candle = tfCandles[i];
        if (!Number.isFinite(candle.closeTime) || candle.closeTime > rsiReferenceBoundary) continue;

        // 15m must use the exact 07:45 PH candle, not an older fallback candle.
        if (tf === '15m' && candle.timestamp !== rsiReferenceBoundary - 15 * 60 * 1000) continue;

        if (referenceCandleIndex < 0 ||
            candle.closeTime > tfCandles[referenceCandleIndex].closeTime) {
          referenceCandleIndex = i;
        }
      }
    }

    const referenceRSI14 = referenceCandleIndex >= 0
      ? tfRSI14[referenceCandleIndex] : NaN;
    const currentRunningRSI14 = currentRunningCandleIndex >= 0
      ? tfRSI14[currentRunningCandleIndex] : NaN;
    const rsi14ChangeAvailable = Number.isFinite(referenceRSI14) &&
      Number.isFinite(currentRunningRSI14);
    const rsi14Difference = rsi14ChangeAvailable
      ? currentRunningRSI14 - referenceRSI14
      : null;
    // Positive change = strengthening; negative change = weakening.
    // Tiny floating-point differences are treated as unchanged.
    const RSI14_CHANGE_EPSILON = 1e-8;
    const rsi14ChangeStatus = !rsi14ChangeAvailable ? 'N/A'
      : rsi14Difference > RSI14_CHANGE_EPSILON ? 'STRENGTHENING'
      : rsi14Difference < -RSI14_CHANGE_EPSILON ? 'WEAKENING'
      : 'UNCHANGED';
    const rsi14Change = {
      available: rsi14ChangeAvailable,
      status: rsi14ChangeStatus,
      // Keep the legacy property for existing table/filter consumers, but it
      // now contains the fixed session reference rather than the prior candle.
      previousClosedRSI14: Number.isFinite(referenceRSI14) ? referenceRSI14 : null,
      referenceRSI14: Number.isFinite(referenceRSI14) ? referenceRSI14 : null,
      currentRunningRSI14: Number.isFinite(currentRunningRSI14) ? currentRunningRSI14 : null,
      difference: rsi14Difference,
      previousClosedTimestamp: referenceCandleIndex >= 0 ? tfCandles[referenceCandleIndex].timestamp : null,
      referenceTimestamp: referenceCandleIndex >= 0 ? tfCandles[referenceCandleIndex].timestamp : null,
      currentRunningTimestamp: currentRunningCandleIndex >= 0 ? tfCandles[currentRunningCandleIndex].timestamp : null,
      referenceType: tf === '1d'
        ? 'FIRST DAILY CANDLE OF PREVIOUS UTC MONTH'
        : tf === '1M'
        ? 'LAST COMPLETED MONTH'
        : 'PREVIOUS PH SESSION 07:45–08:00 CLOSE'
    };
    const rsi14Zone = Number.isFinite(latestRSI14)
      ? latestRSI14 > 50 ? 'ABOVE 50' : latestRSI14 < 50 ? 'BELOW 50' : 'AT 50'
      : 'N/A';

    const hasEMATouch = (items: { c: Candle; index: number }[], emaValues: number[]) =>
      items.some(({ c, index }) =>
        Number.isFinite(emaValues[index]) &&
        c.low <= emaValues[index] && c.high >= emaValues[index]
      );

    const ema100Available = Number.isFinite(tfEMA100.at(-1));
    const ema200Available = Number.isFinite(tfEMA200.at(-1));
    const ema100CurrentTouch = currentSessionIndexed.length && ema100Available
      ? hasEMATouch(currentSessionIndexed, tfEMA100) : null;
    const ema100PreviousTouch = previousSessionIndexed.length && ema100Available
      ? hasEMATouch(previousSessionIndexed, tfEMA100) : null;
    const ema200CurrentTouch = currentSessionIndexed.length && ema200Available
      ? hasEMATouch(currentSessionIndexed, tfEMA200) : null;
    const ema200PreviousTouch = previousSessionIndexed.length && ema200Available
      ? hasEMATouch(previousSessionIndexed, tfEMA200) : null;

    // Latest historical EMA70/EMA200 crossover on this timeframe.
    let latestCrossover: any = null;
    for (let i = tfCandles.length - 2; i >= 0; i--) {
      const previous70 = tfEMA70[i];
      const previous200 = tfEMA200[i];
      const current70 = tfEMA70[i + 1];
      const current200 = tfEMA200[i + 1];
      if (![previous70, previous200, current70, current200].every(Number.isFinite)) continue;
      if ((previous70 <= previous200 && current70 > current200) ||
          (previous70 >= previous200 && current70 < current200)) {
        latestCrossover = {
          direction: current70 > current200 ? 'BULLISH' : 'BEARISH',
          price: tfCandles[i + 1].close,
          timestamp: tfCandles[i + 1].timestamp
        };
        break;
      }
    }

    multiTimeframeAlignment[tf] = {
      mainTrend: tfMainTrend?.trend ?? null,
      positionSignal,
      countertrendType,
      previousClose,
      alignment: aligned === null ? 'N/A' : aligned ? 'TREND ALIGNED' : 'COUNTERTREND',
      aligned,
      bullishBreakout,
      bearishBreakout,
      latestRSI14: Number.isFinite(latestRSI14) ? latestRSI14 : null,
      rsi14Change,
      rsi14Zone,
      ema100CurrentTouch,
      ema100PreviousTouch,
      ema200CurrentTouch,
      ema200PreviousTouch,
      latestCrossover,
      previousSessionHigh,
      previousSessionLow,
      bearishDivergence,
      bullishDivergence,
      previousSessionDivergence,
      previousSessionBreakout,
      currentMonthlyExtremeBreakout,
      possibleReversal,
      confirmedReversal
    };
  } catch (err: any) {
    console.warn(`${symbol} ${tf} metrics unavailable:`, err?.message || err);
    multiTimeframeAlignment[tf] = {
      mainTrend: null, positionSignal: null, countertrendType: 'N/A', previousClose: null,
      alignment: 'N/A', aligned: null, bullishBreakout: null, bearishBreakout: null,
      latestRSI14: null, rsi14Change: { available: false, status: 'N/A', previousClosedRSI14: null, referenceRSI14: null, currentRunningRSI14: null, difference: null, previousClosedTimestamp: null, referenceTimestamp: null, currentRunningTimestamp: null, referenceType: 'N/A' }, rsi14Zone: 'N/A',
      ema100CurrentTouch: null, ema100PreviousTouch: null,
      ema200CurrentTouch: null, ema200PreviousTouch: null, latestCrossover: null, previousSessionHigh: null, previousSessionLow: null,
      bearishDivergence: { available: false, divergence: false, type: 'bearish', previousPrice: null, currentPrice: null, previousRSI: null, currentRSI: null, previousTimestamp: null, currentTimestamp: null },
      bullishDivergence: { available: false, divergence: false, type: 'bullish', previousPrice: null, currentPrice: null, previousRSI: null, currentRSI: null, previousTimestamp: null, currentTimestamp: null },
      previousSessionDivergence: { available: false, bearish: false, bullish: false, signal: 'N/A', previousSessionHigh: null, priorSessionHigh: null, previousSessionLow: null, priorSessionLow: null, previousSessionRSI: null, priorSessionRSI: null, previousSessionTimestamp: null, priorSessionTimestamp: null },
      previousSessionBreakout: { available: false, bearish: false, bullish: false, highBreakout: false, lowBreakout: false, both: false, signal: 'N/A', previousSessionHigh: null, previousSessionLow: null, priorSessionHigh: null, priorSessionLow: null, previousSessionTimestamp: null, priorSessionTimestamp: null },
      currentMonthlyExtremeBreakout: { available: false, bearish: false, bullish: false, highBreakout: false, lowBreakout: false, both: false, signal: 'N/A', currentMonthHigh: null, currentMonthLow: null, previousMonthHigh: null, previousMonthLow: null, currentMonthTimestamp: null, previousMonthTimestamp: null },
      possibleReversal: { available: false, signal: 'N/A', mainTrend: null, previousPrice: null, breakoutPrice: null, rsiExtreme: null, currentRSI: null, priceTimestamp: null, rsiExtremeTimestamp: null, currentRSITimestamp: null },
      confirmedReversal: { available: false, signal: 'N/A', close: null, rsi14: null, ema14: null, ema50: null, ema70: null, ema100: null, ema200: null, timestamp: null },
      currentSessionRsi14Extremes: { available: false, min: null, minTime: null, max: null, maxTime: null, sampleCount: 0 },
      previousSessionRsi14Extremes: { available: false, min: null, minTime: null, max: null, maxTime: null, sampleCount: 0 }
    };
  }
}

// 4H is the structural base: combine confirmed 4H swing pivots, EMA14/50/70/100/200,
// and the previous PH 08:00–08:00 session extremes into confluence zones.
// 15M rejection is evaluated ONLY on completed 15M candles.
const fourHourLoaded = loadedTimeframes.find(x => x.tf === '4h');
const fifteenMinuteLoaded = loadedTimeframes.find(x => x.tf === '15m');
let fourHourSupportResistance: any = { available: false, reason: '4H data unavailable', trend: null, support: null, resistance: null, rsi14: null, volumeRatio: null };
let strict15MRejection: any = { available: false, status: 'N/A', direction: 'N/A', level: null, rsi14: null, wickRatio: null, timestamp: null, reason: '15M data unavailable', strength: null };
let fifteenMinuteTrendline: any = { available: false, status: 'UNAVAILABLE', side: '—', direction: '—', points: 0, linePrice: null, zonePrice: null, reason: '15M data unavailable' };
let fifteenMinuteReversal: any = { available: false, status: 'UNAVAILABLE', direction: 'NONE', pattern: '—', zone: '—', score: null, confirmations: [], reason: '15M data unavailable' };
let fifteenMinuteRsi14: number[] = [];
if (fourHourLoaded && !fourHourLoaded.error && fourHourLoaded.tfCandles.length >= 205) {
  const fourHCandles = fourHourLoaded.tfCandles;
  const fourHCloses = fourHCandles.map(c => c.close);
  const fourHEma14 = calculateEMA(fourHCloses, 14);
  const fourHEma50 = calculateEMA(fourHCloses, 50);
  const fourHEma70 = calculateEMA(fourHCloses, 70);
  const fourHEma100 = calculateEMA(fourHCloses, 100);
  const fourHEma200 = calculateEMA(fourHCloses, 200);
  const fourHRsi14 = calculateRSI(fourHCloses, 14);
  const fourH = multiTimeframeAlignment['4h'] ?? {};
  fourHourSupportResistance = buildCombined4HLevels({
    candles: fourHCandles, ema14: fourHEma14, ema50: fourHEma50, ema70: fourHEma70,
    ema100: fourHEma100, ema200: fourHEma200, rsi14: fourHRsi14,
    mainTrend: fourH.mainTrend ? { trend: fourH.mainTrend } : null,
    currentPrice, previousSessionHigh: fourH.previousSessionHigh ?? null,
    previousSessionLow: fourH.previousSessionLow ?? null,
    bullishDivergence: fourH.bullishDivergence?.divergence === true,
    bearishDivergence: fourH.bearishDivergence?.divergence === true
  });
}
if (fifteenMinuteLoaded && !fifteenMinuteLoaded.error && fifteenMinuteLoaded.tfCandles.length >= 30) {
  const fifteenCandles = fifteenMinuteLoaded.tfCandles;
  const fifteenRsi14 = calculateRSI(fifteenCandles.map(c => c.close), 14);
  fifteenMinuteRsi14 = fifteenRsi14;
  // Session extremes use the same 15m RSI14 series and exact PH 08:00–08:00
  // boundaries already used by the scanner. Current session excludes the
  // still-forming 15m candle; previous session is fully closed.
  var currentSessionRsi14Extremes = calculateSessionRsiExtremes(
    fifteenCandles, fifteenRsi14,
    lowerTimeframePhSession.sessionStart,
    lowerTimeframePhSession.sessionEnd,
    nowMs
  );
  var previousSessionRsi14Extremes = calculateSessionRsiExtremes(
    fifteenCandles, fifteenRsi14,
    lowerTimeframePhSession.prevSessionStart,
    lowerTimeframePhSession.prevSessionEnd,
    nowMs
  );
  // Table 4 / Table 5 strict rejection analysis is performed only when either
  // specialist table is requested. The shared 15M trendline/reversal remains
  // active because the main scanner also displays those signals.
  if (srRejectionEnabledRef.current || zoneTradeEnabledRef.current) {
    strict15MRejection = detectStrict15MRejection({
      candles: fifteenCandles, rsi14: fifteenRsi14,
      levels: fourHourSupportResistance, currentPrice
    });
  }
  fifteenMinuteTrendline = detect15MZoneTrendline({
    candles: fifteenCandles, rsi14: fifteenRsi14, levels: fourHourSupportResistance
  });
  fifteenMinuteReversal = detect15MZoneReversalPattern({
    candles: fifteenCandles, rsi14: fifteenRsi14, levels: fourHourSupportResistance, trendline: fifteenMinuteTrendline
  });
}
const zoneTradePlan = zoneTradeEnabledRef.current
  ? buildZoneTradePlan(strict15MRejection, fourHourSupportResistance, currentPrice, fifteenMinuteLoaded?.tfCandles ?? [], { ...fifteenMinuteReversal, rsiSeries: fifteenMinuteRsi14 }, fifteenMinuteTrendline)
  : { available: false, status: 'NOT ANALYZED', reason: 'Open Table 5 and select Analyze to calculate this plan' };

const availableAlignmentCount = alignmentTimeframes.filter(tf => multiTimeframeAlignment[tf]?.aligned !== null).length;
const alignedTimeframeCount = alignmentTimeframes.filter(tf => multiTimeframeAlignment[tf]?.aligned === true).length;
const overallMultiTimeframeAlignment = availableAlignmentCount
  ? `${alignedTimeframeCount}/${alignmentTimeframes.length} ALIGNED (${availableAlignmentCount}/${alignmentTimeframes.length} DATA)` : 'N/A';

const dailyLoaded = loadedTimeframes.find(x => x.tf === '1d');
const dailyReversal = dailyReversalEnabledRef.current
  ? (dailyLoaded && !dailyLoaded.error
      ? detectClosedDailyReversal(dailyLoaded.tfCandles)
      : { available:false, pattern:'1D DATA UNAVAILABLE', direction:'NONE', score:null, status:'NO DATA', candleTime:null, close:null, rsi14:null, ema14:null, ema50:null, ema200:null, volumeRatio:null, wickRatio:null, reason:dailyLoaded?.error ?? 'Daily candles unavailable' })
  : { available:false, pattern:'NOT ANALYZED', direction:'NONE', score:null, status:'NOT ANALYZED', candleTime:null, close:null, rsi14:null, ema14:null, ema50:null, ema200:null, volumeRatio:null, wickRatio:null, reason:'Open Table 6 and select Analyze to calculate daily reversal patterns' };

// === 1D TWO PREVIOUS RED CLOSES ===
// Only the two most recent COMPLETED Binance 1D candles are evaluated.
// The current/forming 1D candle is deliberately excluded so the signal
// cannot flip while today's candle is still open.
let oneDayTwoPreviousRedCloses: boolean | null = null;
let oneDayPreviousRedCloseCount = 0;

if (interval === '1d') {
  const completedDailyCandles = candles.filter((candle) =>
    Number.isFinite(candle.closeTime) && candle.closeTime <= nowMs
  );

  const previousDailyCandles = completedDailyCandles.slice(-2);
  oneDayPreviousRedCloseCount = previousDailyCandles.filter(
    (candle) => candle.close < candle.open
  ).length;

  oneDayTwoPreviousRedCloses =
    previousDailyCandles.length === 2 && oneDayPreviousRedCloseCount === 2;
}


// PRESERVED FOR FUTURE USE — DISABLED.
// The original 1D three-point RSI divergence implementation is retained in
// the prior source ZIP. Its pivot scan is not run during normal scanning.
const oneDayThreePointBearishDivergence = {
  divergence: false, status: 'DISABLED' as const, pivots: [],
  priceAscending: false, rsiDescending: false, ema14Confirmed: false,
  windowSize: 20,
  message: 'Disabled to reduce scanner workload; preserved for future use'
};
       
	const bullishBreakout = todaysHighestHigh !== null && prevSessionHigh !== null && todaysHighestHigh > prevSessionHigh;
        const bearishBreakout = todaysLowestLow !== null && prevSessionLow !== null && todaysLowestLow < prevSessionLow;
        const breakout = bullishBreakout || bearishBreakout;
	      
          const failedBullishBreak =
    todaysHighestHigh !== null &&
    prevSessionHigh !== null &&
    todaysHighestHigh <= prevSessionHigh;

  const failedBearishBreak =
    todaysLowestLow !== null &&
    prevSessionLow !== null &&
    todaysLowestLow >= prevSessionLow;

  // Combined Breakout Fail is YES only when BOTH boundaries failed.
// Wicks count because session high/low are used; no close confirmation is required.
const highBreakoutFail = failedBullishBreak;
const lowBreakoutFail = failedBearishBreak;
const breakoutFailure = highBreakoutFail && lowBreakoutFail;

  // Optional: Add test failure signal
  const getTestThreshold = (price: number): number => {
  if (price > 10000) return price * 0.00005;     // 0.005% for BTC/ETH
  if (price > 1000) return price * 0.0001;       // 0.01%
  if (price > 1) return price * 0.001;           // 0.1%
  return price * 0.01;                           // 1% for sub-$1 coins
};
        
  const testedPrevHigh =
  todaysHighestHigh !== null &&
  prevSessionHigh !== null &&
  Math.abs(todaysHighestHigh - prevSessionHigh) <= getTestThreshold(prevSessionHigh) &&
  todaysHighestHigh <= prevSessionHigh;

const testedPrevLow =
  todaysLowestLow !== null &&
  prevSessionLow !== null &&
  Math.abs(todaysLowestLow - prevSessionLow) <= getTestThreshold(prevSessionLow) &&
  todaysLowestLow >= prevSessionLow;

  let breakoutTestSignal = '';
  if (testedPrevHigh) breakoutTestSignal = '🟡 Tested & Failed to Break Previous High';
  else if (testedPrevLow) breakoutTestSignal = '🟡 Tested & Failed to Break Previous Low';


// Utility to generate UTC timestamp at specific hour
const getUTCMillis = (year: number, month: number, date: number, hour: number, minute: number) => {
  return Date.UTC(year, month, date, hour, minute);
};

// Philippine trading session: 08:00 Asia/Manila = 00:00 UTC.
// Use UTC timestamps only so device timezone settings cannot shift session boundaries.
const getLastNSessionStartTimes = (n: number): number[] => {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const date = now.getUTCDate();

  const todayPHSessionStartUTC = getUTCMillis(year, month, date, 0, 0);
  const isAfterPHSessionStart = now.getTime() >= todayPHSessionStartUTC;
  const baseDate = isAfterPHSessionStart ? date : date - 1;

  const sessionStarts: number[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const sessionDate = baseDate - i;
    sessionStarts.push(getUTCMillis(year, month, sessionDate, 0, 0));
  }

  return sessionStarts;
};

// Extract highs per session
const getRecentSessionHighs = (
  ohlcvData: { timestamp: number; high: number }[],
  sessionStartTimes: number[]
): number[] => {
  return sessionStartTimes.map((start, i) => {
    const end = i < sessionStartTimes.length - 1 ? sessionStartTimes[i + 1] : Infinity;
    const candles = ohlcvData.filter(c => c.timestamp >= start && c.timestamp < end);
    return candles.length ? Math.max(...candles.map(c => c.high)) : 0;
  });
};

// Extract lows per session
const getRecentSessionLows = (
  ohlcvData: { timestamp: number; low: number }[],
  sessionStartTimes: number[]
): number[] => {
  return sessionStartTimes.map((start, i) => {
    const end = i < sessionStartTimes.length - 1 ? sessionStartTimes[i + 1] : Infinity;
    const candles = ohlcvData.filter(c => c.timestamp >= start && c.timestamp < end);
    return candles.length ? Math.min(...candles.map(c => c.low)) : Infinity;
  });
};

// Detect top pattern types
const detectTopPatterns = (highs: number[]) => {
  const recentTop = highs.at(-1);
  const previousTops = highs.slice(0, -1).filter(h => h > 0);

  if (!recentTop || recentTop === 0 || previousTops.length === 0) {
    return { isDoubleTop: false, isDescendingTop: false, isDoubleTopFailure: false };
  }

  const lastTop = previousTops.at(-1);
  const tolerance = 0.01; // 1%

  const isDoubleTop =
    Math.abs(recentTop - lastTop!) / lastTop! < tolerance &&
    recentTop < Math.max(...previousTops);

  const isDescendingTop = previousTops
    .slice(-3)
    .every((h, i, arr) => i === 0 || h < arr[i - 1]);

  const isDoubleTopFailure = recentTop > Math.max(...previousTops);

  return { isDoubleTop, isDescendingTop, isDoubleTopFailure };
};

// Detect bottom pattern types
const detectBottomPatterns = (lows: number[]) => {
  const recentLow = lows.at(-1);
  const previousLows = lows.slice(0, -1).filter(l => l < Infinity);

  if (!recentLow || recentLow === Infinity || previousLows.length === 0) {
    return { isDoubleBottom: false, isAscendingBottom: false, isDoubleBottomFailure: false };
  }

  const lastLow = previousLows.at(-1);
  const tolerance = 0.01; // 1%

  const isDoubleBottom =
    Math.abs(recentLow - lastLow!) / lastLow! < tolerance &&
    recentLow > Math.min(...previousLows);

  const isAscendingBottom = previousLows
    .slice(-3)
    .every((l, i, arr) => i === 0 || l > arr[i - 1]);

  const isDoubleBottomFailure = recentLow < Math.min(...previousLows);

  return { isDoubleBottom, isAscendingBottom, isDoubleBottomFailure };
};

// === Usage ===
const sessionStartTimes = getLastNSessionStartTimes(2);
const sessionHighs = getRecentSessionHighs(candles, sessionStartTimes);
const sessionLows = getRecentSessionLows(candles, sessionStartTimes);

const { isDoubleTop, isDescendingTop, isDoubleTopFailure } = detectTopPatterns(sessionHighs);
const { isDoubleBottom, isAscendingBottom, isDoubleBottomFailure } = detectBottomPatterns(sessionLows);

// Debug pattern detection
console.log({
  sessionHighs,
  sessionLows,
  isDoubleTop,
  isDescendingTop,
  isDoubleTopFailure,
  isDoubleBottom,
  isAscendingBottom,
  isDoubleBottomFailure
});

const ema14InsideResults = isEMA14InsideRange(ema14, ema70, ema200, 5);
const ema50InsideResults = isEMA50InsideEMA100EMA200Range(ema50, ema100, ema200, 5);	      

const gap = getCurrentEMAGapPercentage(closes, 14, 70);
const gap1 = getCurrentEMAGapPercentage(closes, 70, 200);	      

	      const nearEMA14 = closes.slice(-3).some(c => Math.abs(c - lastEMA14) / c < 0.002);          
const nearEMA70 = closes.slice(-3).some(c => Math.abs(c - lastEMA70) / c < 0.002);
const nearEMA200 = closes.slice(-3).some(c => Math.abs(c - lastEMA200) / c < 0.002);


const ema14Bounce = nearEMA14 && lastClose > lastEMA14;         	      
const ema70Bounce = nearEMA70 && lastClose > lastEMA70;
const ema200Bounce = nearEMA200 && lastClose > lastEMA200;
const { sessionStart: emaCrossSessionStart, sessionEnd: emaCrossSessionEnd } = getSessions('1d');
const ema70200Cross = detectLatestEMA70200SessionCross(candles, ema70, ema200, emaCrossSessionStart, emaCrossSessionEnd);

// TRUE EMA200 TOUCH — exact 08:00 -> 08:00 PH session.
// Each 15m candle is tested against the EMA200 calculated for THAT candle.
// A touch exists when the candle's actual price range intersects EMA200:
//     candle.low <= candleEMA200 <= candle.high
// No comparison against the latest EMA200 and no close-proximity approximation.
const touchedEMA200Today = candlesToday.some((candle) => {
  const candleIndex = candles.indexOf(candle);
  const candleEMA200 = ema200[candleIndex];

  return Number.isFinite(candleEMA200) &&
    candle.low <= candleEMA200 &&
    candle.high >= candleEMA200;
});

// TRUE EMA100 TOUCH — same strict Philippines session as EMA200: 08:00 today
// inclusive to 08:00 tomorrow exclusive. EMA100 is calculated independently
// from this scan timeframe's own candle closes; each candle is checked against
// its matching EMA100 value. Only completed candles in candlesToday count.
const touchedEMA100Today = candlesToday.some((candle) => {
  const candleIndex = candles.indexOf(candle);
  const candleEMA100 = ema100[candleIndex];

  return Number.isFinite(candleEMA100) &&
    candle.low <= candleEMA100 &&
    candle.high >= candleEMA100;
});

// PREVIOUS SESSION EMA200 TOUCH — exact previous PH 08:00 -> current PH 08:00 session.
// Each completed previous-session candle is tested against its matching EMA200 value.
const touchedEMA200PreviousSession = candlesPrev.some((candle) => {
  const candleIndex = candles.indexOf(candle);
  const candleEMA200 = ema200[candleIndex];

  return Number.isFinite(candleEMA200) &&
    candle.low <= candleEMA200 &&
    candle.high >= candleEMA200;
});

// PREVIOUS SESSION EMA100 TOUCH — same exact previous PH session boundary.
const touchedEMA100PreviousSession = candlesPrev.some((candle) => {
  const candleIndex = candles.indexOf(candle);
  const candleEMA100 = ema100[candleIndex];

  return Number.isFinite(candleEMA100) &&
    candle.low <= candleEMA100 &&
    candle.high >= candleEMA100;
});

// Legacy selected-timeframe divergence preparation is dormant. The reusable
// detector functions remain above; active calculations now run once per
// timeframe inside multiTimeframeAlignment using the already-loaded candles.


// EMA200 pullback setup removed; standard EMA200 touch/crossover calculations remain active.

// === Extract volumes from each session ===
// Dormant legacy divergence preparation/logging removed from runtime.

	      
// PRESERVED FOR FUTURE USE — DISABLED: volume-divergence detector functions
// remain in the source but are not executed during normal scanning.
const bearishVolumeDivergence = { divergence: false };
const bullishVolumeDivergence = { divergence: false };
	      
// Dormant legacy divergence preparation/logging removed from runtime.

const prevVolumesWithColor = candlesPrev.map(candle => {
  const color = candle.close > candle.open
    ? 'green'
    : candle.close < candle.open
    ? 'red'
    : 'neutral';
  return {
    ...candle,
    volumeColor: color,
  };
});
	      

// === Step 3: Find the highest volume candle ===
const highestVolumeCandlePrev = prevVolumesWithColor.reduce((max, curr) =>
  curr.volume > max.volume ? curr : max
, prevVolumesWithColor[0]); // Provide initial value to avoid reduce crash

// === Step 4: Log or use the color ===
if (highestVolumeCandlePrev) {
  const highestVolumeColorPrev = highestVolumeCandlePrev.volumeColor;
  console.log('🔴 Highest Volume (Yesterday):', highestVolumeCandlePrev.volume);
  console.log('🟢 Color:', highestVolumeColorPrev);
} else {
  console.log('No candles found in previous session.');
}

const highestVolumeColorPrev = highestVolumeCandlePrev?.volumeColor ?? 'neutral';	  

// === Step 5: Detect volume spike in current session ===
const avgPrevVolume =
  candlesPrev.reduce((sum, c) => sum + c.volume, 0) / candlesPrev.length;

const latestCandle = candles[candles.length - 1];
const recentVolume = latestCandle?.volume ?? 0;

const isVolumeSpike = recentVolume > avgPrevVolume * 1.5; // You can tweak 1.5 threshold	      

// ✅ Engulfing Candle Pattern Detection in Today’s Session
const engulfingPatterns = [];

// Step 1: Get session-wide high/low and their indices
let sessionHigh = -Infinity;
let sessionLow = Infinity;
let sessionHighIndex = -1;
let sessionLowIndex = -1;

candlesToday.forEach((candle, idx) => {
  if (candle.high > sessionHigh) {
    sessionHigh = candle.high;
    sessionHighIndex = idx;
  }
  if (candle.low < sessionLow) {
    sessionLow = candle.low;
    sessionLowIndex = idx;
  }
});

// Step 2: Scan for engulfing patterns *only after* the high/low occurred
for (let i = 1; i < candlesToday.length - 1; i++) {
  const prev = candlesToday[i - 1];
  const curr = candlesToday[i];
  const next = candlesToday[i + 1];

  const isPrevBearish = prev.close < prev.open;
  const isCurrBullish = curr.close > curr.open;
  const isNextBullish = next.close > next.open;

  const isPrevBullish = prev.close > prev.open;
  const isCurrBearish = curr.close < curr.open;
  const isNextBearish = next.close < next.open;

  const bullishEngulfing =
    isPrevBearish &&
    isCurrBullish &&
    curr.open < prev.close &&
    curr.close > prev.open;

  const bearishEngulfing =
    isPrevBullish &&
    isCurrBearish &&
    curr.open > prev.close &&
    curr.close < prev.open;

  // ✅ Apply condition: pattern must come after the high or low
  const bullishConfirmed =
    bullishEngulfing &&
    isNextBullish &&
    next.close > curr.close &&
    i > sessionHighIndex;

  const bearishConfirmed =
    bearishEngulfing &&
    isNextBearish &&
    next.close < curr.close &&
    i > sessionLowIndex;

  if (bullishConfirmed) {
    engulfingPatterns.push({ index: i, type: 'bullishConfirmed', candle: curr, confirm: next });
  } else if (bearishConfirmed) {
    engulfingPatterns.push({ index: i, type: 'bearishConfirmed', candle: curr, confirm: next });
  }
}

const hasBullishEngulfing = engulfingPatterns.some(p => p.type === 'bullishConfirmed');
const hasBearishEngulfing = engulfingPatterns.some(p => p.type === 'bearishConfirmed');

// Sample component using the above
   const latestRSI = rsi14.at(-1);

const ema200Value = ema200[ema200.length - 1];
	      
let gapFromLowToEMA200 = null;
let gapFromHighToEMA200 = null;

if (todaysLowestLow !== null && ema200Value > 0) {
  gapFromLowToEMA200 = ((ema200Value - todaysLowestLow) / ema200Value) * 100;
}

if (todaysHighestHigh !== null && ema200Value > 0) {
  gapFromHighToEMA200 = ((todaysHighestHigh - ema200Value) / ema200Value) * 100;
}

const currentRSI = rsi14.at(-1);
          const prevHighIdx = highs.lastIndexOf(prevSessionHigh!);
          const prevLowIdx = lows.lastIndexOf(prevSessionLow!);
          const prevHighRSI = prevHighIdx !== -1 ? rsi14[prevHighIdx] : null;
          const prevLowRSI = prevLowIdx !== -1 ? rsi14[prevLowIdx] : null;
	  
const { level, type, crossoverPrice } = findRelevantLevel(ema14, ema70, closes, highs, lows, trend);
          const highestHigh = Math.max(...highs);
          const lowestLow = Math.min(...lows);
          const inferredLevel = trend === 'bullish' ? highestHigh : lowestLow;
          const inferredLevelType = trend === 'bullish' ? 'resistance' : 'support';

          // PRESERVED FOR FUTURE USE — DISABLED. This code is intentionally
          // commented out because there is no current divergence-from-level output.
          /*
          let divergenceFromLevel = false;
          let divergenceFromLevelType: 'bullish' | 'bearish' | null = null;
          if (type && level !== null) {
            const levelIdx = closes.findIndex(c => Math.abs(c - level) / c < 0.002);
            if (levelIdx !== -1) {
              const pastRSI = rsi14[levelIdx];
              if (type === 'resistance' && lastClose > level && currentRSI! < pastRSI) {
                divergenceFromLevel = true;
                divergenceFromLevelType = 'bearish';
              } else if (type === 'support' && lastClose < level && currentRSI! > pastRSI) {
                divergenceFromLevel = true;
                divergenceFromLevelType = 'bullish';
              }
            }
          }
          */
          let divergenceFromLevel = false;
          let divergenceFromLevelType: 'bullish' | 'bearish' | null = null;

          if (type && level !== null) {
            const levelIdx = closes.findIndex(c => Math.abs(c - level) / c < 0.002);
            if (levelIdx !== -1) {
              const pastRSI = rsi14[levelIdx];
              if (type === 'resistance' && lastClose > level && currentRSI! < pastRSI) {
                divergenceFromLevel = true;
                divergenceFromLevelType = 'bearish';
              } else if (type === 'support' && lastClose < level && currentRSI! > pastRSI) {
                divergenceFromLevel = true;
                divergenceFromLevelType = 'bullish';
              }
            }
          }

	  
const isAscendingRSI = (rsi: number[], window = 3): boolean => {
  const len = rsi.length;
  if (len < window) return false;

  for (let i = len - window; i < len - 1; i++) {
    if (rsi[i] >= rsi[i + 1]) {
      return false;
    }
  }
  return true;
};

const isDescendingRSI = (rsi: number[], window = 3): boolean => {
  const len = rsi.length;
  if (len < window) return false;

  for (let i = len - window; i < len - 1; i++) {
    if (rsi[i] <= rsi[i + 1]) {
      return false;
    }
  }
  return true;
};
	      
type BearishSignalInfo = {
  signal: true;
  entry: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
} | null;

/**
 * Detect Bullish to Bearish Reversal Signal (return full SL/TP trade plan)
 */
const detectBullishToBearish = (
  ema14: number[],
  ema70: number[],
  ema200: number[],
  rsi14: number[],
  lows: number[],
  highs: number[],
  closes: number[],
  opens: number[] // ✅ Added for trend detection
): BearishSignalInfo => {
  const len = closes.length;
  if (len < 10) return null;

  const i = len - 1;
  const close = closes[i];
  const ema70Value = ema70[i];
  const ema200Value = ema200[i];

  // ✅ Must be in a bullish main trend
  const trendResult = getMainTrend(ema70, ema200, closes, opens, highs, lows);
  const isBullishTrend = trendResult.trend === 'bullish';
  if (!isBullishTrend) return null;

  // ❌ Reject if RSI is still climbing (structure not exhausted)
  if (isAscendingRSI(rsi14, 3)) return null;

  // ✅ Detect EMA14 > EMA70 crossover (recent bullish structure)
  let crossoverIndex = -1;
  for (let j = len - 10; j >= 1; j--) {
    if (ema14[j] <= ema70[j] && ema14[j + 1] > ema70[j + 1]) {
      crossoverIndex = j + 1;
      break;
    }
  }

  if (crossoverIndex === -1) return null;

  const crossoverLow = lows[crossoverIndex];
  const crossoverRSI = rsi14[crossoverIndex];
  let lastHigh: number | null = null;

  for (let k = crossoverIndex + 1; k < len - 1; k++) {
    const nearEMA70 = highs[k] >= ema70[k] && lows[k] <= ema70[k];
    const closeAboveEMA70 = closes[k] > ema70[k];

    const fallingRSI = rsi14[k] < crossoverRSI;
    const rsiBelow50 = rsi14[k] < 50;
    const belowCrossoverLow = closes[k] < crossoverLow;

    const currentHigh = highs[k];
    const isDescendingHigh = lastHigh !== null && currentHigh < lastHigh;

    if (nearEMA70 || closeAboveEMA70) {
      if (lastHigh === null || currentHigh < lastHigh) {
        lastHigh = currentHigh;
      }

      const finalClose = closes[len - 1];
      const finalEMA14 = ema14[len - 1];

      const descendingCloseBelowEMA14 = finalClose < finalEMA14;
      const descendingCurrentRSI = isDescendingRSI(rsi14.slice(0, len), 3);

      const triggerCandle =
        isDescendingHigh &&
        fallingRSI &&
        rsiBelow50 &&
        belowCrossoverLow &&
        descendingCloseBelowEMA14 &&
        descendingCurrentRSI;

      if (triggerCandle) {
        const entry = lows[k] - lows[k] * 0.001;
        const stopLoss = lastHigh!;

        if (stopLoss <= entry) return null;

        const risk = stopLoss - entry;
        const tp1 = entry - risk;
        const tp2 = entry - 2 * risk;

        return {
          signal: true,
          entry,
          stopLoss,
          tp1,
          tp2,
        };
      }
    }
  }

  return null;
};
        
type BullishSignalInfo = {
  signal: true;
  entry: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
} | null;

/**
 * Detects a bullish reversal after a bearish trend.
 */
const detectBearishToBullish = (
  ema14: number[],
  ema70: number[],
  ema200: number[],
  rsi14: number[],
  lows: number[],
  highs: number[],
  closes: number[],
  opens: number[] // ✅ Required for trend detection
): BullishSignalInfo => {
  const len = closes.length;
  if (len < 10) return null;

  const i = len - 1;
  const close = closes[i];
  const ema70Value = ema70[i];
  const ema200Value = ema200[i];

  // ✅ Require the main trend to be bearish
  const trendResult = getMainTrend(ema70, ema200, closes, opens, highs, lows);
  const isBearishTrend = trendResult.trend === 'bearish';
  if (!isBearishTrend) return null;

  // ❌ Invalidate if RSI is falling
  if (isDescendingRSI(rsi14.slice(0, i + 1), 3)) return null;

  // ✅ Find recent EMA14 < EMA70 crossover
  let crossoverIndex = -1;
  for (let j = len - 10; j >= 1; j--) {
    if (ema14[j] >= ema70[j] && ema14[j + 1] < ema70[j + 1]) {
      crossoverIndex = j + 1;
      break;
    }
  }

  if (crossoverIndex === -1) return null;

  const crossoverHigh = highs[crossoverIndex];
  const crossoverRSI = rsi14[crossoverIndex];
  let lastLow: number | null = null;

  for (let k = crossoverIndex + 1; k < len - 1; k++) {
    const nearEMA70 = highs[k] >= ema70[k] && lows[k] <= ema70[k];
    const closeBelowEMA70 = closes[k] < ema70[k];
    const rsi = rsi14[k];

    const risingRSI = rsi > crossoverRSI;
    const rsiAbove50 = rsi > 50;
    const closeAboveCrossoverHigh = closes[k] > crossoverHigh;

    const currentLow = lows[k];
    const isAscendingLow = lastLow !== null && currentLow > lastLow;

    if (nearEMA70 || closeBelowEMA70) {
      if (lastLow === null || currentLow > lastLow) {
        lastLow = currentLow;
      }

      const finalClose = closes[len - 1];
      const finalEMA14 = ema14[len - 1];
      const closingAboveEMA14 = finalClose > finalEMA14;
      const ascendingRSI = isAscendingRSI(rsi14.slice(0, len), 3);

      const triggerCandle =
        isAscendingLow &&
        risingRSI &&
        rsiAbove50 &&
        closeAboveCrossoverHigh &&
        closingAboveEMA14 &&
        ascendingRSI;

      if (triggerCandle) {
        const entry = highs[len - 1] + highs[len - 1] * 0.001;
        const stopLoss = lastLow!;

        if (stopLoss >= entry) return null;

        const risk = entry - stopLoss;
        const tp1 = entry + risk;
        const tp2 = entry + 2 * risk;

        return {
          signal: true,
          entry,
          stopLoss,
          tp1,
          tp2,
        };
      }
    }
  }

  return null;
};


    
// Usage
  const bullishReversal = Number.isFinite(ema200.at(-1)) ? detectBullishToBearish(
  ema14,
  ema70,
ema200,	  
  rsi14,
  lows,
  highs,
  closes,
opens,	  
) : null;


const bearishReversal = Number.isFinite(ema200.at(-1)) ? detectBearishToBullish(
  ema14,
  ema70,
ema200,	
  rsi14,
  highs,
  lows,
  closes,
opens,	
) : null;


        
const touchedEMA14 = (price: number, ema14: number, margin = 0.0015): boolean => {
  return Math.abs(price - ema14) / ema14 <= margin;
};

const isAscendingLowOnEMA14Touch = (lows: number[], ema14: number[]): boolean => {
  const len = lows.length;
  const latestIndex = len - 1;
  if (!touchedEMA14(lows[latestIndex], ema14[latestIndex])) return false;

  for (let i = latestIndex - 1; i >= 0; i--) {
    if (touchedEMA14(lows[i], ema14[i])) {
      return lows[latestIndex] > lows[i];
    }
  }
  return false;
};

type BullishSpikeSignal = {
  signal: true;
  entry: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
} | null;

/**
 * Main function to detect bullish spike signals with trade levels.
 */
const detectBullishSpike = (
  ema14: number[],
  ema70: number[],
  ema200: number[],
  rsi14: number[],
  lows: number[],
  highs: number[],
  closes: number[],
  opens: number[],
  bullishBreakout: boolean,
  bearishBreakout: boolean
): BullishSpikeSignal => {
  const len = closes.length;
  if (len < 10) return null;

  const close = closes[len - 1];
  const currentLow = lows[len - 1];
  const currentHigh = highs[len - 1];
  const ema14Value = ema14[len - 1];
  const ema70Value = ema70[len - 1];
  const ema200Value = ema200[len - 1];
  const rsi = rsi14[len - 1];

  // Reject if it's already a breakout candle
  if (bearishBreakout) return null;

  // ✅ Fix: Only reject if the main trend is NOT bullish
  const trendResult = getMainTrend(ema70, ema200, closes, opens, highs, lows);
const isBullishTrend = trendResult.trend === 'bullish';
if (!isBullishTrend) return null;

  // Find EMA14 > EMA70 crossover
  let crossoverIndex70 = -1;
  for (let j = len - 4; j >= 1; j--) {
    if (ema14[j] <= ema70[j] && ema14[j + 1] > ema70[j + 1]) {
      crossoverIndex70 = j + 1;
      break;
    }
  }
  if (crossoverIndex70 === -1) return null;

  // Find EMA14 > EMA200 crossover
  let crossoverIndex200 = -1;
  for (let j = len - 4; j >= 1; j--) {
    if (ema14[j] <= ema200[j] && ema14[j + 1] > ema200[j + 1]) {
      crossoverIndex200 = j + 1;
      break;
    }
  }
  if (crossoverIndex200 === -1) return null;

  const crossoverIndex = Math.max(crossoverIndex70, crossoverIndex200);
  const crossoverLow = lows[crossoverIndex];
  const crossoverRSI = rsi14[crossoverIndex];

  // Find lowest low after crossover
  let lowestLowAfterCrossover = crossoverLow;
  for (let k = crossoverIndex + 1; k < len; k++) {
    if (lows[k] < lowestLowAfterCrossover) {
      lowestLowAfterCrossover = lows[k];
    }
  }

  // Reject if current candle touches EMA70
  const touchedEMA70 = currentLow <= ema70Value && currentHigh >= ema70Value;
  if (touchedEMA70) return null;

  // Spike criteria
  const aboveEMA70 = close > ema70Value;
  const aboveEMA200 = close > ema200Value;
  const aboveEMA14 = close > ema14Value;
  const ascendingLow = currentLow > lowestLowAfterCrossover;
  const risingRSI = rsi > crossoverRSI;
  const rsiAbove50 = rsi > 50;
  const higherThanCrossoverLow = close > crossoverLow;
  const ascendingRSITrend = isAscendingRSI(rsi14.slice(0, len), 3);
  const ema14TouchAscendingLow = isAscendingLowOnEMA14Touch(lows, ema14);

  const conditionsMet = (
    aboveEMA70 &&
    aboveEMA200 &&
    (aboveEMA14 || ema14TouchAscendingLow) &&
    ascendingLow &&
    risingRSI &&
    rsiAbove50 &&
    higherThanCrossoverLow &&
    ascendingRSITrend
  );

  if (!conditionsMet) return null;

  // Entry, SL, TP
  const entry = close * 1.001;
  const stopLoss = lowestLowAfterCrossover;

  if (stopLoss >= entry) return null;

  const risk = entry - stopLoss;
  const tp1 = entry + risk;
  const tp2 = entry + 2 * risk;

  return {
    signal: true,
    entry,
    stopLoss,
    tp1,
    tp2,
  };
};



const isDescendingHighOnEMA14Touch = (highs: number[], ema14: number[]): boolean => {
  const len = highs.length;
  const latestIndex = len - 1;
  if (!touchedEMA14(highs[latestIndex], ema14[latestIndex])) return false;

  for (let i = latestIndex - 1; i >= 0; i--) {
    if (touchedEMA14(highs[i], ema14[i])) {
      return highs[latestIndex] < highs[i];
    }
  }
  return false;
};

  type BearishCollapseSignal = {
  signal: true;
  entry: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
} | null;

/**
 * Main function to detect bearish collapse signals with trade levels.
 */
const detectBearishCollapse = (
  ema14: number[],
  ema70: number[],
  ema200: number[],
  rsi14: number[],
  lows: number[],
  highs: number[],
  closes: number[],
  opens: number[],
  bullishBreakout: boolean,
  bearishBreakout: boolean
): BearishCollapseSignal => {
  const len = closes.length;
  if (len < 10) return null;

  const close = closes[len - 1];
  const currentLow = lows[len - 1];
  const currentHigh = highs[len - 1];
  const ema14Value = ema14[len - 1];
  const ema70Value = ema70[len - 1];
  const ema200Value = ema200[len - 1];
  const rsi = rsi14[len - 1];

  // ❌ Reject if bullish breakout candle
  if (bullishBreakout) return null;

  // ✅ Require that the main trend is bearish
  const trendResult = getMainTrend(ema70, ema200, closes, opens, highs, lows);
const isBearishTrend = trendResult.trend === 'bearish';
if (!isBearishTrend) return null;
	
  // Find EMA14 < EMA70 crossover
  let crossoverIndex70 = -1;
  for (let j = len - 4; j >= 1; j--) {
    if (ema14[j] >= ema70[j] && ema14[j + 1] < ema70[j + 1]) {
      crossoverIndex70 = j + 1;
      break;
    }
  }
  if (crossoverIndex70 === -1) return null;

  // Find EMA14 < EMA200 crossover
  let crossoverIndex200 = -1;
  for (let j = len - 4; j >= 1; j--) {
    if (ema14[j] >= ema200[j] && ema14[j + 1] < ema200[j + 1]) {
      crossoverIndex200 = j + 1;
      break;
    }
  }
  if (crossoverIndex200 === -1) return null;

  const crossoverIndex = Math.max(crossoverIndex70, crossoverIndex200);
  const crossoverHigh = highs[crossoverIndex];
  const crossoverRSI = rsi14[crossoverIndex];

  // Find highest high after crossover for stop loss
  let highestHighAfterCrossover = crossoverHigh;
  for (let k = crossoverIndex + 1; k < len; k++) {
    if (highs[k] > highestHighAfterCrossover) {
      highestHighAfterCrossover = highs[k];
    }
  }

  // Reject if current candle touches EMA70 (possible retest, not breakdown)
  const touchedEMA70 = currentLow <= ema70Value && currentHigh >= ema70Value;
  if (touchedEMA70) return null;

  // Core collapse criteria
  const belowEMA70 = close < ema70Value;
  const belowEMA200 = close < ema200Value;
  const belowEMA14 = close < ema14Value;
  const descendingHigh = currentHigh < highestHighAfterCrossover;
  const fallingRSI = rsi < crossoverRSI;
  const rsiBelow50 = rsi < 50;
  const lowerThanCrossoverHigh = close < crossoverHigh;
  const descendingRSITrend = isDescendingRSI(rsi14.slice(0, len), 3);
  const ema14TouchDescendingHigh = isDescendingHighOnEMA14Touch(highs, ema14);

  const conditionsMet = (
    belowEMA70 &&
    belowEMA200 &&
    (belowEMA14 || ema14TouchDescendingHigh) &&
    descendingHigh &&
    fallingRSI &&
    rsiBelow50 &&
    lowerThanCrossoverHigh &&
    descendingRSITrend
  );

  if (!conditionsMet) return null;

  // Calculate trade levels
  const entry = close * 0.999; // Entry: 0.1% below close
  const stopLoss = highestHighAfterCrossover;

  if (stopLoss <= entry) return null;

  const risk = stopLoss - entry;
  const tp1 = entry - risk; // 1:1 risk-reward
  const tp2 = entry - 2 * risk; // 2:1 risk-reward

  return {
    signal: true,
    entry,
    stopLoss,
    tp1,
    tp2,
  };
};


        
      // ✅ Usage
const bullishSpike = Number.isFinite(ema200.at(-1)) ? detectBullishSpike(
  ema14,
  ema70,
  ema200,
  rsi14,
  lows,
  highs,
  closes,
opens,	
  bullishBreakout,
  bearishBreakout
) : null; 


// ✅ Usage
const bearishCollapse = Number.isFinite(ema200.at(-1)) ? detectBearishCollapse(
  ema14,
  ema70,
  ema200,
  rsi14,
  lows,
  highs,
  closes,
opens,	
  bullishBreakout,
  bearishBreakout
) : null; 
	      
        
        const eup15m = loadedTimeframes.find(x => x.tf === '15m');
        const eup1h = loadedTimeframes.find(x => x.tf === '1h');
        const eup4h = loadedTimeframes.find(x => x.tf === '4h');
        const extremeUpsidePotential = calculateExtremeUpsidePotential({
          candles15m: eup15m && !eup15m.error ? eup15m.tfCandles : [],
          candles1h: eup1h && !eup1h.error ? eup1h.tfCandles : [],
          candles4h: eup4h && !eup4h.error ? eup4h.tfCandles : [],
          accumulation,
          quoteVolume24h: Number.isFinite(Number(ticker24h?.quoteVolume)) ? Number(ticker24h.quoteVolume) : null
        });

        const selectedTimeframeDivergence = multiTimeframeAlignment[interval] ?? {};
        const bearishDivergence = selectedTimeframeDivergence.bearishDivergence ?? { divergence: false };
        const bullishDivergence = selectedTimeframeDivergence.bullishDivergence ?? { divergence: false };

        return {
  symbol,
  bullishMainTrendCount: summaryCounts.bullishMainTrendCount,
  bearishMainTrendCount: summaryCounts.bearishMainTrendCount,
  bullishBreakoutCount: summaryCounts.bullishBreakoutCount,
  bearishBreakoutCount: summaryCounts.bearishBreakoutCount,       
  testedPrevHighCount: summaryCounts.testedPrevHighCount,   // ✅ New
  testedPrevLowCount: summaryCounts.testedPrevLowCount,    // ✅ New
  divergenceFromLevelCount: summaryCounts.divergenceFromLevelCount,
mainTrend,
  multiTimeframeAlignment,
  dailyBoxBase,
  dailyRsiStructure,
  currentSessionRsi14Extremes: typeof currentSessionRsi14Extremes !== 'undefined'
    ? currentSessionRsi14Extremes
    : { available: false, min: null, minTime: null, max: null, maxTime: null, sampleCount: 0 },
  previousSessionRsi14Extremes: typeof previousSessionRsi14Extremes !== 'undefined'
    ? previousSessionRsi14Extremes
    : { available: false, min: null, minTime: null, max: null, maxTime: null, sampleCount: 0 },
  accumulation,
  fourHourSupportResistance,
  strict15MRejection,
  fifteenMinuteTrendline,
  fifteenMinuteReversal,
  zoneTradePlan,
  dailyReversal,
  extremeUpsidePotential,
  overallMultiTimeframeAlignment,
  breakout,
  bullishBreakout,
  bearishBreakout,
prevClosedGreen,
prevClosedRed,
  oneDayTwoPreviousRedCloses,
  oneDayPreviousRedCloseCount,
  oneDayThreePointBearishDivergence,
  oneDayBearishRsiPumpEmaFilterMatch: interval === '1d' &&
    mainTrend?.trend === 'bearish' &&
    typeof latestRSI === 'number' && latestRSI > 50 &&
    (() => {
      const pd = getRecentRSIDiff(rsi14, 14);
      return pd?.direction === 'pump' &&
        typeof pd.pumpStrength === 'number' &&
        pd.pumpStrength >= 9 && pd.pumpStrength <= 13;
    })() &&
    ema14InsideResults.some((r: any) => r.inside === true),
  bullishReversalCount: summaryCounts.bullishReversalCount,
  bearishReversalCount: summaryCounts.bearishReversalCount,
  bullishReversal,		
  bearishReversal,
divergenceFromLevel,
  divergenceFromLevelPrice: crossoverPrice,
  divergenceFromLevelLevelType: type,
  divergenceFromLevelType,
  bullishSpike,
  bearishCollapse,	
  rsi14,
  rsi14Timestamps: candles.map((c: any) => c.timestamp),
latestRSI,		
  testedPrevHigh,
  testedPrevLow,
  previousSessionHigh: prevSessionHigh,
  previousSessionLow: prevSessionLow,
  currentSessionHigh: todaysHighestHigh,
  currentSessionLow: todaysLowestLow,
     isDoubleTop,
  isDescendingTop,
  isDoubleTopFailure,
  isDoubleBottom,
  isAscendingBottom,
  isDoubleBottomFailure,       
  breakoutTestSignal,
  breakoutFailure,
  highBreakoutFail,
  lowBreakoutFail,
  failedBearishBreak,
  failedBullishBreak,
		ema14InsideResults,
        ema50InsideResults,
		ema14InsideResultsCount: summaryCounts.ema14InsideResultsCount,
		gap,
		gap1,
		ema14Bounce,
		ema70Bounce,
  ema200Bounce,
			touchedEMA200Today,
			touchedEMA100Today,
      touchedEMA200PreviousSession,
      touchedEMA100PreviousSession,
      latestCandleInsideEMA50EMA70,
      latestCandleInsideEMA50EMA70Details: {
        isForming: Boolean(latestEmaZoneCandle && latestEmaZoneCandle.closeTime > Date.now()),
        candleClose: latestEmaZoneCandle?.close ?? null,
        ema50: Number.isFinite(lastEMA50) ? lastEMA50 : null,
        ema70: Number.isFinite(lastEMA70) ? lastEMA70 : null,
      },
			ema70200Cross,
		bearishDivergence,
		bullishDivergence,
		bearishVolumeDivergence,
		bullishVolumeDivergence,
		highestVolumeColorPrev,
		greenVolumeCount: summaryCounts.greenVolumeCount,
		redVolumeCount: summaryCounts.redVolumeCount,
		isVolumeSpike,
		hasBullishEngulfing,
		hasBearishEngulfing,
		   currentPrice,
      ph0800ReferenceClose,
      ph0800ReferenceTimestamp: ph0800ReferenceCandle?.timestamp ?? null,
      phPreviousCloseReference,
      phPreviousCloseTimestamp: phPreviousCloseCandle?.timestamp ?? null,
      ph0745CandlePattern,
      ph0745CandleBodyPercent,
      phPreviousCloseLiveStatus,
      phLaggedCloseLiveStatus,
      phPreviousCloseChangePercent,
      ph0800Latest15mClose,
      ph0800LiveStatus,
      ph0800ConfirmedStatus,
      ph0800BreakStatus,
      price24hAgo,
      priceChangePercent,
      todayChangePercent,
      phDayOpen,
      ema14: Number.isFinite(lastEMA14) ? lastEMA14 : null,
      ema50: Number.isFinite(lastEMA50) ? lastEMA50 : null,
      ema70: Number.isFinite(lastEMA70) ? lastEMA70 : null,
      ema100: Number.isFinite(ema100.at(-1)!) ? ema100.at(-1)! : null,
      ema200: Number.isFinite(lastEMA200) ? lastEMA200 : null,
      isUp,
		greenPriceChangeCount: summaryCounts.greenPriceChangeCount, 
		redPriceChangeCount: summaryCounts.redPriceChangeCount,
		gapFromLowToEMA200,
		gapFromHighToEMA200,
};
      } catch (err) {
        console.error("Error processing", symbol, err);
        return null;
      }
    };
	  

      const fetchSymbols = async () => {
      if (isMounted) setScannerStatus('starting');
      const info = await safeFetchJson<any>(
        "https://fapi.binance.com/fapi/v1/exchangeInfo",
        "exchangeInfo"
      );
      // IMPORTANT: Do NOT truncate this list. Binance can have more than
      // 500 active USDⓈ-M perpetual contracts, and truncating here makes
      // perfectly active Binance Futures symbols invisible to the UI.
      // Keep only symbols that Binance currently reports as TRADING.
      symbols = info.symbols
  .filter(
    (s: any) =>
      s.status === "TRADING" &&
      s.contractType === "PERPETUAL" &&
      s.quoteAsset === "USDT" &&
      !blacklist.includes(s.symbol)
  )
  .map((s: any) => s.symbol)
  .filter((symbol: string) => Boolean(symbol));

        if (isMounted) {
          // Publish the complete active-contract universe immediately.
          // Analysis results arrive progressively afterwards.
          setActiveFuturesSymbols([...symbols]);
          setScannerProgress({ completed: 0, total: symbols.length });
          setScannerStatus('scanning');
        }
	  };

  const fetchBatch = async () => {
  if (!symbols.length || !isMounted) return;

  setScannerStatus('scanning');
  setNextScanAt(null);

  // Refresh one complete 24H ticker snapshot for the active USDT perpetual
  // universe. This feeds Market Breadth + the overall MSI and is reused by
  // every symbol analysis until the next refresh.
  if (Date.now() - lastTickerRefreshAt >= TICKER_REFRESH_INTERVAL_MS || Object.keys(ticker24hBySymbol).length === 0) {
    try {
      const tickerRows = await safeFetchJson<any[]>(
        "https://fapi.binance.com/fapi/v1/ticker/24hr",
        "all-symbol 24h ticker snapshot"
      );
      if (!Array.isArray(tickerRows)) {
        throw new Error('Unexpected all-symbol 24H ticker response');
      }

      const activeSet = new Set(symbols);
      const nextTickerMap: Record<string, any> = {};
      const nextBreadthSnapshot: Array<{ symbol: string; priceChangePercent: any; quoteVolume: any }> = [];

      for (const ticker of tickerRows) {
        const tickerSymbol = ticker?.symbol;
        if (typeof tickerSymbol !== 'string' || !activeSet.has(tickerSymbol)) continue;
        nextTickerMap[tickerSymbol] = ticker;
        nextBreadthSnapshot.push({
          symbol: tickerSymbol,
          priceChangePercent: ticker.priceChangePercent,
          quoteVolume: ticker.quoteVolume
        });
      }

      if (Object.keys(nextTickerMap).length > 0) {
        ticker24hBySymbol = nextTickerMap;
        lastTickerRefreshAt = Date.now();
        if (isMounted) {
          setMarketBreadthTickerSnapshot(nextBreadthSnapshot);
          setMarketBreadthSnapshotUpdatedAt(lastTickerRefreshAt);
          setMarketBreadthSnapshotCycle(prev => prev + 1);
        }
      } else {
        throw new Error('All-symbol ticker response contained no active USDT perpetual contracts');
      }
    } catch (tickerError: any) {
      // Keep the last successful snapshot; do not erase valid breadth data
      // because of a temporary exchange/network failure.
      console.warn("All-symbol 24H ticker refresh failed; retaining last successful snapshot:", tickerError?.message || tickerError);
    }
  }

  // Funding changes less frequently than candle prices. Refresh the all-symbol
  // snapshot every five minutes instead of downloading it for every batch.
  if (Date.now() - lastFundingRefreshAt >= FUNDING_REFRESH_INTERVAL_MS) {
  try {
    const premiumIndex = await safeFetchJson<any[]>(
      "https://fapi.binance.com/fapi/v1/premiumIndex",
      "all-symbol funding rates"
    );
    const nextFundingRates: Record<string, number> = {};
    for (const item of premiumIndex) {
      const rate = Number(item?.lastFundingRate);
      if (typeof item?.symbol === 'string' && Number.isFinite(rate)) {
        nextFundingRates[item.symbol] = rate;
      }
    }
    if (isMounted) {
      setFundingRates(nextFundingRates);
      lastFundingRefreshAt = Date.now();
    }
  } catch (fundingError: any) {
    // Funding is supplemental; retain the last successful snapshot on failure.
    console.warn("Funding-rate refresh failed; retaining last successful snapshot:", fundingError?.message || fundingError);
  }
  }

  const batchStartIndex = currentIndex;
  const batch = symbols.slice(batchStartIndex, batchStartIndex + BATCH_SIZE);
  const batchEndIndex = batchStartIndex + batch.length;
  const isFinalBatchOfFullCycle = batch.length > 0 && batchEndIndex >= symbols.length;
  currentIndex = isFinalBatchOfFullCycle ? 0 : batchEndIndex;

  const results: any[] = [];

  // Process a maximum of 4 symbols concurrently. Each symbol downloads its
  // candles while reusing the cached all-symbol ticker snapshot.
  for (let offset = 0; offset < batch.length && isMounted; offset += MAX_CONCURRENT) {
    const wave = batch.slice(offset, offset + MAX_CONCURRENT);
    if (isMounted) setScannerCurrentSymbols(wave);

    const waveResults = await Promise.all(
      wave.map(async (symbol) => {
        try {
          return await fetchAndAnalyze(symbol, timeframe);
        } catch (err: any) {
          if (err?.message === 'Scanner stopped') return null;
          console.warn(`Error on ${symbol}:`, err?.message || err);
          return null;
        }
      })
    );

    for (const result of waveResults) {
      if (result) results.push(result);
    }

    if (!isMounted || offset + MAX_CONCURRENT >= batch.length) break;

    const usageRatio = lastUsedWeight1m / RATE_LIMIT_WEIGHT;
    const adaptiveDelay =
      usageRatio >= 0.90 ? 5000 :
      usageRatio >= 0.80 ? 2500 :
      usageRatio >= RATE_LIMIT_SOFT_CAP ? 1200 :
      WAVE_DELAY_MS;

    await delay(adaptiveDelay);
  }

  if (isMounted && results.length > 0) {
    const updatedAt = Date.now();
    const updatedMap: { [symbol: string]: number } = {};
    for (const result of results) updatedMap[result.symbol] = updatedAt;

    // Keep state updates independent; never call one state setter inside another
    // setter's updater. React can batch these updates into a single render.
    setLastUpdatedMap(prev => ({ ...prev, ...updatedMap }));
    setSignals(prev => {
      const bySymbol = new Map<string, any>(prev.map(item => [item.symbol, item]));
      for (const result of results) bySymbol.set(result.symbol, result);
      return Array.from(bySymbol.values());
    });
  }

  if (isMounted) {
    setScannerProgress({ completed: batchEndIndex, total: symbols.length });
    setLastScannerBatchAt(Date.now());
    setScannerCurrentSymbols([]);
    if (isFinalBatchOfFullCycle) {
      setAnalysisScanCycle(prev => prev + 1);
      if (manualScannerRefreshInProgressRef.current) {
        manualScannerRefreshInProgressRef.current = false;
        setIsRefreshingScanner(false);
      }
    }
  }
};

  // A self-scheduling loop deliberately replaces setInterval. setInterval can
  // start a second scan while the previous scan is still running, causing
  // accidental Binance 429 bursts.
  const runBatches = async () => {
    await fetchSymbols();

    while (isMounted) {
      await fetchBatch();

      if (!isMounted) break;

      // A manual refresh is queued and applied only after the active batch
      // finishes. This prevents overlapping scanner loops or duplicate Binance
      // requests while still guaranteeing a fresh full-universe pass.
      if (manualScannerRefreshRequestedRef.current) {
        manualScannerRefreshRequestedRef.current = false;
        manualScannerRefreshInProgressRef.current = true;
        currentIndex = 0;
        lastTickerRefreshAt = 0;
        lastFundingRefreshAt = 0;
        setScannerProgress({ completed: 0, total: symbols.length });
        setScannerCurrentSymbols([]);
        setNextScanAt(null);
        setScannerStatus('scanning');
        await fetchSymbols();
        if (!isMounted) break;
      }

      const usageRatio = lastUsedWeight1m / RATE_LIMIT_WEIGHT;
      const cycleDelay =
        usageRatio >= 0.90 ? 5000 :
        usageRatio >= 0.80 ? 2500 :
        BETWEEN_CYCLE_DELAY_MS;

      if (isMounted) {
        setScannerStatus('waiting');
        setNextScanAt(Date.now() + cycleDelay);
      }
      await delay(cycleDelay);
    }
  };

  runBatches().catch((err) => {
    if (isMounted && err?.message !== 'Scanner stopped') {
      setScannerStatus('error');
      console.error('Scanner loop stopped:', err);
    }
  });

  return () => {
    // Stop the self-scheduling loop and abort in-flight scanner requests.
    // No stale Binance candle/metadata request continues after cleanup.
    isMounted = false;
    scannerAbortController.abort();
  };
}, [timeframe]); // ✅ triggers on timeframe change

  const handleMainScannerRefresh = () => {
    if (isRefreshingScanner || manualScannerRefreshRequestedRef.current || manualScannerRefreshInProgressRef.current) return;
    manualScannerRefreshRequestedRef.current = true;
    setIsRefreshingScanner(true);
    setScannerStatus('scanning');
    setNextScanAt(null);
  };

  const handleTimeframeSwitch = (tf: string) => {
    setTimeframe(tf);
    setSignals([]); // Clear old data
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };	

    const SortableTh = ({ field, children, className = '' }: { field: string; children: any; className?: string }) => (
      <th
        onClick={() => toggleSort(field)}
        title={`Sort by ${typeof children === 'string' ? children : field}`}
        className={`px-1 py-0.5 bg-gray-800 text-center cursor-pointer select-none whitespace-nowrap border border-gray-700 hover:bg-gray-700 ${className}`}
      >
        {children} {sortField === field ? (sortOrder === 'asc' ? '▲' : '▼') : '↕'}
      </th>
    );

    return (
	    
  <div className="min-h-screen bg-gray-950 text-white p-4 overflow-auto scanner-shell">
    <style>{`
      .scanner-shell { --ui-control-height: 36px; --ui-radius: 9px; --ui-border: #293548; --ui-surface: #0f172a; --ui-surface-hover: #1e293b; --ui-panel: rgba(15,23,42,.88); --ui-muted: #94a3b8; --ui-accent: #38bdf8; --ui-positive: #34d399; --ui-negative: #fb7185; color:#e2e8f0; background:radial-gradient(ellipse at 50% -15%,rgba(14,116,144,.16),transparent 42%),linear-gradient(180deg,#070d18 0%,#0b1220 48%,#080e19 100%) !important; padding:22px clamp(14px,2vw,30px) 36px !important; font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
      .scanner-shell > h2 { display:flex; align-items:center; justify-content:space-between; gap:16px; flex-wrap:wrap; margin:0 0 18px !important; padding:18px 22px; border:1px solid #26364a; border-radius:16px; background:linear-gradient(110deg,rgba(15,30,49,.98),rgba(13,24,40,.9)); box-shadow:0 12px 34px rgba(0,0,0,.22); font-size:clamp(20px,2vw,27px) !important; letter-spacing:-.035em; }
      .scanner-shell > h2::before { content:'MARKET INTELLIGENCE TERMINAL'; display:block; width:100%; margin-bottom:-8px; color:#6f91ad; font-size:9px; font-weight:800; letter-spacing:.19em; }
      .scanner-shell > h2 span { color:#f8fafc !important; }
      .scanner-shell .rounded-lg, .scanner-shell .rounded-xl { border-radius:13px !important; }
      .scanner-shell .border-gray-700, .scanner-shell .border-gray-600 { border-color:#29384b !important; }
      .scanner-shell .bg-gray-800, .scanner-shell .bg-gray-800\/70, .scanner-shell .bg-gray-800\/80 { background-color:#111d2e !important; }
      .scanner-shell .bg-gray-900 { background-color:rgba(13,23,38,.92) !important; }
      .scanner-shell .shadow-sm, .scanner-shell .shadow-md { box-shadow:0 8px 24px rgba(0,0,0,.16) !important; }
      .scanner-shell .text-gray-400 { color:#9aacc0 !important; }
      .scanner-shell .text-gray-500 { color:#71849a !important; }
      .scanner-shell .text-yellow-400, .scanner-shell .text-yellow-300 { color:#fbbf24 !important; }
      .scanner-shell .rounded-lg.border, .scanner-shell .rounded-xl.border { box-shadow:0 8px 22px rgba(0,0,0,.13); }
      .scanner-shell button:not(td button) { min-height:34px; border-radius:8px !important; padding:7px 11px; font-size:11px; font-weight:700; line-height:1.2; letter-spacing:.015em; border-width:1px; transition:background-color .15s ease,border-color .15s ease,color .15s ease,box-shadow .15s ease,transform .15s ease; }
      .scanner-shell button:not(td button):focus-visible, .scanner-shell select:focus-visible, .scanner-shell input:focus-visible { outline:2px solid #38bdf8; outline-offset:2px; }
      .scanner-shell button:not(td button):disabled { cursor:not-allowed; opacity:.42; transform:none; }
      .scanner-shell select, .scanner-shell input:not([type=checkbox]):not([type=radio]), .scanner-shell textarea { min-height:35px; border-radius:8px !important; border:1px solid #33465d; background:#0b1626; color:#e2e8f0; padding:7px 10px; font-size:12px; line-height:1.25; }
      .scanner-shell select:hover, .scanner-shell input:not([type=checkbox]):not([type=radio]):hover, .scanner-shell textarea:hover { border-color:#5682a8; }
      .scanner-shell button:not(td button):hover:not(:disabled) { filter:brightness(1.1); box-shadow:0 4px 14px rgba(0,0,0,.18); }
      .scanner-shell button:not(td button):active:not(:disabled) { transform:translateY(1px); }
      .scanner-shell table { border-collapse:separate; border-spacing:0; }
      .scanner-shell th { font-size:10px; letter-spacing:.075em; text-transform:uppercase; color:#b6c8da; background:#142338; }
      .scanner-shell td { font-variant-numeric:tabular-nums; border-color:#223248 !important; }
      .scanner-shell thead th { padding:10px 9px !important; border-color:#2a3c53 !important; }
      .scanner-shell tbody tr:nth-child(even) { background:rgba(18,31,49,.42); }
      .scanner-shell tbody tr:hover { background:rgba(30,64,91,.28); }
      .scanner-shell .overflow-auto.max-h-\[80vh\] { border:1px solid #2b3c52; border-radius:13px; background:#0b1422; box-shadow:0 12px 30px rgba(0,0,0,.2); }
      .scanner-shell .overflow-auto.max-h-\[80vh\]::-webkit-scrollbar, .scanner-shell .overflow-y-auto::-webkit-scrollbar { width:9px; height:9px; }
      .scanner-shell .overflow-auto.max-h-\[80vh\]::-webkit-scrollbar-thumb, .scanner-shell .overflow-y-auto::-webkit-scrollbar-thumb { background:#334a63; border-radius:10px; }
      .scanner-shell .grid { align-items:stretch; }
      .scanner-shell .text-\[10px\] { line-height:1.45; }
      .scanner-shell .text-\[11px\] { line-height:1.45; }
      .scanner-shell .sticky.top-0 { backdrop-filter:blur(12px); }
      @media (min-width:1280px) { .scanner-shell { padding-left:30px !important; padding-right:30px !important; } .scanner-shell .overflow-auto.max-h-\[80vh\] { max-height:calc(100vh - 290px); } }
      @media (max-width:640px) { .scanner-shell { padding:10px !important; } .scanner-shell > h2 { padding:14px; font-size:19px !important; } .scanner-shell button:not(td button) { min-height:33px; padding:6px 9px; font-size:10px; } }
      @media (prefers-reduced-motion:reduce) { .scanner-shell *, .scanner-shell *::before, .scanner-shell *::after { transition-duration:.01ms !important; animation-duration:.01ms !important; } }
    `}</style>
    <h2 className="text-2xl font-bold text-yellow-400 mb-4 tracking-wide">
  ⏱ Current Timeframe: <span className="text-white">{timeframe.toUpperCase()}</span>
</h2>

    <div className="mb-3 rounded-lg border border-gray-700 bg-gray-800/70 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className={scannerStatus === 'error' ? 'text-red-400' : scannerStatus === 'rate-limited' ? 'text-yellow-400' : scannerStatus === 'scanning' ? 'text-green-400' : 'text-gray-300'}>
          {scannerStatus === 'starting' && '🟡 SCANNER INITIALIZING'}
          {scannerStatus === 'scanning' && '🟢 SCANNING IN BACKGROUND'}
          {scannerStatus === 'waiting' && '🔵 WAITING FOR NEXT BATCH'}
          {scannerStatus === 'rate-limited' && '🟠 BINANCE RATE-LIMIT BACKOFF'}
          {scannerStatus === 'error' && '🔴 SCANNER ERROR'}
        </span>
        <span className="text-gray-300">
          Progress: {scannerProgress.completed}/{scannerProgress.total || '—'}
        </span>
        <span className="text-green-300">
          Active Futures: {activeFuturesSymbols.length || '—'}
        </span>
        {nextScanAt && scannerStatus === 'waiting' && (
          <span className="text-gray-300">
            Next batch: {new Date(nextScanAt).toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}
          </span>
        )}
        {lastScannerBatchAt !== null && (
          <span className="text-gray-400">
            Last batch: {new Date(lastScannerBatchAt).toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}
          </span>
        )}
        {scannerCurrentSymbols.length > 0 && (
          <span className="text-cyan-300">Analyzing: {scannerCurrentSymbols.join(', ')}</span>
        )}
        <button
          type="button"
          onClick={handleMainScannerRefresh}
          disabled={isRefreshingScanner || scannerStatus === 'starting' || activeFuturesSymbols.length === 0}
          className="ml-auto px-3 py-1.5 rounded-md border border-green-700 bg-green-950 text-green-200 text-xs font-semibold hover:bg-green-900 disabled:opacity-50 disabled:cursor-not-allowed"
          aria-label="Refresh main scanner across all active USDT perpetual symbols"
          title="Queue a fresh full-market scan after the current batch finishes"
        >
          {isRefreshingScanner ? '↻ Full rescan queued/running…' : '↻ REFRESH MAIN SCANNER'}
        </button>
      </div>
      {isRefreshingScanner && (
        <div className="mt-2 text-[10px] text-green-300" role="status">
          Manual full-market rescan requested. The current batch will finish first; then the scanner restarts from the first active USDT perpetual.
        </div>
      )}
    </div>

    {/* 🟢 COMPLETE ACTIVE BINANCE FUTURES UNIVERSE
        This list is independent of the scanner batches. It guarantees that
        every currently TRADING USDT perpetual returned by Binance exchangeInfo
        is visible immediately, even while technical analysis is still queued. */}
    <div className="mb-4 rounded-lg border border-green-700 bg-gray-800/80 p-3">
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <span className="font-bold text-green-400">🟢 ACTIVE BINANCE FUTURES</span>
        <span className="text-gray-300">
          {activeFuturesSymbols.length} active USDT perpetuals
        </span>
        <span className="text-gray-500 text-xs">
          • Complete exchangeInfo list • analysis loads in batches
        </span>
      </div>
      <div className="flex flex-wrap gap-1 max-h-40 overflow-y-auto">
        {activeFuturesSymbols.length > 0 ? activeFuturesSymbols.slice(0, 80).map((symbol) => (
          <button
            key={symbol}
            type="button"
            onClick={() => openBinanceChart(symbol)}
            className={`px-2 py-0.5 rounded text-[10px] border ${
              analyzedSymbolSet.has(symbol)
                ? 'border-green-700 bg-gray-700 text-green-300'
                : 'border-gray-700 bg-gray-900 text-gray-400'
            }`}
            title={`Open ${symbol} on Binance Futures${analyzedSymbolSet.has(symbol) ? ' • analyzed' : ' • waiting for analysis batch'}`}
          >
            {symbol}
          </button>
        )) : (
          <span className="text-gray-500 text-xs">Loading active Binance Futures contracts…</span>
        )}
      </div>
      {activeFuturesSymbols.length > 80 && (
        <div className="mt-2 text-[10px] text-gray-500">
          Showing 80 of {activeFuturesSymbols.length} active contracts here to keep the page responsive. All eligible contracts remain in the scanner queue; use the main table search after analysis to find a symbol.
        </div>
      )}
    </div>

    <div className="flex space-x-4 my-4">
    {timeframes.map((tf) => (
       <button
            key={tf}
            onClick={() => handleTimeframeSwitch(tf)}
            className={`px-4 py-2 rounded-lg font-semibold transition-all duration-200 shadow-md 
              ${timeframe === tf
                ? 'bg-yellow-400 text-black scale-105'
                : 'bg-gray-800 text-white hover:bg-gray-700'}`}
          >
            {tf.toUpperCase()}
          </button>
  ))}
</div>
<p className="text-[11px] text-gray-500 -mt-2 mb-3">1M uses Binance calendar-month candles. EMA70/EMA100/EMA200 and Main Trend show N/A when the symbol does not have enough monthly history; no trend is inferred from insufficient data.</p>

<div className="grid grid-cols-1 gap-4 mb-4">
  {/* 🟢 Filter Controls Section */}
  <div className="flex flex-col gap-4 text-sm">

    {/* 🔷 Trend Filters Section */}
<div>
  <p className="text-gray-400 mb-2 font-semibold">
    📊 Trend Filters — Filter by Main Trend, previous session close, or breakout results shown in the scanner:
  </p>
  <div className="flex flex-wrap gap-2">
    {[
      {
        label: 'Bullish Trend',
        key: 'bullishMainTrend',
        count: summaryCounts.bullishMainTrendCount,
        color: 'text-green-300',
      },
      {
        label: 'Bearish Trend',
        key: 'bearishMainTrend',
        count: summaryCounts.bearishMainTrendCount,
        color: 'text-red-300',
      },
      {
        label: 'Bullish Divergence',
        key: 'bullishDivergence',
        count: signals.filter((s) => s.multiTimeframeAlignment?.[timeframe]?.bullishDivergence?.divergence === true).length,
        color: 'text-green-300',
      },
      {
        label: 'Bearish Divergence',
        key: 'bearishDivergence',
        count: signals.filter((s) => s.multiTimeframeAlignment?.[timeframe]?.bearishDivergence?.divergence === true).length,
        color: 'text-red-300',
      },
      {
        label: 'Previous Close Green',
        key: 'prevCloseGreen',
        count: summaryCounts.prevCloseGreenCount,
        color: 'text-green-300',
      },
      {
        label: 'Previous Close Red',
        key: 'prevCloseRed',
        count: summaryCounts.prevCloseRedCount,
        color: 'text-red-300',
      },
      {
        label: 'Bullish Breakout',
        key: 'bullishBreakout',
        count: summaryCounts.bullishBreakoutCount,
        color: 'text-yellow-400',
      },
      {
        label: 'Bearish Breakout',
        key: 'bearishBreakout',
        count: summaryCounts.bearishBreakoutCount,
        color: 'text-yellow-400',
      },
      {
        label: 'No Breakout',
        key: 'noBreakout',
        count: summaryCounts.noBreakoutCount,
        color: 'text-gray-300',
      },
    ].map(({ label, key, count, color }) => (
      <button
        key={key}
        onClick={() => setTrendFilters(prev => prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key])}
        className={`px-3 py-1 rounded-full flex items-center gap-1 ${
          trendFilters.includes(key) ? 'bg-yellow-500 text-black' : 'bg-gray-700 text-white'
        }`}
      >
        <span>{label}</span>
        <span className={`text-xs font-bold ${color}`}>{count}</span>
      </button>
    ))}
  </div>
</div>

    {/* Foundation market-condition filters */}
    <div className="border border-gray-700 rounded-lg p-3 bg-gray-900">
      <p className="text-gray-200 mb-2 font-semibold">Foundation — Market Condition Filters ({timeframe.toUpperCase()} trend)</p>
      <div className="flex flex-wrap gap-2">
        {([
          ['all', 'All conditions'],
          ['bullish', `Bullish (${foundationCounts.bullish})`],
          ['bearish', `Bearish (${foundationCounts.bearish})`],
          ['recovery', `Bullish recovery (${foundationCounts.recovery})`],
          ['pullback', `Bearish pullback (${foundationCounts.pullback})`],
          ['no-breakout', `No breakout (${foundationCounts.noBreakout})`],
        ] as const).map(([value, label]) => (
          <button key={value} type="button" onClick={() => setFoundationConditionFilter(value)}
            aria-pressed={foundationConditionFilter === value}
            className={`px-3 py-1.5 rounded border text-xs font-semibold ${foundationConditionFilter === value ? 'bg-yellow-500 text-gray-950 border-yellow-300' : 'bg-gray-800 text-gray-200 border-gray-600 hover:bg-gray-700'}`}>
            {label}
          </button>
        ))}
      </div>
      <p className="text-[10px] text-gray-500 mt-2">Trend is based on the selected scanner timeframe. Recovery and pullback are countertrend classifications, not confirmed reversals.</p>
    </div>

    {/* MSI classification filter */}
    <div>
      <p className="text-gray-400 mb-2 font-semibold">Market Sentiment Index (MSI) Filter:</p>
      <div className="flex flex-wrap gap-2">
        {([
          ['all', 'All MSI'], ['strong-bullish', '🟢 Strong Bullish'], ['bullish', 'Bullish'],
          ['neutral', '🟡 Neutral'], ['bearish', 'Bearish'], ['strong-bearish', '🔴 Strong Bearish']
        ] as const).map(([value, label]) => (
          <button key={value} type="button" onClick={() => setMsiFilter(current => current === value ? 'all' : value)}
            className={`px-3 py-1.5 rounded border text-xs font-semibold transition-colors ${msiFilter === value ? 'bg-cyan-700 text-white border-cyan-400' : 'bg-gray-800 text-gray-200 border-gray-600 hover:bg-gray-700'}`}>
            {label}
          </button>
        ))}
      </div>
      <p className="text-xs text-gray-500 mt-1">Filters by each coin's existing MSI classification. Tap the active classification again to show all.</p>
    </div>

    {/* 🟢🔴 24H Price Change Color Filter */}
    <div>
      <p className="text-gray-400 mb-2 font-semibold">24H Price Change — Green / Red:</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setPriceChange24hFilter((current) => current === 'green' ? 'all' : 'green')}
          className={`px-3 py-1.5 rounded border font-semibold transition-colors ${priceChange24hFilter === 'green' ? 'bg-green-600 text-white border-green-400' : 'bg-gray-800 text-green-300 border-green-700 hover:bg-gray-700'}`}
        >
          🟢 Green ({summaryCounts.greenPriceChangeCount})
        </button>
        <button
          type="button"
          onClick={() => setPriceChange24hFilter((current) => current === 'red' ? 'all' : 'red')}
          className={`px-3 py-1.5 rounded border font-semibold transition-colors ${priceChange24hFilter === 'red' ? 'bg-red-600 text-white border-red-400' : 'bg-gray-800 text-red-300 border-red-700 hover:bg-gray-700'}`}
        >
          🔴 Red ({summaryCounts.redPriceChangeCount})
        </button>
      </div>
      <p className="text-xs text-gray-500 mt-1">Select Green or Red; tap the active filter again to show both. Summary counts always include all analyzed symbols, regardless of active filters.</p>
    </div>

    {/* 🇵🇭 Today PH Price Change — independent Green / Red Filter */}
    <div>
      <p className="text-gray-400 mb-2 font-semibold">Today PH (%) — Green / Red:</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setTodayPhChangeFilter((current) => current === 'green' ? 'all' : 'green')}
          aria-pressed={todayPhChangeFilter === 'green'}
          className={`px-3 py-1.5 rounded border font-semibold transition-colors ${todayPhChangeFilter === 'green' ? 'bg-green-600 text-white border-green-400' : 'bg-gray-800 text-green-300 border-green-700 hover:bg-gray-700'}`}
        >
          🟢 Green ({signals.filter((item) => item.todayChangePercent !== null && item.todayChangePercent !== undefined && Number.isFinite(Number(item.todayChangePercent)) && Number(item.todayChangePercent) > 0).length})
        </button>
        <button
          type="button"
          onClick={() => setTodayPhChangeFilter((current) => current === 'red' ? 'all' : 'red')}
          aria-pressed={todayPhChangeFilter === 'red'}
          className={`px-3 py-1.5 rounded border font-semibold transition-colors ${todayPhChangeFilter === 'red' ? 'bg-red-600 text-white border-red-400' : 'bg-gray-800 text-red-300 border-red-700 hover:bg-gray-700'}`}
        >
          🔴 Red ({signals.filter((item) => item.todayChangePercent !== null && item.todayChangePercent !== undefined && Number.isFinite(Number(item.todayChangePercent)) && Number(item.todayChangePercent) < 0).length})
        </button>
      </div>
      <p className="text-xs text-gray-500 mt-1">Filters coins using Today PH (%) from PH midnight. This is separate from the 24H Price Change filter. Tap the active color again to show all.</p>
    </div>

    {/* 🇵🇭 07:45–08:00 AM PH Previous Closed Candle Pattern Filter */}
    <div>
      <p className="text-gray-400 mb-2 font-semibold">🇵🇭 07:45–08:00 AM PH Previous Closed Candle Pattern:</p>
      <div className="flex flex-wrap gap-2">
        {([
          ['all', 'All'],
          ['DOJI', 'Doji'],
          ['SPINNING TOP', 'Spinning Top'],
          ['BULLISH CANDLE', 'Bullish'],
          ['BEARISH CANDLE', 'Bearish'],
          ['NO DATA', 'No Data'],
        ] as const).map(([value, label]) => {
          const count = value === 'all'
            ? signals.length
            : signals.filter((item) => item.ph0745CandlePattern === value).length;
          const active = ph0745CandlePatternFilter === value;
          const tone = value === 'DOJI' ? 'yellow'
            : value === 'SPINNING TOP' ? 'blue'
            : value === 'BULLISH CANDLE' ? 'green'
            : value === 'BEARISH CANDLE' ? 'red'
            : value === 'NO DATA' ? 'gray' : 'indigo';
          const activeClass = tone === 'yellow' ? 'bg-yellow-600 text-white border-yellow-400'
            : tone === 'blue' ? 'bg-blue-600 text-white border-blue-400'
            : tone === 'green' ? 'bg-green-600 text-white border-green-400'
            : tone === 'red' ? 'bg-red-600 text-white border-red-400'
            : tone === 'gray' ? 'bg-gray-600 text-white border-gray-400'
            : 'bg-indigo-600 text-white border-indigo-400';
          const inactiveClass = tone === 'yellow' ? 'bg-gray-800 text-yellow-300 border-yellow-700 hover:bg-gray-700'
            : tone === 'blue' ? 'bg-gray-800 text-blue-300 border-blue-700 hover:bg-gray-700'
            : tone === 'green' ? 'bg-gray-800 text-green-300 border-green-700 hover:bg-gray-700'
            : tone === 'red' ? 'bg-gray-800 text-red-300 border-red-700 hover:bg-gray-700'
            : tone === 'gray' ? 'bg-gray-800 text-gray-300 border-gray-600 hover:bg-gray-700'
            : 'bg-gray-800 text-indigo-300 border-indigo-700 hover:bg-gray-700';
          return (
            <button
              key={value}
              type="button"
              onClick={() => setPh0745CandlePatternFilter(value)}
              aria-pressed={active}
              className={`px-3 py-1.5 rounded border font-semibold transition-colors ${active ? activeClass : inactiveClass}`}
            >
              {label} ({count})
            </button>
          );
        })}
      </div>
      <p className="text-xs text-gray-500 mt-1">
        Uses only the fully closed 07:45–08:00 AM Philippine-time 15m candle. Doji body is ≤10% of the candle range; Spinning Top is &gt;10% to ≤30%. This filter is independent of other scanner filters.
      </p>
    </div>

    {/* 🇵🇭 Previous 8AM PH Close — live price above/below filter */}
    <div>
      <p className="text-gray-400 mb-2 font-semibold">🇵🇭 Current Price vs Previous 8AM PH Close:</p>
      <div className="flex flex-wrap gap-2">
        {([
          ['all', 'All'],
          ['above', 'Above Previous 8AM Close'],
          ['below', 'Below Previous 8AM Close'],
          ['equal', 'Equal to Previous 8AM Close'],
          ['na', 'No Data'],
        ] as const).map(([value, label]) => {
          const count = value === 'all'
            ? signals.length
            : signals.filter((item) => {
                const status = String(item.phPreviousCloseLiveStatus ?? '').toUpperCase();
                if (value === 'na') return status === 'REFERENCE UNAVAILABLE';
                return status === (value === 'equal' ? 'AT REFERENCE' : value.toUpperCase());
              }).length;
          const active = previous8amPhCloseFilter === value;
          const activeClass = value === 'above' ? 'bg-green-600 text-white border-green-400'
            : value === 'below' ? 'bg-red-600 text-white border-red-400'
            : value === 'equal' ? 'bg-yellow-600 text-white border-yellow-400'
            : value === 'na' ? 'bg-gray-600 text-white border-gray-400'
            : 'bg-indigo-600 text-white border-indigo-400';
          const inactiveClass = value === 'above' ? 'bg-gray-800 text-green-300 border-green-700 hover:bg-gray-700'
            : value === 'below' ? 'bg-gray-800 text-red-300 border-red-700 hover:bg-gray-700'
            : value === 'equal' ? 'bg-gray-800 text-yellow-300 border-yellow-700 hover:bg-gray-700'
            : value === 'na' ? 'bg-gray-800 text-gray-300 border-gray-600 hover:bg-gray-700'
            : 'bg-gray-800 text-indigo-300 border-indigo-700 hover:bg-gray-700';
          return (
            <button
              key={value}
              type="button"
              onClick={() => setPrevious8amPhCloseFilter(value)}
              aria-pressed={active}
              className={`px-3 py-1.5 rounded border font-semibold transition-colors ${active ? activeClass : inactiveClass}`}
            >
              {label} ({count})
            </button>
          );
        })}
      </div>
      <p className="text-xs text-gray-500 mt-1">
        Compares the live current price with the fixed close of the previous completed 07:45–08:00 AM Philippine-time 15m candle. The reference stays unchanged throughout the active 8AM–8AM PH session.
      </p>
    </div>

    {/* Lagged 8AM PH Close live-price filter */}
    <div>
      <p className="text-gray-400 mb-2 font-semibold">🇵🇭 Current Price vs Lagged 8AM PH Close:</p>
      <div className="flex flex-wrap gap-2">
        {([
          ['all', 'All'],
          ['above', 'Above Lagged 8AM Close'],
          ['below', 'Below Lagged 8AM Close'],
          ['equal', 'Equal to Lagged 8AM Close'],
          ['na', 'No Data'],
        ] as const).map(([value, label]) => {
          const count = value === 'all' ? signals.length : signals.filter((item) => {
            const status = String(item.phLaggedCloseLiveStatus ?? '').toUpperCase();
            if (value === 'na') return status === 'REFERENCE UNAVAILABLE';
            return status === (value === 'equal' ? 'AT REFERENCE' : value.toUpperCase());
          }).length;
          const active = lagged8amPhCloseFilter === value;
          const activeClass = value === 'above' ? 'bg-green-600 text-white border-green-400'
            : value === 'below' ? 'bg-red-600 text-white border-red-400'
            : value === 'equal' ? 'bg-yellow-600 text-white border-yellow-400'
            : value === 'na' ? 'bg-gray-600 text-white border-gray-400'
            : 'bg-indigo-600 text-white border-indigo-400';
          const inactiveClass = value === 'above' ? 'bg-gray-800 text-green-300 border-green-700 hover:bg-gray-700'
            : value === 'below' ? 'bg-gray-800 text-red-300 border-red-700 hover:bg-gray-700'
            : value === 'equal' ? 'bg-gray-800 text-yellow-300 border-yellow-700 hover:bg-gray-700'
            : value === 'na' ? 'bg-gray-800 text-gray-300 border-gray-600 hover:bg-gray-700'
            : 'bg-gray-800 text-indigo-300 border-indigo-700 hover:bg-gray-700';
          return <button key={value} type="button" onClick={() => setLagged8amPhCloseFilter(value)}
            aria-pressed={active}
            className={`px-3 py-1.5 rounded border font-semibold transition-colors ${active ? activeClass : inactiveClass}`}>
            {label} ({count})
          </button>;
        })}
      </div>
      <p className="text-xs text-gray-500 mt-1">
        Live price compared with the lagged 07:45–08:00 AM PH candle close, one completed session older than Previous 8AM PH Close. Reference is fixed during the current 8AM–8AM PH session.
      </p>
    </div>

    {/* EMA14 position relative to EMA70 and EMA200 — latest 15m candle */}
    <div>
      <p className="text-gray-400 mb-2 font-semibold">15m EMA14 Position Between EMA70–EMA200:</p>
      <div className="flex flex-wrap gap-2">
        {([
          ['all', 'All'],
          ['inside', 'EMA14 Inside'],
          ['outside', 'EMA14 Outside'],
          ['na', 'No Data'],
        ] as const).map(([value, label]) => {
          const count = value === 'all'
            ? signals.length
            : signals.filter((item) => {
                const rows = Array.isArray(item.ema14InsideResults) ? item.ema14InsideResults : [];
                const latest = rows[rows.length - 1];
                const available = latest &&
                  Number.isFinite(latest.ema14) &&
                  Number.isFinite(latest.ema70) &&
                  Number.isFinite(latest.ema200);
                if (value === 'na') return !available;
                if (!available) return false;
                return value === 'inside' ? latest.inside === true : latest.inside === false;
              }).length;
          const active = ema14InsideEMA70EMA200Filter === value;
          const activeClass = value === 'inside'
            ? 'bg-yellow-600 text-white border-yellow-400'
            : value === 'outside'
              ? 'bg-blue-600 text-white border-blue-400'
              : value === 'na'
                ? 'bg-gray-600 text-white border-gray-400'
                : 'bg-indigo-600 text-white border-indigo-400';
          const inactiveClass = value === 'inside'
            ? 'bg-gray-800 text-yellow-300 border-yellow-700 hover:bg-gray-700'
            : value === 'outside'
              ? 'bg-gray-800 text-blue-300 border-blue-700 hover:bg-gray-700'
              : value === 'na'
                ? 'bg-gray-800 text-gray-300 border-gray-600 hover:bg-gray-700'
                : 'bg-gray-800 text-indigo-300 border-indigo-700 hover:bg-gray-700';
          return (
            <button
              key={value}
              type="button"
              onClick={() => { setEma14InsideEMA70EMA200Filter(value); setTablePage(0); }}
              aria-pressed={active}
              className={`px-3 py-1.5 rounded border font-semibold transition-colors ${active ? activeClass : inactiveClass}`}
            >
              {label} ({count})
            </button>
          );
        })}
      </div>
      <p className="text-xs text-gray-500 mt-1">
        Uses the latest 15m EMA values. EMA14 must be strictly between EMA70 and EMA200; the EMA70/EMA200 order does not matter. This filter is independent of other scanner filters.
      </p>
    </div> 

    {/* EMA50 position relative to EMA100 and EMA200 — latest 15m candle */}
    <div>
      <p className="text-gray-400 mb-2 font-semibold">15m EMA50 Position Between EMA100–EMA200:</p>
      <div className="flex flex-wrap gap-2">
        {([
          ['all', 'All'],
          ['inside', 'EMA50 Inside'],
          ['outside', 'EMA50 Outside'],
          ['na', 'No Data'],
        ] as const).map(([value, label]) => {
          const count = value === 'all'
            ? signals.length
            : signals.filter((item) => {
                const rows = Array.isArray(item.ema50InsideResults) ? item.ema50InsideResults : [];
                const latest = rows[rows.length - 1];
                const available = latest &&
                  Number.isFinite(latest.ema50) &&
                  Number.isFinite(latest.ema100) &&
                  Number.isFinite(latest.ema200);
                if (value === 'na') return !available;
                if (!available) return false;
                return value === 'inside' ? latest.inside === true : latest.inside === false;
              }).length;
          const active = ema50InsideEMA100EMA200Filter === value;
          const activeClass = value === 'inside'
            ? 'bg-emerald-600 text-white border-emerald-400'
            : value === 'outside'
              ? 'bg-sky-600 text-white border-sky-400'
              : value === 'na'
                ? 'bg-gray-600 text-white border-gray-400'
                : 'bg-indigo-600 text-white border-indigo-400';
          const inactiveClass = value === 'inside'
            ? 'bg-gray-800 text-emerald-300 border-emerald-700 hover:bg-gray-700'
            : value === 'outside'
              ? 'bg-gray-800 text-sky-300 border-sky-700 hover:bg-gray-700'
              : value === 'na'
                ? 'bg-gray-800 text-gray-300 border-gray-600 hover:bg-gray-700'
                : 'bg-gray-800 text-indigo-300 border-indigo-700 hover:bg-gray-700';
          return (
            <button
              key={value}
              type="button"
              onClick={() => { setEma50InsideEMA100EMA200Filter(value); setTablePage(0); }}
              aria-pressed={active}
              className={`px-3 py-1.5 rounded border font-semibold transition-colors ${active ? activeClass : inactiveClass}`}
            >
              {label} ({count})
            </button>
          );
        })}
      </div>
      <p className="text-xs text-gray-500 mt-1">
        Uses the latest 15m EMA values. EMA50 is inside only when it is strictly between EMA100 and EMA200, regardless of which EMA is higher. Uses the same calculation and availability rules as the EMA14 / EMA70–200 filter.
      </p>
    </div>


    {/* 🧭 15m Trade Setup Filter */}
    <div>
      <p className="text-gray-400 mb-2 font-semibold">🧭 15m Possible Pullback:</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setTradeSetupFilter(v => v === 'buy' ? 'all' : 'buy')} className={`px-3 py-1.5 rounded border font-semibold ${tradeSetupFilter === 'buy' ? 'bg-green-600 text-white border-green-400' : 'bg-gray-800 text-green-300 border-green-700 hover:bg-gray-700'}`}>POSSIBLE PULLBACK — PRESSURE BUY ({signals.filter(s => s.multiTimeframeAlignment?.['15m']?.bearishBreakout === true && s.multiTimeframeAlignment?.['15m']?.bullishDivergence?.divergence === true).length})</button>
        <button type="button" onClick={() => setTradeSetupFilter(v => v === 'sell' ? 'all' : 'sell')} className={`px-3 py-1.5 rounded border font-semibold ${tradeSetupFilter === 'sell' ? 'bg-red-600 text-white border-red-400' : 'bg-gray-800 text-red-300 border-red-700 hover:bg-gray-700'}`}>POSSIBLE PULLBACK — PRESSURE SELL ({signals.filter(s => s.multiTimeframeAlignment?.['15m']?.bullishBreakout === true && s.multiTimeframeAlignment?.['15m']?.bearishDivergence?.divergence === true).length})</button>
      </div>
      <p className="text-xs text-gray-500 mt-1">Tap the active filter again to show all possible pullbacks.</p>
    </div>

    {/* Multi-timeframe accumulation filters */}
    <div className="border border-emerald-800 rounded-lg p-3 bg-gray-900">
      <p className="text-emerald-300 mb-2 font-semibold">🟢 Accumulation Filters — existing 15m / 1h / 4h analysis</p>
      <div className="flex flex-wrap gap-2">
        {([
          ['all', `All (${signals.length})`],
          ['confirmed', `Confirmed accumulation (${signalCounts.accumulationConfirmed})`],
          ['strong', `Strong accumulation ≥75% (${signalCounts.accumulationStrong})`],
          ['early-15m', `Early 15M accumulation (${signalCounts.accumulationEarly15m})`],
          ['multi-timeframe', `2+ timeframe accumulation (${signalCounts.accumulationMultiTimeframe})`],
        ] as const).map(([value, label]) => (
          <button key={value} type="button" onClick={() => { setWeakPumpDumpFilter('all'); setAccumulationFilter(value); }}
            aria-pressed={accumulationFilter === value}
            className={`px-3 py-1.5 rounded border text-xs font-semibold ${accumulationFilter === value ? 'bg-emerald-500 text-gray-950 border-emerald-300' : 'bg-gray-800 text-emerald-200 border-emerald-800 hover:bg-gray-700'}`}>
            {label}
          </button>
        ))}
      </div>
      <p className="text-[10px] text-gray-500 mt-2">Strong = confirmed combined accumulation with at least 75% confidence. Early 15M = the 15M detector is positive, whether or not 1H/4H have confirmed. Multi-timeframe = at least two of 15M, 1H and 4H are positive. Symbols with incomplete accumulation data are excluded when a filter is active.</p>
      <div className="flex flex-wrap items-center gap-2 mt-3 pt-2 border-t border-gray-700">
        <span className="text-[11px] text-gray-400">Sort by accumulation confidence (%):</span>
        <button type="button" onClick={() => setAccumulationSortOrder('desc')}
          aria-pressed={accumulationSortOrder === 'desc'}
          className={`px-3 py-1.5 rounded border text-xs font-semibold ${accumulationSortOrder === 'desc' ? 'bg-emerald-600 text-white border-emerald-400' : 'bg-gray-800 text-emerald-300 border-emerald-800 hover:bg-gray-700'}`}>
          Highest → Lowest ↓
        </button>
        <button type="button" onClick={() => setAccumulationSortOrder('asc')}
          aria-pressed={accumulationSortOrder === 'asc'}
          className={`px-3 py-1.5 rounded border text-xs font-semibold ${accumulationSortOrder === 'asc' ? 'bg-emerald-600 text-white border-emerald-400' : 'bg-gray-800 text-emerald-300 border-emerald-800 hover:bg-gray-700'}`}>
          Lowest → Highest ↑
        </button>
            </div>
    </div>

    {/* Weak pump / dump filters */}
    <div className="border border-amber-800 rounded-lg p-3 bg-gray-900">
      <p className="text-amber-300 mb-2 font-semibold">↕️ Weak Pump / Dump Filters</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => { setAccumulationFilter('all'); setWeakPumpDumpFilter(v => v === 'pump-no-strong' ? 'all' : 'pump-no-strong'); }}
          aria-pressed={weakPumpDumpFilter === 'pump-no-strong'}
          className={`px-3 py-1.5 rounded border text-xs font-semibold ${weakPumpDumpFilter === 'pump-no-strong' ? 'bg-green-600 text-white border-green-400' : 'bg-gray-800 text-green-300 border-green-800 hover:bg-gray-700'}`}>
          PUMP — NO STRONG SIGNAL ({signalCounts.pumpNoStrong})
        </button>
        <button type="button" onClick={() => { setAccumulationFilter('all'); setWeakPumpDumpFilter(v => v === 'dump-no-strong' ? 'all' : 'dump-no-strong'); }}
          aria-pressed={weakPumpDumpFilter === 'dump-no-strong'}
          className={`px-3 py-1.5 rounded border text-xs font-semibold ${weakPumpDumpFilter === 'dump-no-strong' ? 'bg-red-600 text-white border-red-400' : 'bg-gray-800 text-red-300 border-red-800 hover:bg-gray-700'}`}>
          DUMP — NO STRONG SIGNAL ({signalCounts.dumpNoStrong})
        </button>
        <button type="button" onClick={() => setWeakPumpDumpFilter('all')}
          className={`px-3 py-1.5 rounded border text-xs font-semibold ${weakPumpDumpFilter === 'all' ? 'bg-gray-600 text-white border-gray-400' : 'bg-gray-800 text-gray-300 border-gray-600 hover:bg-gray-700'}`}>
          Clear weak pump/dump filter
        </button>
      </div>
      <p className="text-[10px] text-gray-500 mt-2">These filters show coins whose existing RSI lookback direction is pump or dump while the current signal classifier returns NO STRONG SIGNAL. They do not change the existing signal thresholds or create BUY/SELL recommendations.</p>
      <div className="flex flex-wrap items-center gap-2 mt-3 pt-2 border-t border-gray-700">
        <span className="text-[11px] text-gray-400">Sort by RSI pump/dump strength:</span>
        <button type="button" onClick={() => setWeakPumpDumpSortOrder('desc')}
          aria-pressed={weakPumpDumpSortOrder === 'desc'}
          className={`px-3 py-1.5 rounded border text-xs font-semibold ${weakPumpDumpSortOrder === 'desc' ? 'bg-amber-600 text-white border-amber-400' : 'bg-gray-800 text-amber-300 border-amber-800 hover:bg-gray-700'}`}>
          Highest → Lowest ↓
        </button>
        <button type="button" onClick={() => setWeakPumpDumpSortOrder('asc')}
          aria-pressed={weakPumpDumpSortOrder === 'asc'}
          className={`px-3 py-1.5 rounded border text-xs font-semibold ${weakPumpDumpSortOrder === 'asc' ? 'bg-amber-600 text-white border-amber-400' : 'bg-gray-800 text-amber-300 border-amber-800 hover:bg-gray-700'}`}>
          Lowest → Highest ↑
        </button>
            </div>
    </div>

    {/* ✅ Signal Filters Section */}
    <div>
      <p className="text-gray-400 mb-2 font-semibold">📈 Signal Filters — Tap to show signals based on technical zones or momentum shifts:</p>
      <div className="flex flex-wrap gap-2">
        {[
  {
    label: 'MAX ZONE PUMP',
    key: 'MAX ZONE PUMP',
    count: signalCounts.maxZonePump,
    color: 'text-yellow-300',
  },
  {
    label: 'MAX ZONE DUMP',
    key: 'MAX ZONE DUMP',
    count: signalCounts.maxZoneDump,
    color: 'text-yellow-400',
  },
  {
    label: 'UPPER-MIDDLE ZONE PUMP',
    key: 'UPPER-MIDDLE ZONE PUMP',
    count: signalCounts.upperMiddleZonePump,
    color: 'text-orange-300',
  },
  {
    label: 'UPPER-MIDDLE ZONE DUMP',
    key: 'UPPER-MIDDLE ZONE DUMP',
    count: signalCounts.upperMiddleZoneDump,
    color: 'text-orange-400',
  },
  {
    label: 'BALANCE ZONE PUMP',
    key: 'BALANCE ZONE PUMP',
    count: signalCounts.balanceZonePump,
    color: 'text-purple-300',
  },
  {
    label: 'BALANCE ZONE DUMP',
    key: 'BALANCE ZONE DUMP',
    count: signalCounts.balanceZoneDump,
    color: 'text-purple-400',
  },
  {
    label: 'LOWER-MIDDLE ZONE PUMP',
    key: 'LOWER-MIDDLE ZONE PUMP',
    count: signalCounts.lowerMiddleZonePump,
    color: 'text-cyan-300',
  },
  {
    label: 'LOWER-MIDDLE ZONE DUMP',
    key: 'LOWER-MIDDLE ZONE DUMP',
    count: signalCounts.lowerMiddleZoneDump,
    color: 'text-cyan-400',
  },
  {
    label: 'LOWEST ZONE PUMP',
    key: 'LOWEST ZONE PUMP',
    count: signalCounts.lowestZonePump,
    color: 'text-yellow-500',
  },
  {
    label: 'LOWEST ZONE DUMP',
    key: 'LOWEST ZONE DUMP',
    count: signalCounts.lowestZoneDump,
    color: 'text-yellow-600',
  },
	
        ].map(({ label, key, count, color }) => (
          <button
            key={key}
            onClick={() => setSignalFilter(signalFilter === key ? null : key)}
            className={`px-3 py-1 rounded-full flex items-center gap-1 ${
              signalFilter === key
                ? 'bg-green-500 text-black'
                : 'bg-gray-700 text-white'
            }`}
          >
            <span>{label}</span>
            <span className={`text-xs font-bold ${color}`}>{count}</span>
          </button>
        ))}
      </div>
    </div>

    {/* Coin-to-coin comparison and data export. This uses current analyzed snapshots only. */}
    <div className="border border-cyan-800 rounded-lg bg-gray-900 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-semibold text-cyan-300">🧬 Coin Similarity & Data Export</p>
          <p className="text-[11px] text-gray-400">Compare normalized technical snapshots across analyzed coins · no additional Binance requests.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => downloadScannerData('csv')} disabled={!signals.length}
            className="rounded border border-emerald-700 bg-emerald-900/50 px-3 py-1.5 text-xs text-emerald-200 disabled:opacity-40">Download CSV</button>
          <button type="button" onClick={() => downloadScannerData('json')} disabled={!signals.length}
            className="rounded border border-sky-700 bg-sky-900/50 px-3 py-1.5 text-xs text-sky-200 disabled:opacity-40">Download JSON</button>
          <button type="button" onClick={() => setSimilarityPanelExpanded(value => !value)}
            aria-expanded={similarityPanelExpanded} className="rounded border border-gray-600 bg-gray-800 px-3 py-1.5 text-xs text-gray-200">
            {similarityPanelExpanded ? 'Hide comparison' : 'Compare coins'}
          </button>
        </div>
      </div>
      {similarityPanelExpanded && (
        <div className="mt-3 space-y-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs text-gray-300">
              <span>Reference coin</span>
              <select value={coinSimilarityResults.referenceSymbol} onChange={(event) => setSimilarityReferenceSymbol(event.target.value)}
                className="rounded border border-gray-600 bg-gray-800 px-2 py-2 text-white">
                {signals.map((item: any) => <option key={item.symbol} value={item.symbol}>{item.symbol}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-gray-300">
              <span>Minimum similarity</span>
              <select value={similarityMinimumScore} onChange={(event) => setSimilarityMinimumScore(Number(event.target.value))}
                className="rounded border border-gray-600 bg-gray-800 px-2 py-2 text-white">
                <option value={60}>60% or higher</option>
                <option value={70}>70% or higher</option>
                <option value={80}>80% or higher</option>
                <option value={90}>90% or higher</option>
                <option value={95}>95% or higher</option>
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-gray-300">
            <span>Reference: <strong className="text-cyan-300">{coinSimilarityResults.referenceSymbol || 'Waiting for analyzed coins'}</strong></span>
            <span>Similar coins: <strong className="text-emerald-300">{coinSimilarityResults.rows.filter((row: any) => row.score >= similarityMinimumScore).length}</strong></span>
            <span>Analyzed universe: <strong>{signals.length}</strong></span>
          </div>
          <div className="max-h-80 overflow-auto rounded border border-gray-700">
            <table className="w-full min-w-[480px] text-xs">
              <thead className="sticky top-0 bg-gray-800 text-gray-300"><tr>
                <th className="p-2 text-left">Coin</th><th className="p-2 text-right">Similarity</th><th className="p-2 text-right">Matched data</th><th className="p-2 text-left">Trend</th>
              </tr></thead>
              <tbody>
                {coinSimilarityResults.rows.filter((row: any) => row.score >= similarityMinimumScore).slice(0, 30).map((row: any) => (
                  <tr key={row.symbol} className="border-t border-gray-800 hover:bg-gray-800/70">
                    <td className="p-2 font-semibold text-white">{row.symbol}</td>
                    <td className="p-2 text-right font-bold text-emerald-300 tabular-nums">{row.score}%</td>
                    <td className="p-2 text-right tabular-nums">{row.matchedFeatureCount}/9</td>
                    <td className="p-2 text-gray-300">{String(row.mainTrend).toUpperCase()}</td>
                  </tr>
                ))}
                {coinSimilarityResults.rows.filter((row: any) => row.score >= similarityMinimumScore).length === 0 && (
                  <tr><td colSpan={4} className="p-4 text-center text-gray-500">No coins meet this threshold with enough shared data.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] leading-relaxed text-gray-500">
            Similarity compares RSI14, 24h percentage change, price distance from EMA14/50/70/100/200, position within the previous PH session range, and funding rate when available. At least four shared measurements are required. This is a technical-snapshot similarity score, not historical price correlation or a prediction. CSV exports a compact snapshot; JSON exports the full analyzed signal objects currently held by the scanner (not raw OHLCV candle history).
          </p>
        </div>
      )}
    </div>

    {/* 🔎 Scanner Output Filters */}
    <div className="border border-gray-700 rounded-lg p-3 bg-gray-900">
      <p className="text-gray-400 mb-2 font-semibold">🔎 Table Filters</p>
      <div className="space-y-2">
        <details className="group rounded-lg border border-gray-700 bg-gray-950/60 p-3">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-gray-200">
            <span>📊 RSI & Momentum</span>
            <span className="flex items-center gap-2 text-xs font-normal text-gray-400">
              { [rsi14Filter, rsi14Change15mFilter, rsi14Change2hFilter, rsi14Change4hFilter, rsi14Change1dFilter, rsi14Change1MFilter].filter(v => v !== 'all').length } active
              <span className="transition-transform group-open:rotate-180">⌄</span>
            </span>
          </summary>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1 text-xs text-gray-300">
          <span>RSI14</span>
          <select value={rsi14Filter} onChange={(e) => setRsi14Filter(e.target.value as typeof rsi14Filter)} className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-white">
            <option value="all">All</option>
            <option value="above50">Above 50</option>
            <option value="below50">50 or below</option>
          </select>
        </label>
        {([
          ['15m', rsi14Change15mFilter, setRsi14Change15mFilter],
          ['2H', rsi14Change2hFilter, setRsi14Change2hFilter],
          ['4H', rsi14Change4hFilter, setRsi14Change4hFilter],
          ['1D', rsi14Change1dFilter, setRsi14Change1dFilter],
          ['1M', rsi14Change1MFilter, setRsi14Change1MFilter]
        ] as const).map(([tf, value, setter]) => (
          <label key={`rsi14-change-filter-${tf}`} className="flex flex-col gap-1 text-xs text-gray-300">
            <span>{tf} RSI14 Weakening / Strengthening</span>
            <select value={value} onChange={(e) => setter(e.target.value as typeof value)} className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-white">
              <option value="all">All results</option>
              <option value="weakening">RSI14 Weakening</option>
              <option value="strengthening">RSI14 Strengthening</option>
              <option value="unchanged">Unchanged</option>
              <option value="na">N/A — no live RSI data</option>
            </select>
          </label>
        ))}
          </div>
        </details>
        <details className="group rounded-lg border border-gray-700 bg-gray-950/60 p-3">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-gray-200">
            <span>📈 EMA & Price Structure</span>
            <span className="flex items-center gap-2 text-xs font-normal text-gray-400">
              { [touchedEMA100Filter, touchedEMA100PreviousFilter, touchedEMA200Filter, touchedEMA200PreviousFilter, ema70200CrossFilter].filter(v => v !== 'all').length } active
              <span className="transition-transform group-open:rotate-180">⌄</span>
            </span>
          </summary>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1 text-xs text-gray-300">
          <span>Touched EMA100 (08:00–08:00 PH)</span>
          <select value={touchedEMA100Filter} onChange={(e) => setTouchedEMA100Filter(e.target.value as typeof touchedEMA100Filter)} className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-white">
            <option value="all">All</option>
            <option value="yes">Yes — touched this session</option>
            <option value="no">No — not touched this session</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs text-gray-300">
          <span>Touched EMA100 Previous Session (08:00–08:00 PH)</span>
          <select value={touchedEMA100PreviousFilter} onChange={(e) => setTouchedEMA100PreviousFilter(e.target.value as typeof touchedEMA100PreviousFilter)} className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-white">
            <option value="all">All</option>
            <option value="yes">Yes — touched previous session</option>
            <option value="no">No — not touched previous session</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs text-gray-300">
          <span>Touched EMA200 (08:00–08:00)</span>
          <select value={touchedEMA200Filter} onChange={(e) => setTouchedEMA200Filter(e.target.value as typeof touchedEMA200Filter)} className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-white">
            <option value="all">All</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs text-gray-300">
          <span>Touched EMA200 Previous Session (08:00–08:00 PH)</span>
          <select value={touchedEMA200PreviousFilter} onChange={(e) => setTouchedEMA200PreviousFilter(e.target.value as typeof touchedEMA200PreviousFilter)} className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-white">
            <option value="all">All</option>
            <option value="yes">Yes — touched previous session</option>
            <option value="no">No — not touched previous session</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs text-gray-300">
          <span>EMA70/200 Cross (08:00–08:00)</span>
          <select value={ema70200CrossFilter} onChange={(e) => setEma70200CrossFilter(e.target.value as typeof ema70200CrossFilter)} className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-white">
            <option value="all">All</option>
            <option value="bullish">Bullish Cross</option>
            <option value="bearish">Bearish Cross</option>
            <option value="no">No Cross</option>
          </select>
        </label>
          </div>
        </details>
        <details className="group rounded-lg border border-gray-700 bg-gray-950/60 p-3">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-gray-200">
            <span>🧭 Trend & Multi-Timeframe Alignment</span>
            <span className="flex items-center gap-2 text-xs font-normal text-gray-400">
              { [mtfAlignmentFilter, dailyTrendDirectionFilter, mtfTrendDirectionFilter].filter(v => v !== 'all').length } active
              <span className="transition-transform group-open:rotate-180">⌄</span>
            </span>
          </summary>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1 text-xs text-gray-300">
          <span>MTF Alignment (15m / 2H / 4H / 1D / 1M)</span>
          <select value={mtfAlignmentFilter} onChange={(e) => setMtfAlignmentFilter(e.target.value as typeof mtfAlignmentFilter)} className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-white">
            <option value="all">All alignment results</option>
            <option value="5">5/5 — All five aligned</option>
            <option value="4">4 aligned — available data</option>
            <option value="3">3 aligned — available data</option>
            <option value="2">2 aligned — available data</option>
            <option value="1">1 aligned — available data</option>
            <option value="0">0 aligned — available data</option>
            <option value="na">N/A — Incomplete alignment data</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs text-gray-300">
          <span>1D Main Trend Direction</span>
          <select value={dailyTrendDirectionFilter} onChange={(e) => setDailyTrendDirectionFilter(e.target.value as typeof dailyTrendDirectionFilter)} className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-white">
            <option value="all">All 1D trend directions</option>
            <option value="bullish">1D Bullish</option>
            <option value="bearish">1D Bearish</option>
            <option value="na">N/A — 1D trend unavailable</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs text-gray-300">
          <span>MTF Main Trend Direction</span>
          <select value={mtfTrendDirectionFilter} onChange={(e) => setMtfTrendDirectionFilter(e.target.value as typeof mtfTrendDirectionFilter)} className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-white">
            <option value="all">All trend directions</option>
            <option value="bullish">All available timeframes Bullish</option>
            <option value="bearish">All available timeframes Bearish</option>
            <option value="mixed">Mixed — Bullish and Bearish</option>
            <option value="na">N/A — Incomplete trend data</option>
          </select>
        </label>
          </div>
        </details>
        <details className="group rounded-lg border border-gray-700 bg-gray-950/60 p-3">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-gray-200">
            <span>🔎 Divergence</span>
            <span className="flex items-center gap-2 text-xs font-normal text-gray-400">
              { [previousDivergence15mFilter, previousDivergence2hFilter, previousDivergence4hFilter, previousDivergence1dFilter, previousDivergence1MFilter, dailyBullishDivergenceFilter, dailyBearishDivergenceFilter].filter(v => v !== 'all').length } active
              <span className="transition-transform group-open:rotate-180">⌄</span>
            </span>
          </summary>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {([
          ['15m', previousDivergence15mFilter, setPreviousDivergence15mFilter],
          ['2H', previousDivergence2hFilter, setPreviousDivergence2hFilter],
          ['4H', previousDivergence4hFilter, setPreviousDivergence4hFilter],
          ['1D', previousDivergence1dFilter, setPreviousDivergence1dFilter],
          ['1M', previousDivergence1MFilter, setPreviousDivergence1MFilter]
        ] as const).map(([tf, value, setter]) => (
          <label key={`previous-divergence-filter-${tf}`} className="flex flex-col gap-1 text-xs text-gray-300">
            <span>{tf} Previous Closed Session Divergence</span>
            <select value={value} onChange={(e) => setter(e.target.value as typeof value)} className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-white">
              <option value="all">All results</option>
              <option value="bullish">Bullish divergence</option>
              <option value="bearish">Bearish divergence</option>
              <option value="both">Both directions</option>
              <option value="none">No divergence</option>
              <option value="na">N/A — insufficient data</option>
            </select>
          </label>
        ))}
        <label className="flex flex-col gap-1 text-xs text-gray-300">
          <span>1D Bullish Divergence</span>
          <select value={dailyBullishDivergenceFilter} onChange={(e) => setDailyBullishDivergenceFilter(e.target.value as typeof dailyBullishDivergenceFilter)} className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-white">
            <option value="all">All 1D bullish divergence results</option>
            <option value="yes">Yes — bullish divergence detected</option>
            <option value="no">No — no bullish divergence</option>
            <option value="na">N/A — insufficient 1D data</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs text-gray-300">
          <span>1D Bearish Divergence</span>
          <select value={dailyBearishDivergenceFilter} onChange={(e) => setDailyBearishDivergenceFilter(e.target.value as typeof dailyBearishDivergenceFilter)} className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-white">
            <option value="all">All 1D bearish divergence results</option>
            <option value="yes">Yes — bearish divergence detected</option>
            <option value="no">No — no bearish divergence</option>
            <option value="na">N/A — insufficient 1D data</option>
          </select>
        </label>
          </div>
        </details>
        <details className="group rounded-lg border border-gray-700 bg-gray-950/60 p-3">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-gray-200">
            <span>🚦 Previous Closed Session vs Other Previous (Confirmed)</span>
            <span className="flex items-center gap-2 text-xs font-normal text-gray-400">
              { [previousBreakout15mFilter, previousBreakout2hFilter, previousBreakout4hFilter, previousBreakout1dFilter, previousBreakout1MFilter].filter(v => v !== 'all').length } active
              <span className="transition-transform group-open:rotate-180">⌄</span>
            </span>
          </summary>
          <p className="mt-2 text-[11px] text-gray-400">Only the two previous completed sessions are compared: the previous session's HIGH/LOW versus the other previous session's HIGH/LOW. This is wick/range based (not close based); both directions can trigger together. Today's/current session is excluded. 15m, 2H, 4H and 1D use Philippine 08:00–08:00 boundaries; 1M uses calendar months.</p>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {([
          ['15m', previousBreakout15mFilter, setPreviousBreakout15mFilter],
          ['2H', previousBreakout2hFilter, setPreviousBreakout2hFilter],
          ['4H', previousBreakout4hFilter, setPreviousBreakout4hFilter],
          ['1D', previousBreakout1dFilter, setPreviousBreakout1dFilter],
          ['1M', previousBreakout1MFilter, setPreviousBreakout1MFilter]
        ] as const).map(([tf, value, setter]) => (
          <label key={`previous-breakout-filter-${tf}`} className="flex flex-col gap-1 text-xs text-gray-300">
            <span>{tf} Previous Session vs Other Previous Session</span>
            <select value={value} onChange={(e) => setter(e.target.value as typeof value)} className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-white">
              <option value="all">All results</option>
              <option value="bullish">Bullish high breakout</option>
              <option value="bearish">Bearish low breakout</option>
              <option value="both">Both high and low breakout</option>
              <option value="none">No breakout</option>
              <option value="na">N/A — insufficient data</option>
            </select>
          </label>
        ))}
          </div>
        </details>
        <details className="group rounded-lg border border-gray-700 bg-gray-950/60 p-3">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-gray-200">
            <span>🌙 1M Current Monthly Extreme Breakout</span>
            <span className="flex items-center gap-2 text-xs font-normal text-gray-400">
              {currentMonthlyBreakout1MFilter !== 'all' ? '1 active' : '0 active'}
              <span className="transition-transform group-open:rotate-180">⌄</span>
            </span>
          </summary>
          <p className="mt-2 text-[11px] text-gray-400">Uses only the current, still-forming Binance 1M candle. Its running HIGH is compared with the previous completed month's HIGH; its running LOW is compared with the previous completed month's LOW. Wick-based; updates as the monthly candle develops. This filter does not affect 15m, 2H, 4H, 1D or the previous-month breakout.</p>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <label className="flex flex-col gap-1 text-xs text-gray-300">
              <span>1M Current Month vs Previous Month</span>
              <select value={currentMonthlyBreakout1MFilter} onChange={(e) => setCurrentMonthlyBreakout1MFilter(e.target.value as typeof currentMonthlyBreakout1MFilter)} className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-white">
                <option value="all">All results</option>
                <option value="bullish">Bullish — current high broke previous high</option>
                <option value="bearish">Bearish — current low broke previous low</option>
                <option value="both">Both high and low broken</option>
                <option value="none">No breakout</option>
                <option value="na">N/A — monthly candle data unavailable</option>
              </select>
            </label>
          </div>
        </details>
        <details className="group rounded-lg border border-gray-700 bg-gray-950/60 p-3">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-gray-200">
            <span>💰 Funding</span>
            <span className="flex items-center gap-2 text-xs font-normal text-gray-400">
              { fundingRateFilter !== 'all' ? 1 : 0 } active
              <span className="transition-transform group-open:rotate-180">⌄</span>
            </span>
          </summary>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1 text-xs text-gray-300">
          <span>Funding Rate</span>
          <select value={fundingRateFilter} onChange={(e) => setFundingRateFilter(e.target.value as typeof fundingRateFilter)} className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-white">
            <option value="all">All</option>
            <option value="positive">Positive — longs pay shorts</option>
            <option value="negative">Negative — shorts pay longs</option>
            <option value="neutral">Neutral — zero rate</option>
          </select>
        </label>
          </div>
        </details>
      </div>
    </div>

    {/* Market category filter: local symbol mapping, no network requests. */}
    <details className="border border-violet-800 rounded-lg p-3 bg-gray-900">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-semibold text-violet-300">
        <span>🧭 Market Category Filter</span>
        <span className="text-xs font-normal text-gray-400">{marketCategoryFilter !== 'all' ? 1 : 0} active</span>
      </summary>
      <div className="pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <select
          id="market-category-filter"
          value={marketCategoryFilter}
          onChange={(event) => { setMarketCategoryFilter(event.target.value as 'all' | MarketCategory); setTablePage(0); }}
          className="max-w-full rounded border border-violet-700 bg-gray-800 px-3 py-2 text-sm text-white"
        >
          <option value="all">All Categories</option>
          {MARKET_CATEGORY_OPTIONS.map((category) => (
            <option key={category} value={category}>{category}</option>
          ))}
        </select>
        <span className="text-xs text-gray-400">
          {marketCategoryFilter === 'all' ? 'Showing every category' : `Filtering: ${marketCategoryFilter}`}
        </span>
      </div>
      <p className="mt-1 text-xs text-gray-500">
        Primary category is assigned by an explicit local symbol map. Unmapped contracts remain Other / Unclassified; no extra API requests are used.
      </p>
      </div>
    </details>

    {/* Daily Box Base filter — local filtering only; no Binance requests. */}
    <details className="border border-cyan-800 rounded-lg p-3 bg-gray-900">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-semibold text-cyan-300">
        <span>📦 1D Box Base Filter</span>
        <span className="text-xs font-normal text-gray-400">{(dailyBoxBaseFilter !== 'all' ? 1 : 0) + (dailyBoxPriceLocationFilter !== 'all' ? 1 : 0) + (dailyBoxExtremeCandleFilter !== 'all' ? 1 : 0)} active</span>
      </summary>
      <div className="pt-3 flex flex-wrap items-center gap-2">
        <select
          value={dailyBoxBaseFilter}
          onChange={(event) => { setDailyBoxBaseFilter(event.target.value as typeof dailyBoxBaseFilter); setTablePage(0); }}
          className="max-w-full rounded border border-cyan-700 bg-gray-800 px-3 py-2 text-sm text-white"
          aria-label="Filter main scanner by daily Box Base"
        >
          <option value="all">All 1D Box Base states</option>
          <option value="found">Valid Box Base found</option>
          <option value="bullish">Bullish breakout direction</option>
          <option value="bearish">Bearish breakdown direction</option>
          <option value="confirmed">Confirmed breakout / breakdown</option>
          <option value="expansion">Expansion detected</option>
          <option value="none">No valid Box Base</option>
          <option value="na">1D data unavailable</option>
        </select>
        <select
          value={dailyBoxPriceLocationFilter}
          onChange={(event) => { setDailyBoxPriceLocationFilter(event.target.value as typeof dailyBoxPriceLocationFilter); setTablePage(0); }}
          className="max-w-full rounded border border-cyan-700 bg-gray-800 px-3 py-2 text-sm text-white"
          aria-label="Filter main scanner by current price location relative to the 1D Box Base"
        >
          <option value="all">All Price Locations</option>
          <option value="above">Above Box High</option>
          <option value="inside">Inside Box</option>
          <option value="below">Below Box Low</option>
        </select>
        <select
          value={dailyBoxExtremeCandleFilter}
          onChange={(event) => { setDailyBoxExtremeCandleFilter(event.target.value as typeof dailyBoxExtremeCandleFilter); setTablePage(0); }}
          className="max-w-full rounded border border-cyan-700 bg-gray-800 px-3 py-2 text-sm text-white"
          aria-label="Filter 1D Box Base by whether its high and low occurred in the same daily candle"
        >
          <option value="all">All High / Low Candle Dates</option>
          <option value="same-candle">High &amp; Low in the Same Candle</option>
        </select>
        <span className="text-xs text-gray-400">Price location uses the current ticker price. All three filters run locally; no additional Binance scan is triggered.</span>
      </div>
    </details>

    {/* 1D RSI14 + Price Structure Holding — calculated from the already-loaded completed 1D candles. */}
    <details className="border border-violet-800 rounded-lg p-3 bg-gray-900">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-semibold text-violet-300">
        <span>📊 1D RSI14 + Structure Holding Filter</span>
        <span className="text-xs font-normal text-gray-400">{dailyRsiStructureFilter !== 'all' ? '1 active' : '0 active'}</span>
      </summary>
      <div className="pt-3 flex flex-wrap items-center gap-2">
        <select
          value={dailyRsiStructureFilter}
          onChange={(event) => { setDailyRsiStructureFilter(event.target.value as typeof dailyRsiStructureFilter); setTablePage(0); }}
          className="max-w-full rounded border border-violet-700 bg-gray-800 px-3 py-2 text-sm text-white"
          aria-label="Filter main scanner by daily RSI14 and price structure holding"
        >
          <option value="all">All 1D RSI / Structure states</option>
          <option value="bullish-aligned">Bullish RSI + Support Holding</option>
          <option value="bearish-aligned">Bearish RSI + Resistance Holding</option>
          <option value="rsi-above">RSI14 Holding Above 50</option>
          <option value="rsi-below">RSI14 Holding Below 50</option>
          <option value="rsi-consolidating">RSI14 Consolidating</option>
          <option value="support-holding">Bullish Support Holding</option>
          <option value="resistance-holding">Bearish Resistance Holding</option>
          <option value="structure-broken">RSI Holding but Structure Broken</option>
          <option value="na">1D Data Unavailable</option>
        </select>
        <span className="text-xs text-gray-400">Completed 1D candles only · RSI14 uses 10 recent values · no additional Binance requests.</span>
      </div>
    </details>

    <details className="border border-amber-800 rounded-lg p-3 bg-gray-900">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-semibold text-amber-300">
        <span>↕️ 1D Inverted Support / Resistance Levels Filter</span>
        <span className="text-xs font-normal text-gray-400">{dailyInvertedLevelsFilter !== 'all' ? '1 active' : '0 active'}</span>
      </summary>
      <div className="pt-3 flex flex-wrap items-center gap-2">
        <select
          value={dailyInvertedLevelsFilter}
          onChange={(event) => { setDailyInvertedLevelsFilter(event.target.value as typeof dailyInvertedLevelsFilter); setTablePage(0); }}
          className="max-w-full rounded border border-amber-700 bg-gray-800 px-3 py-2 text-sm text-white"
          aria-label="Filter daily inverted support and resistance levels"
        >
          <option value="all">All Support / Resistance arrangements</option>
          <option value="support-above-resistance">Inverted Levels — Support Above Resistance</option>
          <option value="normal">Normal Levels — Support Below Resistance</option>
          <option value="na">Support / Resistance Unavailable</option>
        </select>
        <span className="text-xs text-gray-400">Independent of the 1D RSI structure filter · uses existing daily swing levels · no additional Binance requests.</span>
      </div>
    </details>

    <details className="border border-cyan-800 rounded-lg p-3 bg-gray-900" open>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-semibold text-cyan-300">
        <span>📈 15M RSI14 Session Extremes — Philippine 08:00–08:00</span>
        <span className="text-xs font-normal text-gray-400">Current + previous session · local sorting</span>
      </summary>
      <div className="pt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => { setSortField('sessionRsiCurrentMin'); setSortOrder('asc'); setTablePage(0); }}
          className={`rounded border px-3 py-2 text-xs ${sortField === 'sessionRsiCurrentMin' && sortOrder === 'asc' ? 'border-cyan-400 bg-cyan-800 text-white' : 'border-gray-600 bg-gray-800 text-gray-200'}`}>
          Current session · Lowest RSI ↑
        </button>
        <button type="button" onClick={() => { setSortField('sessionRsiCurrentMax'); setSortOrder('desc'); setTablePage(0); }}
          className={`rounded border px-3 py-2 text-xs ${sortField === 'sessionRsiCurrentMax' && sortOrder === 'desc' ? 'border-cyan-400 bg-cyan-800 text-white' : 'border-gray-600 bg-gray-800 text-gray-200'}`}>
          Current session · Highest RSI ↓
        </button>
        <button type="button" onClick={() => { setSortField('sessionRsiPreviousMin'); setSortOrder('asc'); setTablePage(0); }}
          className={`rounded border px-3 py-2 text-xs ${sortField === 'sessionRsiPreviousMin' && sortOrder === 'asc' ? 'border-cyan-400 bg-cyan-800 text-white' : 'border-gray-600 bg-gray-800 text-gray-200'}`}>
          Previous session · Lowest RSI ↑
        </button>
        <button type="button" onClick={() => { setSortField('sessionRsiPreviousMax'); setSortOrder('desc'); setTablePage(0); }}
          className={`rounded border px-3 py-2 text-xs ${sortField === 'sessionRsiPreviousMax' && sortOrder === 'desc' ? 'border-cyan-400 bg-cyan-800 text-white' : 'border-gray-600 bg-gray-800 text-gray-200'}`}>
          Previous session · Highest RSI ↓
        </button>
        <button type="button" onClick={() => { setSortField('symbol'); setSortOrder('asc'); setTablePage(0); }}
          className="rounded border border-gray-600 bg-gray-800 px-3 py-2 text-xs text-gray-300">Reset sort</button>
        <select value={sessionRsiExtremeFilter}
          onChange={(event) => { setSessionRsiExtremeFilter(event.target.value as typeof sessionRsiExtremeFilter); setTablePage(0); }}
          className="max-w-full rounded border border-cyan-700 bg-gray-800 px-3 py-2 text-xs text-white"
          aria-label="Filter coins by 15-minute RSI14 session extremes">
          <option value="all">All session RSI extremes</option>
          <option value="current-low-30">Current session · RSI low ≤ 30</option>
          <option value="current-high-70">Current session · RSI high ≥ 70</option>
          <option value="previous-low-30">Previous session · RSI low ≤ 30</option>
          <option value="previous-high-70">Previous session · RSI high ≥ 70</option>
          <option value="na">Session RSI data unavailable</option>
        </select>
      </div>
      <p className="mt-2 text-[11px] text-gray-400">
        RSI14 is calculated continuously from 15-minute closes, then the minimum and maximum completed-candle RSI values are selected inside each 08:00–08:00 PH session. The current session excludes the still-forming 15M candle. Missing values sort last. No extra Binance requests are made.
      </p>
    </details>

    {/* 🔴 Clear Button */}
    <div>
      <button
        onClick={() => {
          // Main Scanner filters
          setSearch('');
          setTrendFilters([]);
          setSignalFilter(null);
          setRsi14Filter('all');
          setPriceChange24hFilter('all');
          setMsiFilter('all');
          setMarketCategoryFilter('all');
          setDailyBoxBaseFilter('all');
          setDailyBoxPriceLocationFilter('all');
          setDailyBoxExtremeCandleFilter('all');
          setDailyRsiStructureFilter('all');
          setDailyInvertedLevelsFilter('all');
          setSessionRsiExtremeFilter('all');
          setSortField('symbol');
          setSortOrder('asc');
          setAccumulationSortOrder('desc');
          setWeakPumpDumpSortOrder('desc');
          setEupPriceChangeSort('none');
          setPossibleReversalSortOrder('desc');
          setConfirmedReversalSortOrder('desc');
          setTodayPhChangeFilter('all');
          setPrevious8amPhCloseFilter('all');
          setLagged8amPhCloseFilter('all');
          setPh0745CandlePatternFilter('all');
          setEma14InsideEMA70EMA200Filter('all');
          setEma50InsideEMA100EMA200Filter('all');
          setFoundationConditionFilter('all');
          setTradeSetupFilter('all');
          setAccumulationFilter('all');
          setWeakPumpDumpFilter('all');
          setFundingRateFilter('all');
          setMtfAlignmentFilter('all');
          setMtfTrendDirectionFilter('all');
          setDailyTrendDirectionFilter('all');
          setPreviousDivergence15mFilter('all');
          setPreviousDivergence2hFilter('all');
          setPreviousDivergence4hFilter('all');
          setPreviousDivergence1dFilter('all');
          setPreviousDivergence1MFilter('all');
          setPreviousBreakout15mFilter('all');
          setPreviousBreakout2hFilter('all');
          setPreviousBreakout4hFilter('all');
          setPreviousBreakout1dFilter('all');
          setPreviousBreakout1MFilter('all');
          setCurrentMonthlyBreakout1MFilter('all');
          setDailyBullishDivergenceFilter('all');
          setDailyBearishDivergenceFilter('all');
          setRsi14Change15mFilter('all');
          setRsi14Change2hFilter('all');
          setRsi14Change4hFilter('all');
          setRsi14Change1dFilter('all');
          setRsi14Change1MFilter('all');
          setTouchedEMA200Filter('all');
          setTouchedEMA100Filter('all');
          setTouchedEMA200PreviousFilter('all');
          setTouchedEMA100PreviousFilter('all');
          setEma70200CrossFilter('all');

          // Secondary table filters
          setEupStageFilter('all');
          setPossibleReversalTableFilter('all');
          setConfirmedReversalTableFilter('all');
          setSrRejectionFilter('all');
          setDailyReversalFilter('all');

          // Restore all coins and return every table to its first page.
          setCoinListView('all');
          setTablePage(0);
          setPossibleReversalPage(0);
          setConfirmedReversalPage(0);
          setSrRejectionPage(0);
          setZoneTradePage(0);
          setDailyReversalPage(0);
        }}
        className="px-4 py-1.5 rounded-full bg-red-500 text-white hover:bg-red-600"
      >
        Clear All Filters
      </button>
    </div>
  </div>

{/* 📊 Summary Panel */}
<div className="w-full min-w-0 bg-gray-900 border border-gray-700 rounded-xl p-4 text-white text-sm shadow-md">
  <div className="flex flex-col gap-3">

    {/* 📈 Trend Counts */}
	<div className="border border-gray-700 rounded-lg p-3 bg-gray-900 shadow-sm">  
    <div className="flex items-center gap-2">
      <span>📈 Bull Trend:</span>
      <span className="text-green-400 font-bold">{summaryCounts.bullishMainTrendCount}</span>
    </div>
    <div className="flex items-center gap-2">
      <span>📉 Bear Trend:</span>
      <span className="text-red-400 font-bold">{summaryCounts.bearishMainTrendCount}</span>
    </div>
	</div>	

	{/* 📍 EMA14 Inside Range */}
	<div className="border border-gray-700 rounded-lg p-3 bg-gray-900 shadow-sm">  
    <div className="flex items-center gap-1">
      <span className="flex flex-col leading-tight">
        <span className="text-sm">📍 EMA14 Inside</span>
        <span className="text-sm">EMA70–200:</span>
      </span>
      <span className="text-yellow-400 font-bold text-lg">{summaryCounts.ema14InsideResultsCount}</span>
    </div>
</div>
		

{/* 💰 Funding Rate Summary */}
<div className="border border-gray-700 rounded-lg p-3 bg-gray-900 shadow-sm">
  <div className="text-white text-sm mb-2 font-semibold">💰 Funding Rate Summary</div>
  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
    <span className="text-green-400 font-semibold">🟢 Positive: {summaryCounts.positiveFundingCount}</span>
    <span className="text-red-400 font-semibold">🔴 Negative: {summaryCounts.negativeFundingCount}</span>
    <span className="text-gray-300 font-semibold">⚪ Neutral: {summaryCounts.neutralFundingCount}</span>
  </div>
  <div className="text-[10px] text-gray-500 mt-1">Counts cover all active USDT perpetuals from the latest successful Binance funding snapshot.</div>
</div>

{/* 🔹 24h Price Change Summary */}
    <div className="border border-gray-700 rounded-lg p-3 bg-gray-900 shadow-sm">
      <div className="text-white text-sm mb-2 font-semibold">🔹 24h Price Change Summary</div>
      <div className="flex items-center gap-4 text-sm">
        <span className="text-green-500 font-semibold">📈 Green: {summaryCounts.greenPriceChangeCount}</span>
        <span className="text-red-500 font-semibold">📉 Red: {summaryCounts.redPriceChangeCount}</span>     
      </div>
	</div>

{/* 🔸 Volume Color Summary */}
<div className="border border-gray-700 rounded-lg p-3 bg-gray-900 shadow-sm">
  <div className="text-white text-sm mb-2 font-semibold">🔸 Volume Color Summary</div>
  <div className="flex items-center gap-4 text-sm">
    <span className="text-green-400 font-semibold">🟢 Green Volume: {summaryCounts.greenVolumeCount}</span>
    <span className="text-red-400 font-semibold">🔴 Red Volume: {summaryCounts.redVolumeCount}</span>
  </div>
</div>

    {/* Foundation market overview dashboard */}
    <div className="border border-cyan-800 rounded-lg p-3 bg-gray-900 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div className="text-white text-sm font-semibold">Foundation Market Overview — 15M</div>
        <span className="text-[10px] text-gray-500">All analyzed coins · independent of table filters</span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        <div className="rounded bg-gray-800 p-2"><div className="text-[10px] text-gray-400">Bullish conditions</div><div className="text-lg font-bold text-green-400">{foundationCounts.bullish}</div></div>
        <div className="rounded bg-gray-800 p-2"><div className="text-[10px] text-gray-400">Bearish conditions</div><div className="text-lg font-bold text-red-400">{foundationCounts.bearish}</div></div>
        <div className="rounded bg-gray-800 p-2"><div className="text-[10px] text-gray-400">Bullish recovery</div><div className="text-lg font-bold text-emerald-300">{foundationCounts.recovery}</div></div>
        <div className="rounded bg-gray-800 p-2"><div className="text-[10px] text-gray-400">Bearish pullback</div><div className="text-lg font-bold text-orange-300">{foundationCounts.pullback}</div></div>
        <div className="rounded bg-gray-800 p-2"><div className="text-[10px] text-gray-400">No breakout</div><div className="text-lg font-bold text-gray-200">{foundationCounts.noBreakout}</div></div>
      </div>
    </div>

{/* 24H Market Breadth — independent market-wide distribution using existing ticker data. */}
<div className="border border-cyan-800 rounded-lg p-3 bg-gray-900 shadow-sm">
  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
    <div className="text-white text-sm font-semibold">📊 24H Market Breadth Distribution</div>
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[10px] text-gray-500">All active USDT perpetuals · auto-refresh ~60s · feeds Overall MSI (20% when coverage ≥80%) · {marketBreadthSnapshotUpdatedAt === null ? 'waiting for snapshot' : `updated ${new Date(marketBreadthSnapshotUpdatedAt).toLocaleTimeString()}`} · independent of table filters</span>
      <button
        type="button"
        onClick={refreshMarketBreadth}
        disabled={isRefreshingMarketBreadth || activeFuturesSymbols.length === 0}
        className="px-3 py-1.5 rounded-md border border-cyan-700 bg-cyan-950 text-cyan-200 text-xs font-semibold hover:bg-cyan-900 disabled:opacity-50 disabled:cursor-not-allowed"
        aria-label="Refresh 24H Market Breadth Distribution"
      >
        {isRefreshingMarketBreadth ? 'Refreshing…' : '↻ Refresh'}
      </button>
    </div>
  </div>
  {marketBreadthRefreshError && (
    <div className="text-[10px] text-red-300 mb-2" role="status">
      Manual refresh failed: {marketBreadthRefreshError}. The last successful snapshot is still displayed.
    </div>
  )}
  <div className="grid grid-cols-3 gap-2 text-xs">
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">Strong winners ≥ +5%</div><div className="text-xl font-bold text-green-400 tabular-nums">{marketBreadth.winners.toLocaleString()}</div></div>
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">Stable between −5% and +5%</div><div className="text-xl font-bold text-gray-200 tabular-nums">{marketBreadth.stable.toLocaleString()}</div></div>
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">Strong losers ≤ −5%</div><div className="text-xl font-bold text-red-400 tabular-nums">{marketBreadth.losers.toLocaleString()}</div></div>
  </div>
  <div className="mt-3 h-3 rounded-full overflow-hidden bg-gray-700 flex" aria-label="24H market breadth distribution">
    {marketBreadth.valid > 0 && <>
      <div className="bg-green-500 h-full" style={{ width: `${marketBreadth.winners / marketBreadth.valid * 100}%` }} />
      <div className="bg-gray-500 h-full" style={{ width: `${marketBreadth.stable / marketBreadth.valid * 100}%` }} />
      <div className="bg-red-500 h-full" style={{ width: `${marketBreadth.losers / marketBreadth.valid * 100}%` }} />
    </>}
  </div>
  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3 text-xs">
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">Bullish breadth</div><div className="font-bold text-green-400">{marketBreadth.bullishPercent === null ? '—' : `${marketBreadth.bullishPercent.toFixed(2)}%`}</div></div>
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">Bearish breadth</div><div className="font-bold text-red-400">{marketBreadth.bearishPercent === null ? '—' : `${marketBreadth.bearishPercent.toFixed(2)}%`}</div></div>
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">Breadth imbalance</div><div className={`font-bold ${(marketBreadth.imbalance ?? 0) > 0 ? 'text-green-400' : (marketBreadth.imbalance ?? 0) < 0 ? 'text-red-400' : 'text-gray-300'}`}>{marketBreadth.imbalance === null ? '—' : `${marketBreadth.imbalance > 0 ? '+' : ''}${marketBreadth.imbalance.toFixed(2)} pp`}</div></div>
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">Market participation</div><div className="font-bold text-white">{marketBreadth.participationPercent === null ? '—' : `${marketBreadth.participationPercent.toFixed(2)}%`}</div></div>
  </div>
  <div className={`text-sm font-bold mt-3 ${marketBreadth.classification.includes('BULLISH') ? 'text-green-400' : marketBreadth.classification.includes('BEARISH') ? 'text-red-400' : 'text-yellow-300'}`}>{marketBreadth.classification}</div>
  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3 text-xs">
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">Universe coverage</div><div className={`font-bold ${marketBreadth.isReliable ? 'text-green-400' : 'text-amber-300'}`}>{marketBreadth.coveragePercent === null ? '—' : `${marketBreadth.coveragePercent.toFixed(1)}%`}</div></div>
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">Relative breadth momentum</div><div className="font-bold text-cyan-300">{marketBreadthDynamics.momentum}</div><div className="text-[10px] text-gray-500 mt-1">Winner Δ: {marketBreadthDynamics.bullishDelta === null ? '—' : `${marketBreadthDynamics.bullishDelta > 0 ? '+' : ''}${marketBreadthDynamics.bullishDelta.toFixed(2)} pp`} · Loser Δ: {marketBreadthDynamics.bearishDelta === null ? '—' : `${marketBreadthDynamics.bearishDelta > 0 ? '+' : ''}${marketBreadthDynamics.bearishDelta.toFixed(2)} pp`}</div></div>
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">BTC 24H change</div><div className={`font-bold ${(marketBreadthDynamics.btcChange ?? 0) > 0 ? 'text-green-400' : (marketBreadthDynamics.btcChange ?? 0) < 0 ? 'text-red-400' : 'text-gray-300'}`}>{marketBreadthDynamics.btcChange === null ? '—' : `${marketBreadthDynamics.btcChange > 0 ? '+' : ''}${marketBreadthDynamics.btcChange.toFixed(2)}%`}</div></div>
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">Altcoin breadth imbalance</div><div className={`font-bold ${(marketBreadthDynamics.altImbalance ?? 0) > 0 ? 'text-green-400' : (marketBreadthDynamics.altImbalance ?? 0) < 0 ? 'text-red-400' : 'text-gray-300'}`}>{marketBreadthDynamics.altImbalance === null ? '—' : `${marketBreadthDynamics.altImbalance > 0 ? '+' : ''}${marketBreadthDynamics.altImbalance.toFixed(2)} pp`}</div></div>
  </div>
  <div className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
    <div className="rounded bg-gray-800 p-2">
      <div className="text-gray-400">Winner pressure</div>
      <div className={`font-bold ${marketBreadthDynamics.bullishDelta === null ? 'text-gray-400' : marketBreadthDynamics.bullishDelta >= 2 ? 'text-green-400' : marketBreadthDynamics.bullishDelta <= -2 ? 'text-red-300' : 'text-gray-200'}`}>
        {marketBreadthDynamics.bullishDelta === null ? 'WAITING FOR BASELINE' : marketBreadthDynamics.bullishDelta >= 2 ? 'BULLISH PRESSURE RISING' : marketBreadthDynamics.bullishDelta <= -2 ? 'BULLISH PRESSURE FALLING' : 'WINNER PRESSURE STABLE'}
      </div>
    </div>
    <div className="rounded bg-gray-800 p-2">
      <div className="text-gray-400">Loser pressure</div>
      <div className={`font-bold ${marketBreadthDynamics.bearishDelta === null ? 'text-gray-400' : marketBreadthDynamics.bearishDelta >= 2 ? 'text-red-400' : marketBreadthDynamics.bearishDelta <= -2 ? 'text-green-300' : 'text-gray-200'}`}>
        {marketBreadthDynamics.bearishDelta === null ? 'WAITING FOR BASELINE' : marketBreadthDynamics.bearishDelta >= 2 ? 'BEARISH PRESSURE RISING' : marketBreadthDynamics.bearishDelta <= -2 ? 'BEARISH PRESSURE FALLING' : 'LOSER PRESSURE STABLE'}
      </div>
    </div>
    <div className="rounded bg-gray-800 p-2">
      <div className="text-gray-400">Combined pressure state</div>
      <div className="font-bold text-amber-300">
        {marketBreadthDynamics.bullishDelta === null || marketBreadthDynamics.bearishDelta === null
          ? 'WAITING FOR BASELINE'
          : marketBreadthDynamics.bullishDelta >= 2 && marketBreadthDynamics.bearishDelta >= 2
            ? 'BOTH SIDES EXPANDING'
            : marketBreadthDynamics.bearishDelta >= 2
              ? 'BEARISH PRESSURE RISING'
              : marketBreadthDynamics.bullishDelta >= 2
                ? 'BULLISH PRESSURE RISING'
                : marketBreadthDynamics.bullishDelta <= -2 && marketBreadthDynamics.bearishDelta <= -2
                  ? 'BOTH SIDES CONTRACTING'
                  : 'NO STRONG PRESSURE CHANGE'}
      </div>
    </div>
  </div>
  <div className="mt-1 text-[10px] text-gray-500">Winner/loser pressure compares each group's percentage of valid symbols against the previous completed full-universe 24H ticker snapshot. A rising loser percentage can coexist with stable relative breadth momentum when winners rise similarly.</div>
  <div className="mt-3 border border-violet-800 rounded-lg bg-gray-950 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
      <div className="text-sm font-semibold text-violet-300">〰️ Market Neutralization Monitor</div>
      <span className="text-[10px] text-gray-500">Compared with previous completed full-universe 24H ticker snapshot</span>
    </div>
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
      <div className="rounded bg-gray-800 p-2">
        <div className="text-gray-400">Neutralization</div>
        <div className="text-lg font-bold text-violet-300 tabular-nums">{marketBreadthDynamics.stablePercent === null ? '—' : `${marketBreadthDynamics.stablePercent.toFixed(2)}%`}</div>
      </div>
      <div className="rounded bg-gray-800 p-2">
        <div className="text-gray-400">Directional participation</div>
        <div className="text-lg font-bold text-cyan-300 tabular-nums">{marketBreadthDynamics.directionalParticipationPercent === null ? '—' : `${marketBreadthDynamics.directionalParticipationPercent.toFixed(2)}%`}</div>
      </div>
      <div className="rounded bg-gray-800 p-2">
        <div className="text-gray-400">Neutralization change</div>
        <div className={`text-lg font-bold tabular-nums ${(marketBreadthDynamics.neutralizationDelta ?? 0) > 0 ? 'text-violet-300' : (marketBreadthDynamics.neutralizationDelta ?? 0) < 0 ? 'text-cyan-300' : 'text-gray-300'}`}>{marketBreadthDynamics.neutralizationDelta === null ? '—' : `${marketBreadthDynamics.neutralizationDelta > 0 ? '+' : ''}${marketBreadthDynamics.neutralizationDelta.toFixed(2)} pp`}</div>
      </div>
      <div className="rounded bg-gray-800 p-2">
        <div className="text-gray-400">Participation change</div>
        <div className={`text-lg font-bold tabular-nums ${(marketBreadthDynamics.directionalParticipationDelta ?? 0) > 0 ? 'text-cyan-300' : (marketBreadthDynamics.directionalParticipationDelta ?? 0) < 0 ? 'text-violet-300' : 'text-gray-300'}`}>{marketBreadthDynamics.directionalParticipationDelta === null ? '—' : `${marketBreadthDynamics.directionalParticipationDelta > 0 ? '+' : ''}${marketBreadthDynamics.directionalParticipationDelta.toFixed(2)} pp`}</div>
      </div>
    </div>
    <div className="mt-2 text-sm font-bold text-violet-200">{marketBreadthDynamics.neutralizationPhase}</div>
    <p className="mt-1 text-[10px] text-gray-500">Rising neutralization with falling directional participation indicates compression, not a confirmed reversal or a prediction of the next direction. Directional expansion is labeled bullish or bearish only when breadth imbalance also moves clearly in that direction.</p>
  </div>
  <div className="mt-2 text-xs text-cyan-300 font-semibold">BTC / Altcoin divergence: {marketBreadthDynamics.divergence}</div>
  <div className="text-[10px] text-gray-500 mt-1">Momentum compares completed full-universe scan cycles, not individual 30-symbol batches. BTC/alt divergence requires reliable altcoin sample coverage.</div>
  <div className="text-[10px] text-gray-500 mt-1">Valid 24H changes: {marketBreadth.valid.toLocaleString()} of {activeFuturesSymbols.length.toLocaleString()} active USDT perpetuals. Strong movement is defined as ≥ +5% or ≤ −5%; the middle band is stable. Breadth imbalance = winners minus losers as a percentage of valid observations.</div>
  <div className="text-[10px] text-gray-500 mt-1">{marketBreadth.isReliable ? 'Reliable breadth sample: eligible for the 20% MSI blend.' : 'Partial sample: breadth is displayed provisionally but excluded from the MSI blend until at least 80% universe coverage is reached.'} Overall MSI uses 80% coin-level MSI + 20% reliable market breadth. Extreme funding-rate positioning remains a separate input.</div>
</div>



{/* 🇵🇭 Today PH Market Breadth — counts existing scanner values only; no extra API calls. */}
<div className="border border-cyan-800 rounded-lg p-3 bg-gray-900 shadow-sm">
  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
    <div className="text-white text-sm font-semibold">🇵🇭 Today PH Market Breadth</div>
    <div className="flex items-center gap-2">
      <span className="text-[10px] text-gray-500">Existing Today PH (%) values · {todayPhBreadth.analyzed.toLocaleString()} analyzed symbols</span>
      <button
        type="button"
        onClick={handleMainScannerRefresh}
        disabled={isRefreshingScanner || scannerStatus === 'starting' || activeFuturesSymbols.length === 0}
        className="px-3 py-1.5 rounded-md border border-cyan-700 bg-cyan-950 text-cyan-200 text-xs font-semibold hover:bg-cyan-900 disabled:opacity-50 disabled:cursor-not-allowed"
        aria-label="Refresh Today PH Market Breadth using main scanner"
        title="Queues a main scanner rescan; no separate market-data request is made."
      >
        {isRefreshingScanner ? 'Scanner refresh queued…' : '↻ Update'}
      </button>
    </div>
  </div>
  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
    <div className="rounded bg-gray-800 p-2">
      <div className="text-gray-400">🟢 Bullish · above 0%</div>
      <div className="text-xl font-bold text-green-400 tabular-nums">{todayPhBreadth.bullish.toLocaleString()}</div>
    </div>
    <div className="rounded bg-gray-800 p-2">
      <div className="text-gray-400">🔴 Bearish · below 0%</div>
      <div className="text-xl font-bold text-red-400 tabular-nums">{todayPhBreadth.bearish.toLocaleString()}</div>
    </div>
    <div className="rounded bg-gray-800 p-2">
      <div className="text-gray-400">Net breadth</div>
      <div className={`text-xl font-bold tabular-nums ${todayPhBreadth.net > 0 ? 'text-green-400' : todayPhBreadth.net < 0 ? 'text-red-400' : 'text-gray-200'}`}>{todayPhBreadth.net > 0 ? '+' : ''}{todayPhBreadth.net.toLocaleString()}</div>
    </div>
    <div className="rounded bg-gray-800 p-2">
      <div className="text-gray-400">Unclassified · 0% / unavailable</div>
      <div className="text-xl font-bold text-gray-300 tabular-nums">{todayPhBreadth.unavailable.toLocaleString()}</div>
    </div>
  </div>
  <div className="mt-3 h-3 rounded-full overflow-hidden bg-gray-700 flex" aria-label="Today PH market breadth distribution">
    {todayPhBreadth.classified > 0 && <>
      <div className="bg-green-500 h-full" style={{ width: `${todayPhBreadth.bullishPercent}%` }} />
      <div className="bg-red-500 h-full" style={{ width: `${todayPhBreadth.bearishPercent}%` }} />
    </>}
  </div>
  <div className="text-[10px] text-gray-500 mt-2">
    Counts are calculated from existing analyzed scanner rows and update as scanner batches complete. No extra Binance requests. The Update button queues the main scanner refresh. This is not a full-universe count until every active symbol has been analyzed.
  </div>
</div>

{/* 📊 Overall Market Sentiment Index — aggregates equal category votes across all analyzed coins. */}
<div className="border border-gray-700 rounded-lg p-3 bg-gray-900 shadow-sm">
  <div className="text-white text-sm mb-2 font-semibold">📊 Overall Market Sentiment Index (MSI)</div>
  <div className={`text-sm font-bold mb-2 ${overallMarketMSI.classification.includes('BULLISH') ? 'text-green-400' : overallMarketMSI.classification.includes('BEARISH') ? 'text-red-400' : 'text-yellow-300'}`}>
    {overallMarketMSI.classification === 'INSUFFICIENT DATA' ? 'INSUFFICIENT SENTIMENT DATA' : `${overallMarketMSI.classification} MARKET SENTIMENT`}
  </div>
  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">Bullish points</div><div className="text-lg font-bold text-green-400 tabular-nums">{overallMarketMSI.bullishVotes.toLocaleString()}</div></div>
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">Bearish points</div><div className="text-lg font-bold text-red-400 tabular-nums">{overallMarketMSI.bearishVotes.toLocaleString()}</div></div>
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">Neutral votes</div><div className="text-lg font-bold text-yellow-300 tabular-nums">{overallMarketMSI.neutralVotes.toLocaleString()}</div></div>
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">Analyzed coins</div><div className="text-lg font-bold text-white tabular-nums">{signals.length.toLocaleString()}</div></div>
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">Eligible coins</div><div className="text-lg font-bold text-white tabular-nums">{overallMarketMSI.eligibleCoins.toLocaleString()}</div></div>
  </div>
  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
    <span className="text-green-400 font-semibold">{overallMarketMSI.bullishPercent === null ? '—' : `${overallMarketMSI.bullishPercent.toFixed(1)}%`} Bullish</span>
    <span className="text-red-400 font-semibold">{overallMarketMSI.bearishPercent === null ? '—' : `${overallMarketMSI.bearishPercent.toFixed(1)}%`} Bearish</span>
    <span className="text-gray-500">{overallMarketMSI.availableCategories.toLocaleString()} available category votes</span>
  </div>
  <div className="mt-2 h-2 rounded-full overflow-hidden bg-gray-700 flex" aria-label="Overall bullish and bearish sentiment ratio">
    {overallMarketMSI.bullishPercent !== null && <div className="bg-green-500 h-full" style={{ width: `${overallMarketMSI.bullishPercent}%` }} />}
    {overallMarketMSI.bearishPercent !== null && <div className="bg-red-500 h-full" style={{ width: `${overallMarketMSI.bearishPercent}%` }} />}
  </div>
  <div className="text-[10px] text-gray-500 mt-2">11 existing-data technical categories; rolling 24H price direction is excluded here and handled separately by market breadth. Neutral votes remain in the percentage denominator. Coins need at least 6 available categories and 3 directional votes to receive a directional classification. Overall sentiment gives each eligible coin equal influence.</div>
  <div className="text-[10px] text-gray-400 mt-1">Strong labels require ≥8 available categories, ≥60% of all available categories in one direction, and ≥75% directional agreement. Regular labels require ≥45% of all available categories and ≥60% directional agreement.</div>
</div>


{/* 🧭 Overall Market Bias Transition — uses successive existing MSI snapshots only. */}
<div className={`border rounded-lg p-3 shadow-sm ${marketTransition.isWarning ? 'border-amber-600 bg-gray-900' : marketTransition.label.includes('BEARISH CONFIRMED') ? 'border-red-700 bg-gray-900' : marketTransition.label.includes('BULLISH CONFIRMED') ? 'border-green-700 bg-gray-900' : 'border-gray-700 bg-gray-900'}`}>
  <div className="flex items-center justify-between gap-2 mb-2">
    <div className="text-white text-sm font-semibold">🧭 MARKET BIAS TRANSITION</div>
    <span className={`text-[10px] font-bold px-2 py-1 rounded ${marketTransition.isWarning ? 'bg-amber-900 text-amber-200' : marketTransition.label.includes('BEARISH CONFIRMED') ? 'bg-red-900 text-red-200' : marketTransition.label.includes('BULLISH CONFIRMED') ? 'bg-green-900 text-green-200' : 'bg-gray-800 text-gray-300'}`}>
      {marketTransition.consecutiveUpdates > 0 ? `${marketTransition.consecutiveUpdates} UPDATE${marketTransition.consecutiveUpdates === 1 ? '' : 'S'}` : 'MONITORING'}
    </span>
  </div>
  <div className={`text-sm font-bold mb-1 ${marketTransition.label.includes('BEARISH') ? 'text-red-400' : marketTransition.label.includes('BULLISH') ? 'text-green-400' : 'text-yellow-300'}`}>
    {marketTransition.label}
  </div>
  <div className="text-xs text-gray-300">{marketTransition.detail}</div>
  <div className="text-xs text-cyan-300 mt-1">
    Transition duration: <span className="font-semibold tabular-nums">{marketTransition.elapsedMs > 0 ? formatTransitionElapsed(marketTransition.elapsedMs) : '—'}</span>
    <span className="text-gray-500"> · measured from the first consecutive matching transition snapshot</span>
  </div>
  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3 text-xs">
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">Previous bias</div><div className="text-white font-semibold">{marketTransition.previousClassification}</div></div>
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">Current bias</div><div className="text-white font-semibold">{marketTransition.currentClassification}</div></div>
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">Bullish change</div><div className={`font-semibold ${marketTransition.bullishDelta === null ? 'text-gray-400' : marketTransition.bullishDelta >= 0 ? 'text-green-400' : 'text-red-400'}`}>{marketTransition.bullishDelta === null ? '—' : `${marketTransition.bullishDelta > 0 ? '+' : ''}${marketTransition.bullishDelta.toFixed(1)} pp`}</div></div>
    <div className="rounded bg-gray-800 p-2"><div className="text-gray-400">Bearish change</div><div className={`font-semibold ${marketTransition.bearishDelta === null ? 'text-gray-400' : marketTransition.bearishDelta >= 0 ? 'text-red-400' : 'text-green-400'}`}>{marketTransition.bearishDelta === null ? '—' : `${marketTransition.bearishDelta > 0 ? '+' : ''}${marketTransition.bearishDelta.toFixed(1)} pp`}</div></div>
  </div>
  <div className="text-[10px] text-gray-500 mt-2">Transition warning uses a ≥3 percentage-point change between scanner snapshots. One update = early warning; two = developing; three or more = persisting. Official Bullish/Bearish confirmation still comes from MSI classification. This panel never overrides individual coin bias.</div>
</div>

    {/* Multi-timeframe market transition view — reuses existing 15M, 2H, 4H and 1D signal fields. */}
<div className="border border-indigo-700 rounded-lg p-3 bg-gray-900 shadow-sm mt-3">
  <div className="flex items-center justify-between gap-2 mb-2">
    <div className="text-white text-sm font-semibold">🧭 MULTI-TIMEFRAME MARKET TRANSITION</div>
    <span className="text-[10px] text-indigo-200 bg-indigo-950 px-2 py-1 rounded">15M / 2H / 4H / 1D · {timeframeTransitions.length ? 'CYCLE COMPARISON' : 'LIVE BASELINE'}</span>
  </div>
  <div className="text-[10px] text-gray-400 mb-3">Shows which existing timeframe is shifting first. 15M is the early-warning layer; 2H tests whether the move is spreading; 4H provides structural context; 1D shows the broader regime. Breadth uses analyzed coins with a valid trend on each timeframe.</div>
  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2">
    {timeframeTransitionDisplayRows.map((item) => (
      <div key={item.timeframe} className="rounded-lg border border-gray-700 bg-gray-800 p-3">
        <div className="flex justify-between items-center mb-2">
          <span className="text-white font-bold text-sm">{item.timeframe.toUpperCase()}</span>
          <span className={`text-[10px] font-semibold ${item.classification === 'BULLISH' ? 'text-green-400' : item.classification === 'BEARISH' ? 'text-red-400' : 'text-yellow-300'}`}>{item.classification}</span>
        </div>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div><div className="text-gray-400">Bullish breadth</div><div className="text-green-400 font-semibold">{item.bullishPercent === null ? '—' : `${item.bullishPercent.toFixed(1)}%`}</div></div>
          <div><div className="text-gray-400">Bearish breadth</div><div className="text-red-400 font-semibold">{item.bearishPercent === null ? '—' : `${item.bearishPercent.toFixed(1)}%`}</div></div>
          <div><div className="text-gray-400">Coins counted</div><div className="text-white">{item.availableCoins}</div></div>
          <div><div className="text-gray-400">RSI momentum</div><div className="text-white">{item.rsiStrength}</div></div>
        </div>
        <div className={`text-[11px] font-semibold mt-3 ${item.change.includes('BEARISH') ? 'text-red-300' : item.change.includes('BULLISH') ? 'text-green-300' : 'text-gray-300'}`}>{item.change}</div>
        <div className="text-[10px] text-gray-500 mt-1">Previous: {item.previousClassification}</div>
      </div>
    ))}
  </div>
  <div className="text-[10px] text-gray-500 mt-3">Interpretation: 15M is the earliest warning and can reflect a temporary pullback; 2H shows whether participation is spreading; 4H provides stronger structural context; 1D indicates broader regime alignment. A 15M shift alone is not a confirmed 4H or daily reversal. These are timeframe-based breadth readings, not predictions of an exact reversal time or probability. The scanner uses 1H candles for accumulation analysis, not as a market-transition breadth timeframe.</div>
</div>





  </div>
</div>
</div>

<div className="flex flex-wrap gap-4 mb-4 items-center">
  {/* 🔸 Favorites Views — additive replacement for the old single toggle */}
  <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Coin favorites views">
    <button
      type="button"
      onClick={() => setCoinListView('not-favorites')}
      aria-pressed={coinListView === 'not-favorites'}
      className={`px-3 py-2 rounded-lg border text-sm font-medium transition-colors ${
        coinListView === 'not-favorites'
          ? 'bg-yellow-500 text-gray-950 border-yellow-400'
          : 'bg-gray-800 text-gray-200 border-gray-600 hover:bg-gray-700'
      }`}
    >
      ☆ Not Favorite ({favoriteCounts.notFavorites})
    </button>
    <button
      type="button"
      onClick={() => setCoinListView('favorites')}
      aria-pressed={coinListView === 'favorites'}
      className={`px-3 py-2 rounded-lg border text-sm font-medium transition-colors ${
        coinListView === 'favorites'
          ? 'bg-yellow-500 text-gray-950 border-yellow-400'
          : 'bg-gray-800 text-gray-200 border-gray-600 hover:bg-gray-700'
      }`}
    >
      ⭐ Favorites ({favoriteCounts.favorites})
    </button>
    <button
      type="button"
      onClick={() => setCoinListView('all')}
      aria-pressed={coinListView === 'all'}
      className={`px-3 py-2 rounded-lg border text-sm font-medium transition-colors ${
        coinListView === 'all'
          ? 'bg-yellow-500 text-gray-950 border-yellow-400'
          : 'bg-gray-800 text-gray-200 border-gray-600 hover:bg-gray-700'
      }`}
    >
      All Coins ({signals.length})
    </button>
  </div>

  {/* 🔸 Search Input */}
  <div className="relative">
    <input
      type="text"
      placeholder="Search symbols across all tables..."
      aria-label="Global symbol search for all tables"
      value={search}
      onChange={(e) => setSearch(e.target.value)}
      className="p-2 pr-20 rounded bg-gray-800 text-white border border-gray-600 focus:outline-none focus:ring-2 focus:ring-yellow-400"
    />
    
    {/* 🔸 Clear Button (only shows if there's input) */}
    {search && (
      <button
        onClick={() => setSearch('')}
        className="absolute right-1 top-1/2 -translate-y-1/2 text-xs px-2 py-1 bg-red-500 hover:bg-red-600 rounded text-white"
      >
        Clear
      </button>
    )}
  </div>
</div>

{searchTerm && (
  <div className="mb-3 rounded-lg border border-cyan-800 bg-gray-900 p-3" role="status" aria-live="polite">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <div className="text-sm font-semibold text-cyan-300">
        Global Binance Futures Search
      </div>
      <div className="text-xs text-gray-400">
        {globalSymbolSearchResults.length} matching active contract{globalSymbolSearchResults.length === 1 ? '' : 's'}
        {globalSymbolSearchResults.length === 40 ? ' (first 40 shown)' : ''}
      </div>
    </div>
    {globalSymbolSearchResults.length > 0 ? (
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {globalSymbolSearchResults.map((result) => (
          <div key={result.symbol} className="flex min-w-0 flex-col gap-2 rounded border border-gray-700 bg-gray-800 px-3 py-2">
            <div className="flex min-w-0 items-center justify-between gap-2">
              <span className="truncate text-sm font-semibold text-white">{result.symbol}</span>
              <span className={`shrink-0 rounded px-2 py-1 text-[10px] font-semibold ${
                result.status === 'ANALYZED'
                  ? 'bg-green-900/60 text-green-300'
                  : result.status === 'WAITING FOR ANALYSIS'
                    ? 'bg-yellow-900/60 text-yellow-300'
                    : 'bg-orange-900/60 text-orange-300'
              }`}>{result.status}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" disabled={!result.analyzed}
                onClick={() => {
                  setSimilarityReferenceSymbol(result.symbol);
                  setSimilarityPanelExpanded(true);
                }}
                className="rounded border border-cyan-700 bg-cyan-950/60 px-2 py-1 text-[10px] text-cyan-200 disabled:cursor-not-allowed disabled:opacity-40"
                title={result.analyzed ? `Compare ${result.symbol} with other analyzed coins` : 'Wait until this symbol has completed scanner analysis'}>
                Compare similar coins
              </button>
              <button type="button" disabled={!result.analyzed}
                onClick={() => downloadScannerData('csv', result.symbol)}
                className="rounded border border-emerald-700 bg-emerald-950/60 px-2 py-1 text-[10px] text-emerald-200 disabled:cursor-not-allowed disabled:opacity-40"
                title="Export this symbol's analyzed snapshot as CSV">
                Export CSV
              </button>
              <button type="button" disabled={!result.analyzed}
                onClick={() => downloadScannerData('json', result.symbol)}
                className="rounded border border-sky-700 bg-sky-950/60 px-2 py-1 text-[10px] text-sky-200 disabled:cursor-not-allowed disabled:opacity-40"
                title="Export this symbol's analyzed snapshot as JSON">
                Export JSON
              </button>
            </div>
          </div>
        ))}
      </div>
    ) : (
      <p className="text-sm text-gray-300">
        {activeFuturesSymbols.length === 0
          ? 'The active Binance Futures contract list has not loaded yet.'
          : `No active eligible Binance USDT-M Futures contract matches “${search.trim()}”. It may be a spot-only, delisted, or otherwise ineligible symbol.`}
      </p>
    )}
    <p className="mt-2 text-[11px] text-gray-500">
      Search results now connect directly to Coin Similarity and single-symbol CSV/JSON export. These actions are enabled only after the symbol has completed its normal scanner analysis. Search and comparison reuse existing data and add no Binance requests.
    </p>
  </div>
)}

<div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs">
  <span className="text-gray-300">
    Showing {filteredAndSortedSignals.length === 0 ? 0 : tablePage * TABLE_PAGE_SIZE + 1}–{Math.min((tablePage + 1) * TABLE_PAGE_SIZE, filteredAndSortedSignals.length)} of {filteredAndSortedSignals.length} analyzed symbols
  </span>
  <div className="flex items-center gap-2">
    <button type="button" onClick={() => setTablePage(0)} disabled={tablePage === 0}
      className="px-2 py-1 rounded border border-gray-600 disabled:opacity-30 hover:bg-gray-700">First</button>
    <button type="button" onClick={() => setTablePage(page => Math.max(0, page - 1))} disabled={tablePage === 0}
      className="px-2 py-1 rounded border border-gray-600 disabled:opacity-30 hover:bg-gray-700">Previous</button>
    <span className="text-yellow-300 tabular-nums">Page {Math.min(tablePage + 1, totalTablePages)} / {totalTablePages}</span>
    <button type="button" onClick={() => setTablePage(page => Math.min(totalTablePages - 1, page + 1))} disabled={tablePage >= totalTablePages - 1}
      className="px-2 py-1 rounded border border-gray-600 disabled:opacity-30 hover:bg-gray-700">Next</button>
    <button type="button" onClick={() => setTablePage(totalTablePages - 1)} disabled={tablePage >= totalTablePages - 1}
      className="px-2 py-1 rounded border border-gray-600 disabled:opacity-30 hover:bg-gray-700">Last</button>
  </div>
</div>

<div className="overflow-auto max-h-[80vh] border border-gray-700 rounded">
  <table className="w-full text-[11px] border-collapse min-w-[1900px]">
    <thead className="bg-gray-800 text-yellow-300 sticky top-0 z-20">
      <tr>
        <SortableTh field="symbol" className="sticky left-0 z-30 text-left">Symbol</SortableTh>
        <th className="px-3 py-2 text-center whitespace-nowrap">Market Category</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">1D Box Base</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">1D RSI14 + Structure</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">15M RSI14 Session Extremes</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">MSI</th>
        <SortableTh field="currentPrice">Current Price</SortableTh>
        <SortableTh field="priceChangePercent">24h Change (%)</SortableTh>
        <th className="px-3 py-2 text-center whitespace-nowrap">Previous 8AM PH Close</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">07:45–08:00 PH Candle Pattern</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">Lagged 8AM PH Close</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">4H Major Support</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">4H Major Resistance</th>
        <SortableTh field="fundingRate">Funding Fee (%)</SortableTh>
        <th className="px-3 py-2 text-center whitespace-nowrap">Today PH (%)</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">Market Condition</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">Breakout Status</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">Previous Session Extreme Breakout ({timeframe.toUpperCase()})</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">1M Current Monthly Extreme Breakout</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">Accumulation (15m / 1h / 4h)</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">15m — PH Session</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">15m Possible Pullback</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">15m Possible Reversal</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">15m Confirmed Continuation</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">Signal ({timeframe.toUpperCase()})</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">2H — PH Session</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">4H — PH Session</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">1D — PH Session</th>
        <th className="px-3 py-2 text-center whitespace-nowrap">1M — Monthly</th>
        <th className="px-2 py-2 text-center whitespace-nowrap">MTF Alignment</th>
      </tr>
    </thead>
    <tbody>
      {visibleTableSignals.map((s) => {
        const renderTimeframe = (tf: '15m' | '2h' | '4h' | '1d' | '1M') => {
          const item = s.multiTimeframeAlignment?.[tf];
          if (!item) {
            return <td key={tf} className="px-3 py-2 text-center text-gray-500">N/A — timeframe data unavailable</td>;
          }

          const touchLabel = (value: boolean | null | undefined) =>
            value === true ? 'YES' : value === false ? 'NO' : 'N/A';
          const alignmentClass = item.aligned === true ? 'text-green-400'
            : item.aligned === false ? 'text-yellow-300' : 'text-gray-500';
          const breakoutClass = (value: boolean | null) =>
            value === true ? 'text-green-400' : value === false ? 'text-gray-500' : 'text-gray-500';
          const crossover = item.latestCrossover;
          const crossoverTime = crossover?.timestamp
            ? new Date(crossover.timestamp).toLocaleString('en-PH', {
                timeZone: 'Asia/Manila', month: '2-digit', day: '2-digit',
                hour: '2-digit', minute: '2-digit', hour12: false
              })
            : 'N/A';

          return (
            <td key={tf} className="px-3 py-2 border-b border-gray-700 align-top min-w-[250px]">
              <div className="flex flex-col gap-1.5 leading-tight">
                <div className="flex justify-between gap-2">
                  <span className="text-gray-400">{tf === '1M' ? 'Previous month close' : 'Previous PH close'}</span>
                  <strong className={
                    item.previousClose === 'green' ? 'text-green-400' :
                    item.previousClose === 'red' ? 'text-red-400' : 'text-gray-500'
                  }>
                    {item.previousClose ? item.previousClose.toUpperCase() : 'N/A'}
                  </strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-400">Main Trend</span>
                  <strong className={
                    item.mainTrend === 'bullish' ? 'text-green-400' :
                    item.mainTrend === 'bearish' ? 'text-red-400' : 'text-gray-500'
                  }>
                    {item.mainTrend?.toUpperCase() ?? 'N/A'}
                  </strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-400">Position Signal</span>
                  <strong className="text-white text-right">{item.positionSignal ?? 'N/A'}</strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-400">Countertrend Type</span>
                  <strong className={
                    item.countertrendType === 'COUNTERTREND — RESISTANCE' ? 'text-red-400 text-right' :
                    item.countertrendType === 'COUNTERTREND — SUPPORT' ? 'text-green-400 text-right' :
                    item.countertrendType === 'WITH MAIN TREND' ? 'text-blue-300 text-right' : 'text-gray-500 text-right'
                  }>{item.countertrendType ?? 'N/A'}</strong>
                </div>
                <div className="border-t border-gray-700 pt-1 mt-0.5">
                  <div className="flex justify-between gap-2">
                    <span className="text-gray-400">RSI14 Weakening / Strengthening</span>
                    <strong className={
                      item.rsi14Change?.status === 'WEAKENING' ? 'text-red-400' :
                      item.rsi14Change?.status === 'STRENGTHENING' ? 'text-green-400' : 'text-gray-500'
                    }>{item.rsi14Change?.status ?? 'N/A'}</strong>
                  </div>
                  <div className="text-[10px] text-gray-400">
                    {item.rsi14Change?.referenceType === 'FIRST DAILY CANDLE OF PREVIOUS UTC MONTH' ? 'Previous-month day-1 reference: ' : 'Session reference: '}{Number.isFinite(item.rsi14Change?.referenceRSI14 ?? item.rsi14Change?.previousClosedRSI14)
                      ? Number(item.rsi14Change.referenceRSI14 ?? item.rsi14Change.previousClosedRSI14).toFixed(2) : 'N/A'}
                    {' → '}Current running: {Number.isFinite(item.rsi14Change?.currentRunningRSI14)
                      ? Number(item.rsi14Change.currentRunningRSI14).toFixed(2) : 'N/A'}
                  </div>
                  <div className={`text-[10px] font-semibold ${
                    Number(item.rsi14Change?.difference) > 0 ? 'text-green-400' :
                    Number(item.rsi14Change?.difference) < 0 ? 'text-red-400' : 'text-gray-400'
                  }`}>
                    RSI14 change: {Number.isFinite(item.rsi14Change?.difference)
                      ? `${Number(item.rsi14Change.difference) > 0 ? '+' : ''}${Number(item.rsi14Change.difference).toFixed(2)}`
                      : 'N/A'}
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-gray-400">Bearish Divergence</span>
                    <strong className={item.bearishDivergence?.divergence ? 'text-red-400' : 'text-gray-500'}>
                      {item.bearishDivergence?.available === false ? 'N/A' : item.bearishDivergence?.divergence ? 'YES' : 'NO'}
                    </strong>
                  </div>
                  {item.bearishDivergence?.divergence && (
                    <div className="text-[10px] text-gray-400">
                      High: {Number(item.bearishDivergence.previousPrice).toFixed(7)} → {Number(item.bearishDivergence.currentPrice).toFixed(7)}
                      {' | '}RSI: {Number(item.bearishDivergence.previousRSI).toFixed(2)} → {Number(item.bearishDivergence.currentRSI).toFixed(2)}
                      <div>{tf === '1M' ? 'Candle times' : 'PH candle times'}: {formatSignalExtremeTime(item.bearishDivergence.previousTimestamp)} → {formatSignalExtremeTime(item.bearishDivergence.currentTimestamp)}</div>
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <span className="text-gray-400">Bullish Divergence</span>
                    <strong className={item.bullishDivergence?.divergence ? 'text-green-400' : 'text-gray-500'}>
                      {item.bullishDivergence?.available === false ? 'N/A' : item.bullishDivergence?.divergence ? 'YES' : 'NO'}
                    </strong>
                  </div>
                  {item.bullishDivergence?.divergence && (
                    <div className="text-[10px] text-gray-400">
                      Low: {Number(item.bullishDivergence.previousPrice).toFixed(7)} → {Number(item.bullishDivergence.currentPrice).toFixed(7)}
                      {' | '}RSI: {Number(item.bullishDivergence.previousRSI).toFixed(2)} → {Number(item.bullishDivergence.currentRSI).toFixed(2)}
                      <div>{tf === '1M' ? 'Candle times' : 'PH candle times'}: {formatSignalExtremeTime(item.bullishDivergence.previousTimestamp)} → {formatSignalExtremeTime(item.bullishDivergence.currentTimestamp)}</div>
                    </div>
                  )}
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-400">Previous Closed Session Divergence</span>
                  <strong className={
                    item.previousSessionDivergence?.signal === 'BEARISH' ? 'text-red-400' :
                    item.previousSessionDivergence?.signal === 'BULLISH' ? 'text-green-400' :
                    item.previousSessionDivergence?.signal === 'BOTH' ? 'text-yellow-300' : 'text-gray-500'
                  }>
                    {item.previousSessionDivergence?.available === false
                      ? 'N/A'
                      : item.previousSessionDivergence?.signal ?? 'N/A'}
                  </strong>
                </div>
                {item.previousSessionDivergence?.available && item.previousSessionDivergence.signal !== 'NONE' && (
                  <div className="text-[10px] text-gray-400">
                    High: {Number(item.previousSessionDivergence.priorSessionHigh).toPrecision(7)} → {Number(item.previousSessionDivergence.previousSessionHigh).toPrecision(7)}
                    {' | '}Low: {Number(item.previousSessionDivergence.priorSessionLow).toPrecision(7)} → {Number(item.previousSessionDivergence.previousSessionLow).toPrecision(7)}
                    {' | '}RSI: {Number(item.previousSessionDivergence.priorSessionRSI).toFixed(2)} → {Number(item.previousSessionDivergence.previousSessionRSI).toFixed(2)}
                  </div>
                )}

                <div className="flex justify-between gap-2">
                  <span className="text-gray-400">Previous Closed Session Breakout</span>
                  <strong className={
                    item.previousSessionBreakout?.signal === 'BULLISH' ? 'text-green-400' :
                    item.previousSessionBreakout?.signal === 'BEARISH' ? 'text-red-400' :
                    item.previousSessionBreakout?.signal === 'BOTH' ? 'text-yellow-300' : 'text-gray-500'
                  }>
                    {item.previousSessionBreakout?.available === false
                      ? 'N/A'
                      : item.previousSessionBreakout?.signal ?? 'N/A'}
                  </strong>
                </div>
                {item.previousSessionBreakout?.available && (
                  <div className="space-y-1 text-[10px] text-gray-400">
                    <div className="flex flex-wrap gap-x-3 gap-y-1">
                      <span>
                        High extreme: <strong className={item.previousSessionBreakout.highBreakout ? 'text-green-400' : 'text-gray-300'}>
                          {item.previousSessionBreakout.highBreakout ? 'BROKEN' : 'NOT BROKEN'}
                        </strong>
                        {' '}({Number(item.previousSessionBreakout.previousSessionHigh).toPrecision(7)} vs {Number(item.previousSessionBreakout.priorSessionHigh).toPrecision(7)})
                      </span>
                      <span>
                        Low extreme: <strong className={item.previousSessionBreakout.lowBreakout ? 'text-red-400' : 'text-gray-300'}>
                          {item.previousSessionBreakout.lowBreakout ? 'BROKEN' : 'NOT BROKEN'}
                        </strong>
                        {' '}({Number(item.previousSessionBreakout.previousSessionLow).toPrecision(7)} vs {Number(item.previousSessionBreakout.priorSessionLow).toPrecision(7)})
                      </span>
                    </div>
                  </div>
                )}
                {tf === '1M' && (
                  <div className="mt-2 rounded border border-indigo-700/60 bg-indigo-950/20 p-2">
                    <div className="flex justify-between gap-2">
                      <span className="text-indigo-200">Current Monthly Extreme Breakout</span>
                      <strong className={
                        item.currentMonthlyExtremeBreakout?.signal === 'BULLISH' ? 'text-green-400' :
                        item.currentMonthlyExtremeBreakout?.signal === 'BEARISH' ? 'text-red-400' :
                        item.currentMonthlyExtremeBreakout?.signal === 'BOTH' ? 'text-yellow-300' : 'text-gray-500'
                      }>
                        {item.currentMonthlyExtremeBreakout?.available === true
                          ? item.currentMonthlyExtremeBreakout.signal === 'NONE' ? 'NO BREAKOUT' : `${item.currentMonthlyExtremeBreakout.signal} BREAKOUT`
                          : 'N/A — current monthly candle unavailable'}
                      </strong>
                    </div>
                    {item.currentMonthlyExtremeBreakout?.available === true && (
                      <div className="mt-1 space-y-1 text-[10px] text-gray-300">
                        <div>High: {Number(item.currentMonthlyExtremeBreakout.currentMonthHigh).toPrecision(7)} vs previous month {Number(item.currentMonthlyExtremeBreakout.previousMonthHigh).toPrecision(7)} — {item.currentMonthlyExtremeBreakout.highBreakout ? 'BROKEN' : 'NOT BROKEN'}</div>
                        <div>Low: {Number(item.currentMonthlyExtremeBreakout.currentMonthLow).toPrecision(7)} vs previous month {Number(item.currentMonthlyExtremeBreakout.previousMonthLow).toPrecision(7)} — {item.currentMonthlyExtremeBreakout.lowBreakout ? 'BROKEN' : 'NOT BROKEN'}</div>
                        <div className="text-gray-500">Live forming monthly candle · wick-based</div>
                      </div>
                    )}
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <span className="text-gray-400">Trend Alignment</span>
                  <strong className={alignmentClass}>{item.alignment}</strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-400">Bullish / Bearish Breakout</span>
                  <span>
                    <strong className={breakoutClass(item.bullishBreakout)}>
                      {item.bullishBreakout === null ? 'N/A' : item.bullishBreakout ? 'YES' : 'NO'}
                    </strong>
                    <span className="text-gray-500"> / </span>
                    <strong className={item.bearishBreakout === true ? 'text-red-400' : 'text-gray-500'}>
                      {item.bearishBreakout === null ? 'N/A' : item.bearishBreakout ? 'YES' : 'NO'}
                    </strong>
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-400">RSI14</span>
                  <strong className={
                    item.rsi14Zone === 'ABOVE 50' ? 'text-green-400' :
                    item.rsi14Zone === 'BELOW 50' ? 'text-red-400' : 'text-gray-500'
                  }>
                    {item.latestRSI14 === null ? 'N/A' : `${item.latestRSI14.toFixed(2)} — ${item.rsi14Zone}`}
                  </strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-400">EMA100 Touch (Current / Previous)</span>
                  <strong className="text-yellow-300">
                    {touchLabel(item.ema100CurrentTouch)} / {touchLabel(item.ema100PreviousTouch)}
                  </strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-400">EMA200 Touch (Current / Previous)</span>
                  <strong className="text-yellow-300">
                    {touchLabel(item.ema200CurrentTouch)} / {touchLabel(item.ema200PreviousTouch)}
                  </strong>
                </div>
                <div className="border-t border-gray-700 pt-1 mt-0.5">
                  <div className="text-gray-400">Latest EMA70/200 Crossover</div>
                  <strong className={
                    crossover?.direction === 'BULLISH' ? 'text-green-400' :
                    crossover?.direction === 'BEARISH' ? 'text-red-400' : 'text-gray-500'
                  }>
                    {crossover
                      ? `${crossover.direction} @ ${Number(crossover.price).toFixed(7)}`
                      : 'N/A — no historical crossover'}
                  </strong>
                  <div className="text-[10px] text-gray-500">{crossoverTime}</div>
                </div>
              </div>
            </td>
          );
        };

        return (
          <tr key={s.symbol} className="border-b border-gray-700 hover:bg-blue-800/20">
            <td className="px-1 py-2 bg-gray-900 sticky left-0 z-10 text-left truncate max-w-[100px]">
              <div className="flex items-center justify-between gap-1">
                <button type="button" onClick={() => openBinanceChart(s.symbol)} className="truncate text-cyan-300 hover:text-cyan-200 hover:underline font-semibold" title={`Open ${s.symbol} on Binance Futures`}>{s.symbol}</button>
                <button
                  className="ml-1 text-yellow-400 hover:text-yellow-300"
                  onClick={() => {
                    setFavorites((prev: Set<string>) => {
                      const next = new Set(prev);
                      next.has(s.symbol) ? next.delete(s.symbol) : next.add(s.symbol);
                      return next;
                    });
                  }}
                >
                  {favorites.has(s.symbol) ? '★' : '☆'}
                </button>
              </div>
            </td>
            <td className="px-3 py-2 text-center align-middle whitespace-nowrap">
              <span className={`inline-block rounded px-2 py-1 text-[10px] ${
                getMarketCategory(s.symbol) === 'Other / Unclassified' ? 'bg-gray-800 text-gray-400'
                : getMarketCategory(s.symbol) === 'Bitcoin' ? 'bg-amber-900/50 text-amber-300'
                : getMarketCategory(s.symbol) === 'Meme' ? 'bg-pink-900/50 text-pink-300'
                : getMarketCategory(s.symbol) === 'DeFi' ? 'bg-cyan-900/50 text-cyan-300'
                : 'bg-violet-900/50 text-violet-300'
              }`}>{getMarketCategory(s.symbol)}</span>
            </td>
            <td className="px-2 py-2 text-center align-top min-w-[230px] border-b border-gray-700">
              {(() => {
                const b = s.dailyBoxBase;
                if (!b?.available) return <div className="text-gray-500">1D DATA UNAVAILABLE</div>;
                if (b.boxHigh === null || b.boxLow === null) {
                  return <div className="flex flex-col gap-1 leading-tight">
                    <strong className="text-gray-400">{b.status}</strong>
                    <span className="text-[9px] text-gray-500">No qualifying daily consolidation range</span>
                  </div>;
                }
                const color = b.direction === 'BULLISH' ? 'text-green-400'
                  : b.direction === 'BEARISH' ? 'text-red-400' : 'text-yellow-300';
                const fmtTime = (value: number | null) => value
                  ? PHILIPPINE_DATE_TIME_FORMATTER.format(new Date(value)) + ' PH'
                  : 'N/A';
                const sameExtremeCandle = Number.isFinite(b.highCandleTime) &&
                  Number.isFinite(b.lowCandleTime) &&
                  Number.isFinite(b.highCandleCloseTime) &&
                  Number.isFinite(b.lowCandleCloseTime) &&
                  b.highCandleTime === b.lowCandleTime &&
                  b.highCandleCloseTime === b.lowCandleCloseTime;
                return <div className="flex flex-col gap-1 leading-tight">
                  <strong className={color}>{b.status}</strong>
                  <span className="text-white tabular-nums">High: {Number(b.boxHigh).toPrecision(8)}</span>
                  <span className="text-white tabular-nums">Low: {Number(b.boxLow).toPrecision(8)}</span>
                  {sameExtremeCandle ? (
                    <span className="text-[9px] text-gray-400">High &amp; Low candle: {fmtTime(b.highCandleTime)} – {fmtTime(b.highCandleCloseTime)}</span>
                  ) : (
                    <>
                      <span className="text-[9px] text-gray-400">High candle: {fmtTime(b.highCandleTime)} – {fmtTime(b.highCandleCloseTime)}</span>
                      <span className="text-[9px] text-gray-400">Low candle: {fmtTime(b.lowCandleTime)} – {fmtTime(b.lowCandleCloseTime)}</span>
                    </>
                  )}
                  <span className="text-[9px] text-gray-400">Range: {Number(b.rangePercent).toFixed(2)}% · {b.candleCount} candles</span>
                  <span className="text-[9px] text-gray-300">Live: {b.recentPrice !== null ? Number(b.recentPrice).toPrecision(8) : 'N/A'} · {b.priceLocation}</span>
                  <span className="text-[9px] text-gray-400">Closes beyond box: {b.breakoutCloseCount} · Confirmed: {b.confirmed ? 'YES' : 'NO'} · Expansion: {b.expansion ? 'YES' : 'NO'} · Retest: {b.retest ? 'YES' : 'NO'}</span>
                </div>;
              })()}
            </td>
            <td className="px-2 py-2 text-center align-top min-w-[220px] border-b border-gray-700">
              {(() => {
                const d = s.dailyRsiStructure;
                if (!d?.available) return <span className="text-gray-500">1D DATA UNAVAILABLE</span>;
                const color = d.bullishAligned ? 'text-green-400'
                  : d.bearishAligned ? 'text-red-400'
                  : d.structureBroken ? 'text-yellow-300' : 'text-gray-300';
                const fmtStructureTime = (value: number | null) => value !== null && Number.isFinite(value)
                  ? PHILIPPINE_DATE_TIME_FORMATTER.format(new Date(value)) + ' PH'
                  : 'N/A';
                return <div className="flex flex-col gap-1 leading-tight">
                  <strong className={color}>{d.status}</strong>
                  <span className="text-white tabular-nums">RSI14: {d.rsi !== null ? d.rsi.toFixed(2) : 'N/A'} · {d.zone.replace('_', ' ')}</span>
                  <span className="text-[10px] text-gray-400">RSI consolidation: {d.rsiConsolidating ? 'YES' : 'NO'} · holding candles: {d.candlesAboveOrBelowCount}/10</span>
                  <span className="text-[10px] text-gray-400">Support: {d.support !== null ? d.support.toPrecision(8) : 'N/A'}</span>
                  <span className="text-[9px] text-gray-500">Support swing candle: {fmtStructureTime(d.supportCandleTime)} – {fmtStructureTime(d.supportCandleCloseTime)}</span>
                  <span className="text-[10px] text-gray-400">Resistance: {d.resistance !== null ? d.resistance.toPrecision(8) : 'N/A'}</span>
                  <span className="text-[9px] text-gray-500">Resistance swing candle: {fmtStructureTime(d.resistanceCandleTime)} – {fmtStructureTime(d.resistanceCandleCloseTime)}</span>
                  <span className="text-[10px] text-gray-400">Support holding: {d.bullishSupportHolding ? 'YES' : 'NO'} · Resistance holding: {d.bearishResistanceHolding ? 'YES' : 'NO'}</span>
                </div>;
              })()}
            </td>
            <td className="px-2 py-2 text-center align-top min-w-[230px] border-b border-gray-700">
              {(() => {
                const current = s.currentSessionRsi14Extremes;
                const previous = s.previousSessionRsi14Extremes;
                const fmtRsiTime = (value: number | null) => value !== null && Number.isFinite(value)
                  ? PHILIPPINE_DATE_TIME_FORMATTER.format(new Date(value)) + ' PH' : 'N/A';
                const renderExtreme = (label: string, data: any) => (
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[9px] text-gray-500">{label} · {data?.sampleCount ?? 0} completed candles</span>
                    <span className="text-green-300 tabular-nums">Highest: {data?.max !== null && data?.max !== undefined ? Number(data.max).toFixed(2) : 'N/A'}</span>
                    <span className="text-[9px] text-gray-500">Time: {fmtRsiTime(data?.maxTime ?? null)}</span>
                    <span className="text-red-300 tabular-nums">Lowest: {data?.min !== null && data?.min !== undefined ? Number(data.min).toFixed(2) : 'N/A'}</span>
                    <span className="text-[9px] text-gray-500">Time: {fmtRsiTime(data?.minTime ?? null)}</span>
                  </div>
                );
                return <div className="flex flex-col gap-2 leading-tight">
                  {renderExtreme('CURRENT 08:00–08:00 PH', current)}
                  <div className="border-t border-gray-700 pt-1">
                    {renderExtreme('PREVIOUS 08:00–08:00 PH', previous)}
                  </div>
                </div>;
              })()}
            </td>
            <td className="px-3 py-2 text-center align-middle">
              {(() => {
                const msi = msiSnapshot.bySymbol.get(s.symbol);
                if (!msi) return <span className="text-gray-500">N/A</span>;
                const color = msi.classification.includes('BULLISH') ? 'text-green-400' : msi.classification.includes('BEARISH') ? 'text-red-400' : msi.classification === 'NEUTRAL' ? 'text-yellow-300' : 'text-gray-500';
                return <div className="flex flex-col items-center gap-0.5" title={`Bullish ${msi.bullishVotes} · Bearish ${msi.bearishVotes} · Neutral ${msi.neutralVotes} · ${msi.availableCategories}/12 categories available`}>
                  <strong className={`whitespace-nowrap ${color}`}>{msi.classification === 'INSUFFICIENT DATA' ? 'N/A' : msi.bullishPercent === null ? 'NEUTRAL' : `${msi.bullishPercent.toFixed(0)}% ${msi.classification}`}</strong>
                  <span className="text-[9px] text-gray-500">B {msi.bullishVotes} / S {msi.bearishVotes}</span>
                </div>;
              })()}
            </td>
            <td className="px-2 py-2 text-right whitespace-nowrap">
              ${Number(s.currentPrice).toFixed(7)}
            </td>
            <td className="px-2 py-2 text-center whitespace-nowrap">
              <PriceChangePercent percent={s.priceChangePercent} />
            </td>
            <td className="px-2 py-2 text-center align-top min-w-[170px]">
              {(() => {
                const reference = Number(s.phPreviousCloseReference);
                const available = s.phPreviousCloseReference !== null &&
                  s.phPreviousCloseReference !== undefined && Number.isFinite(reference);
                const change = Number(s.phPreviousCloseChangePercent);
                const status = s.phPreviousCloseLiveStatus || 'N/A';
                const color = status === 'ABOVE' ? 'text-green-400'
                  : status === 'BELOW' ? 'text-red-400' : 'text-gray-400';
                const changeColor = Number.isFinite(change)
                  ? change > 0 ? 'text-green-400' : change < 0 ? 'text-red-400' : 'text-gray-400'
                  : 'text-gray-500';
                return (
                  <div className="flex flex-col gap-1 leading-tight">
                    <strong className="text-white tabular-nums">
                      {available ? reference.toPrecision(8) : 'N/A'}
                    </strong>
                    <span className={`font-bold ${color}`}>{status}</span>
                    <span className={`text-[10px] font-semibold tabular-nums ${changeColor}`}>
                      {Number.isFinite(change) ? `${change > 0 ? '+' : ''}${change.toFixed(2)}%` : 'N/A'}
                    </span>
                    <span className="text-[9px] text-gray-500">
                      Reference: {s.phPreviousCloseTimestamp
                        ? new Date(s.phPreviousCloseTimestamp).toLocaleDateString('en-PH', {
                            timeZone: 'Asia/Manila', month: 'short', day: '2-digit', year: 'numeric'
                          })
                        : 'N/A'} · 07:45–08:00 AM PH close
                    </span>
                  </div>
                );
              })()}
            </td>
            <td className="px-2 py-2 text-center align-top min-w-[170px]">
              {(() => {
                const pattern = s.ph0745CandlePattern || 'NO DATA';
                const color = pattern === 'DOJI' ? 'text-yellow-300'
                  : pattern === 'SPINNING TOP' ? 'text-blue-300'
                  : pattern === 'BULLISH CANDLE' ? 'text-green-400'
                  : pattern === 'BEARISH CANDLE' ? 'text-red-400'
                  : 'text-gray-500';
                const bodyPercent = Number(s.ph0745CandleBodyPercent);
                return (
                  <div className="flex flex-col gap-1 leading-tight">
                    <strong className={`font-bold ${color}`}>{pattern}</strong>
                    <span className="text-[10px] text-gray-400 tabular-nums">
                      Body: {Number.isFinite(bodyPercent) ? `${bodyPercent.toFixed(2)}%` : 'N/A'}
                    </span>
                    <span className="text-[9px] text-gray-500">
                      {s.phPreviousCloseTimestamp
                        ? new Date(s.phPreviousCloseTimestamp).toLocaleString('en-PH', {
                            timeZone: 'Asia/Manila', month: 'short', day: '2-digit',
                            hour: '2-digit', minute: '2-digit', hour12: true
                          })
                        : 'Awaiting completed candle'}
                    </span>
                  </div>
                );
              })()}
            </td>
            <td className="px-2 py-2 text-center align-top min-w-[190px]">
              {(() => {
                const reference = Number(s.ph0800ReferenceClose);
                const available = s.ph0800ReferenceClose !== null &&
                  s.ph0800ReferenceClose !== undefined && Number.isFinite(reference);
                const status = s.ph0800BreakStatus || 'N/A';
                const color = status.includes('BREAKOUT') || status.includes('ABOVE')
                  ? 'text-green-400'
                  : status.includes('BREAKDOWN') || status.includes('BELOW')
                    ? 'text-red-400' : 'text-gray-400';
                return (
                  <div className="flex flex-col gap-1 leading-tight">
                    <strong className="text-white tabular-nums">
                      {available ? reference.toPrecision(8) : 'N/A'}
                    </strong>
                    <span className={`font-bold ${color}`}>{status}</span>
                    <span className="text-[9px] text-gray-500">
                      Live: {s.ph0800LiveStatus || 'N/A'} · {s.ph0800ConfirmedStatus || 'N/A'}
                    </span>
                    <span className="text-[9px] text-gray-500">
                      Reference: {s.ph0800ReferenceTimestamp
                        ? new Date(s.ph0800ReferenceTimestamp).toLocaleDateString('en-PH', {
                            timeZone: 'Asia/Manila', month: 'short', day: '2-digit', year: 'numeric'
                          })
                        : 'N/A'} · 07:45–08:00 AM PH close
                    </span>
                  </div>
                );
              })()}
            </td>
            <td className="px-2 py-2 text-center align-top min-w-[155px]">
              {(() => {
                const zone = s.fourHourSupportResistance?.nearestMajorSupport;
                if (!s.fourHourSupportResistance?.available) return <span className="text-gray-500">N/A — 4H data unavailable</span>;
                if (!zone) return <span className="text-gray-500">NO MAJOR SUPPORT</span>;
                const distance = ((Number(s.currentPrice) - Number(zone.price)) / Number(s.currentPrice)) * 100;
                return <div className="flex flex-col gap-1 leading-tight">
                  <strong className="text-green-400">MAJOR SUPPORT</strong>
                  <span className="text-white font-semibold">{Number(zone.low).toPrecision(7)} – {Number(zone.high).toPrecision(7)}</span>
                  <span className="text-[10px] text-gray-300">Center: {Number(zone.price).toPrecision(7)}</span>
                  <span className="text-[10px] text-gray-400">Strength: {zone.strength}/100 · Reactions: {zone.independentReactionCount}</span>
                  <span className="text-[10px] text-gray-500">History: {s.fourHourSupportResistance.historyCandles} 4H candles (~{Number(s.fourHourSupportResistance.historyDays).toFixed(1)} days)</span>
                  <span className="text-[10px] text-gray-400">Distance: {Number.isFinite(distance) ? `${distance.toFixed(2)}% below` : 'N/A'}</span>
                </div>;
              })()}
            </td>
            <td className="px-2 py-2 text-center align-top min-w-[155px]">
              {(() => {
                const zone = s.fourHourSupportResistance?.nearestMajorResistance;
                if (!s.fourHourSupportResistance?.available) return <span className="text-gray-500">N/A — 4H data unavailable</span>;
                if (!zone) return <span className="text-gray-500">NO MAJOR RESISTANCE</span>;
                const distance = ((Number(zone.price) - Number(s.currentPrice)) / Number(s.currentPrice)) * 100;
                return <div className="flex flex-col gap-1 leading-tight">
                  <strong className="text-red-400">MAJOR RESISTANCE</strong>
                  <span className="text-white font-semibold">{Number(zone.low).toPrecision(7)} – {Number(zone.high).toPrecision(7)}</span>
                  <span className="text-[10px] text-gray-300">Center: {Number(zone.price).toPrecision(7)}</span>
                  <span className="text-[10px] text-gray-400">Strength: {zone.strength}/100 · Reactions: {zone.independentReactionCount}</span>
                  <span className="text-[10px] text-gray-500">History: {s.fourHourSupportResistance.historyCandles} 4H candles (~{Number(s.fourHourSupportResistance.historyDays).toFixed(1)} days)</span>
                  <span className="text-[10px] text-gray-400">Distance: {Number.isFinite(distance) ? `${distance.toFixed(2)}% above` : 'N/A'}</span>
                </div>;
              })()}
            </td>
            <td className={`px-2 py-2 text-center font-semibold whitespace-nowrap ${
              !Number.isFinite(fundingRates[s.symbol]) ? 'text-gray-500' :
              fundingRates[s.symbol] > 0 ? 'text-green-400' :
              fundingRates[s.symbol] < 0 ? 'text-red-400' : 'text-gray-300'
            }`}>
              {Number.isFinite(fundingRates[s.symbol])
                ? `${fundingRates[s.symbol] > 0 ? '+' : ''}${(fundingRates[s.symbol] * 100).toFixed(4)}%`
                : 'N/A'}
            </td>
            <td className="px-2 py-2 text-center whitespace-nowrap">
              {(() => {
                const todayChange = s.todayChangePercent;
                const isValid = todayChange !== null && todayChange !== undefined && Number.isFinite(Number(todayChange));
                const badgeClass = !isValid
                  ? 'border-gray-600 bg-gray-800/70 text-gray-400'
                  : Number(todayChange) > 0
                    ? 'border-green-500/50 bg-green-500/15 text-green-300'
                    : Number(todayChange) < 0
                      ? 'border-red-500/50 bg-red-500/15 text-red-300'
                      : 'border-gray-500/50 bg-gray-500/10 text-gray-300';

                return (
                  <span className={`inline-flex min-w-[76px] items-center justify-center rounded-md border px-2.5 py-1 font-bold tabular-nums ${badgeClass}`}>
                    {isValid
                      ? `${Number(todayChange) > 0 ? '+' : ''}${Number(todayChange).toFixed(2)}%`
                      : 'N/A'}
                  </span>
                );
              })()}
              <div className="mt-1 text-[9px] text-gray-500 font-normal">PH midnight · 15m only</div>
            </td>
            <td className="px-2 py-2 text-center whitespace-nowrap">
              {(() => { const condition = getFoundationMarketCondition(s); const color = condition.includes('BULLISH') ? 'text-green-400' : condition.includes('BEARISH') ? 'text-red-400' : 'text-gray-300'; return <span className={`font-semibold ${color}`}>{condition}</span>; })()}
            </td>
            <td className="px-2 py-2 text-center whitespace-nowrap">
              {(() => { const status = getFoundationBreakoutStatus(s); const color = status === 'BULLISH BREAKOUT' ? 'text-green-400' : status === 'BEARISH BREAKDOWN' ? 'text-red-400' : 'text-gray-400'; return <span className={`font-semibold ${color}`}>{status}</span>; })()}
            </td>
            <td className="px-2 py-2 text-center align-top min-w-[190px]">
              {(() => {
                // Historical extreme breakout: previous completed session versus
                // the immediately preceding completed session. Wicks (high/low),
                // not closes, determine the result. Reuse the already-computed MTF
                // object; do not request or recalculate candle data in the UI.
                const previous = s.multiTimeframeAlignment?.[timeframe]?.previousSessionBreakout;
                if (!previous || previous.available !== true) {
                  return <div className="font-semibold text-gray-500">N/A — incomplete session data</div>;
                }
                const status = previous.signal || 'N/A';
                const statusClass = status === 'BULLISH' ? 'text-green-400'
                  : status === 'BEARISH' ? 'text-red-400'
                  : status === 'BOTH' ? 'text-yellow-300'
                  : status === 'NONE' ? 'text-gray-300' : 'text-gray-500';
                const fmt = (value: unknown) => {
                  if (value === null || value === undefined || value === '') return 'N/A';
                  const n = Number(value);
                  return Number.isFinite(n) ? n.toPrecision(7) : 'N/A';
                };
                return (
                  <div className="flex flex-col gap-1 leading-tight">
                    <strong className={statusClass}>
                      {status === 'NONE' ? 'NO BREAKOUT' : status === 'N/A' ? 'N/A' : `${status} BREAKOUT`}
                    </strong>
                    <span className="text-[10px] text-gray-300">
                      High: {fmt(previous.previousSessionHigh)} vs {fmt(previous.priorSessionHigh)}
                      {' · '}{previous.bullish ? 'BROKE' : 'NO BREAK'}
                    </span>
                    <span className="text-[10px] text-gray-300">
                      Low: {fmt(previous.previousSessionLow)} vs {fmt(previous.priorSessionLow)}
                      {' · '}{previous.bearish ? 'BROKE' : 'NO BREAK'}
                    </span>
                    <span className="text-[9px] text-gray-500">
                      Compares completed session extremes (wicks), not closing prices
                    </span>
                  </div>
                );
              })()}
            </td>
            <td className="px-2 py-2 text-center align-top min-w-[190px]">
              {(() => {
                const current = s.multiTimeframeAlignment?.['1M']?.currentMonthlyExtremeBreakout;
                if (!current?.available) return <div className="font-semibold text-gray-500">N/A — monthly data unavailable</div>;
                const status = current.signal || 'N/A';
                const statusClass = status === 'BULLISH' ? 'text-green-400'
                  : status === 'BEARISH' ? 'text-red-400'
                  : status === 'BOTH' ? 'text-yellow-300' : 'text-gray-300';
                const fmt = (value: unknown) => Number.isFinite(Number(value)) ? Number(value).toPrecision(7) : 'N/A';
                return <div className="flex flex-col gap-1 leading-tight">
                  <strong className={statusClass}>{status === 'NONE' ? 'NO BREAKOUT' : `${status} BREAKOUT`}</strong>
                  <span className="text-[10px] text-gray-300">High: {fmt(current.currentMonthHigh)} vs {fmt(current.previousMonthHigh)} · {current.highBreakout ? 'BROKEN' : 'NO BREAK'}</span>
                  <span className="text-[10px] text-gray-300">Low: {fmt(current.currentMonthLow)} vs {fmt(current.previousMonthLow)} · {current.lowBreakout ? 'BROKEN' : 'NO BREAK'}</span>
                  <span className="text-[9px] text-gray-500">Live current 1M candle</span>
                </div>;
              })()}
            </td>
            <td className="px-2 py-2 text-center align-top min-w-[175px]">
              {(() => {
                const a = s.accumulation;
                if (!a?.available) {
                  return <div className="text-gray-500">N/A — 15m / 1h / 4h data incomplete</div>;
                }
                const statusClass = a.isAccum ? 'text-green-400' : 'text-gray-300';
                return (
                  <div className="flex flex-col gap-1 leading-tight">
                    <strong className={statusClass}>{a.status} · {a.confidence}%</strong>
                    <span className="text-gray-300">15m: {a.confidence15m}% ({a.score15m}/12)</span>
                    <span className="text-gray-300">1h: {a.confidence1h}% ({a.score1h}/12)</span>
                    <span className="text-gray-300">4h: {a.confidence4h}% ({a.score4h}/12)</span>
                  </div>
                );
              })()}
            </td>
            {renderTimeframe('15m')}
            <td className="px-3 py-2 text-center align-middle min-w-[145px]">
              {(() => {
                const item = s.multiTimeframeAlignment?.['15m'];
                const bearishAvailable = item?.bearishDivergence?.available === true;
                const bullishAvailable = item?.bullishDivergence?.available === true;
                const breakoutAvailable = item && item.bullishBreakout !== null && item.bearishBreakout !== null;
                if (!item || !breakoutAvailable || !bearishAvailable || !bullishAvailable) {
                  return <strong className="text-gray-500">N/A — incomplete 15m data</strong>;
                }

                const sellSetup = item.bullishBreakout === true && item.bearishDivergence?.divergence === true;
                const buySetup = item.bearishBreakout === true && item.bullishDivergence?.divergence === true;
                if (sellSetup && buySetup) {
                  return <strong className="text-yellow-300">CONFLICT — WAIT</strong>;
                }
                if (sellSetup) {
                  return (
                    <div className="flex flex-col gap-1 leading-tight">
                      <strong className="text-red-400 text-sm">POSSIBLE PULLBACK — PRESSURE SELL</strong>
                      <span className="text-[10px] text-gray-400">Bullish breakout + bearish divergence</span>
                    </div>
                  );
                }
                if (buySetup) {
                  return (
                    <div className="flex flex-col gap-1 leading-tight">
                      <strong className="text-green-400 text-sm">POSSIBLE PULLBACK — PRESSURE BUY</strong>
                      <span className="text-[10px] text-gray-400">Bearish breakout + bullish divergence</span>
                    </div>
                  );
                }
                return <strong className="text-gray-500">WAIT</strong>;
              })()}
            </td>
            <td className="px-3 py-2 text-center align-middle min-w-[190px]">
              {(() => {
                const fifteenMinute = s.multiTimeframeAlignment?.['15m'];
                const reversal = fifteenMinute?.possibleReversal;
                const continuationSignal = fifteenMinute?.confirmedReversal?.signal;
                // Continuation takes priority; hide the possible-reversal signal while active.
                if (continuationSignal === 'BUY' || continuationSignal === 'SELL') {
                  return <strong className="text-gray-500">—</strong>;
                }
                if (!reversal || reversal.available !== true) {
                  return <strong className="text-gray-500">N/A — incomplete data</strong>;
                }
                if (reversal.signal === 'WAIT') {
                  return <strong className="text-gray-500">WAIT</strong>;
                }
                const isSell = reversal.signal === 'SELL';
                const fourHourLevels = s.fourHourSupportResistance;
                const relevantZone = isSell ? fourHourLevels?.resistance : fourHourLevels?.support;
                const zoneLabel = isSell ? '4H Resistance' : '4H Support';
                return (
                  <div className="flex flex-col gap-1 leading-tight">
                    <strong className={`text-sm ${isSell ? 'text-red-400' : 'text-green-400'}`}>
                      POSSIBLE REVERSAL — PRESSURE {reversal.signal}
                    </strong>
                    <span className="text-[10px] text-gray-300">
                      {isSell ? 'Bullish trend · Higher high' : 'Bearish trend · Lower low'}
                    </span>
                    <span className="text-[10px] text-gray-400">
                      Price: {Number(reversal.previousPrice).toPrecision(7)} → {Number(reversal.breakoutPrice).toPrecision(7)}
                    </span>
                    <span className="text-[10px] text-gray-400">
                      RSI14: {Number(reversal.rsiExtreme).toFixed(2)} → {Number(reversal.currentRSI).toFixed(2)}
                    </span>
                    <span className="text-[10px] text-gray-300">
                      {zoneLabel}: {relevantZone && Number.isFinite(relevantZone.low) && Number.isFinite(relevantZone.high)
                        ? `${Number(relevantZone.low).toPrecision(7)} – ${Number(relevantZone.high).toPrecision(7)}`
                        : 'N/A'}
                    </span>
                    <span className="text-[10px] text-gray-500">
                      {zoneLabel} time: {formatSignalExtremeTime(relevantZone?.timestamp)}
                    </span>
                    <span className="text-[10px] text-gray-500">
                      Price: {formatSignalExtremeTime(reversal.priceTimestamp)}
                    </span>
                    <span className="text-[10px] text-gray-500">
                      RSI extreme: {formatSignalExtremeTime(reversal.rsiExtremeTimestamp)}
                    </span>
                  </div>
                );
              })()}
            </td>
            <td className="px-3 py-2 text-center align-middle min-w-[190px]">
              {(() => {
                const confirmed = s.multiTimeframeAlignment?.['15m']?.confirmedReversal;
                if (!confirmed || confirmed.available !== true) return <strong className="text-gray-500">N/A — incomplete data</strong>;
                if (confirmed.signal === 'WAIT') return <strong className="text-gray-500">WAIT</strong>;
                const isSell = confirmed.signal === 'SELL';
                return (
                  <div className="flex flex-col gap-1 leading-tight">
                    <strong className={`text-sm ${isSell ? 'text-red-400' : 'text-green-400'}`}>{isSell ? 'BEARISH CONTINUATION' : 'BULLISH CONTINUATION'}</strong>
                    <span className="text-[10px] text-gray-300">Close: {Number(confirmed.close).toPrecision(7)}</span>
                    <span className="text-[10px] text-gray-400">RSI14: {Number(confirmed.rsi14).toFixed(2)}</span>
                    <span className="text-[10px] text-gray-400">Beyond EMA14 / 50 / 70 / 100 / 200</span>
                    <span className="text-[10px] text-gray-500">{formatSignalExtremeTime(confirmed.timestamp)}</span>
                  </div>
                );
              })()}
            </td>
            <td className="px-2 py-2 text-center align-top min-w-[230px]">
              {(() => {
                const signal = getSignalValue(s);
                const pd = getPumpDump(s);
                const timestamps: number[] = Array.isArray(s.rsi14Timestamps) ? s.rsi14Timestamps : [];
                const highTime = pd ? timestamps[pd.highIndex] : undefined;
                const lowTime = pd ? timestamps[pd.lowIndex] : undefined;
                const directionLabel = pd?.direction === 'pump' ? 'PUMP'
                  : pd?.direction === 'dump' ? 'DUMP' : pd ? 'NEUTRAL' : 'N/A';
                const directionClass = pd?.direction === 'pump' ? 'text-green-400'
                  : pd?.direction === 'dump' ? 'text-red-400' : 'text-gray-400';
                return (
                  <div className="flex flex-col gap-1 leading-tight text-[10px]">
                    <strong className={`text-xs ${directionClass}`}>{directionLabel} — {signal}</strong>
                    {pd ? (
                      <>
                        <div className="text-white">Δ {pd.pumpStrength.toFixed(2)} <span className="text-gray-500">(RSI High − Low)</span></div>
                        <div className="text-gray-300">H: {pd.recentHigh.toFixed(2)} <span className="text-gray-500">@ {formatSignalExtremeTime(highTime)}</span></div>
                        <div className="text-gray-300">L: {pd.recentLow.toFixed(2)} <span className="text-gray-500">@ {formatSignalExtremeTime(lowTime)}</span></div>
                        <div className="text-gray-400">Start → End: {pd.startRSI.toFixed(2)} → {pd.endRSI.toFixed(2)}</div>
                      </>
                    ) : <span className="text-gray-500">RSI data unavailable</span>}
                  </div>
                );
              })()}
            </td>
            {renderTimeframe('2h')}
            {renderTimeframe('4h')}
            {renderTimeframe('1d')}
            {renderTimeframe('1M')}
            <td className={`px-2 py-2 text-center font-bold whitespace-nowrap ${
              s.overallMultiTimeframeAlignment?.startsWith('5/') ? 'text-green-400' :
              s.overallMultiTimeframeAlignment?.startsWith('4/') || s.overallMultiTimeframeAlignment?.startsWith('3/') || s.overallMultiTimeframeAlignment?.startsWith('2/') ? 'text-yellow-300' : 'text-gray-400'
            }`}>
              {s.overallMultiTimeframeAlignment ?? 'N/A'}
            </td>
          </tr>
        );
      })}
    </tbody>
  </table>
</div>
<div className="flex justify-end mt-2">
  <div className="flex items-center gap-2 text-xs">
    <button type="button" onClick={() => setTablePage(page => Math.max(0, page - 1))} disabled={tablePage === 0}
      className="px-2 py-1 rounded border border-gray-600 disabled:opacity-30 hover:bg-gray-700">Previous</button>
    <span className="text-yellow-300 tabular-nums">Page {Math.min(tablePage + 1, totalTablePages)} / {totalTablePages}</span>
    <button type="button" onClick={() => setTablePage(page => Math.min(totalTablePages - 1, page + 1))} disabled={tablePage >= totalTablePages - 1}
      className="px-2 py-1 rounded border border-gray-600 disabled:opacity-30 hover:bg-gray-700">Next</button>
  </div>
</div>



    {/* Independent Possible Reversal Results Table */}
    <section className="mt-8 border border-yellow-700/60 rounded-lg p-3 bg-gray-900/60">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div>
          <h2 className="text-lg font-bold text-yellow-300">Possible Reversal Table — 15m</h2>
          <p className="text-xs text-gray-400">Early warning signals from the current Philippine 08:00–08:00 session. Hidden when a confirmed bullish/bearish continuation is active. Follows Table 1 master filters and sort order.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setPossibleReversalExpanded(v => !v)}
            aria-expanded={possibleReversalExpanded}
            className="px-3 py-1.5 rounded border border-yellow-700 bg-gray-800 text-yellow-300 hover:bg-gray-700">
            {possibleReversalExpanded ? 'Hide Table ▲' : 'Show Table ▼'}
          </button>
          <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setPossibleReversalTableFilter(v => v === 'buy' ? 'all' : 'buy')}
            className={`px-3 py-1.5 rounded border font-semibold ${possibleReversalTableFilter === 'buy' ? 'bg-green-600 text-white border-green-400' : 'bg-gray-800 text-green-300 border-green-700'}`}>
            BUY ({signals.filter(s => masterVisibleSymbolSet.has(s.symbol) && s.multiTimeframeAlignment?.['15m']?.possibleReversal?.signal === 'BUY' && !['BUY', 'SELL'].includes(s.multiTimeframeAlignment?.['15m']?.confirmedReversal?.signal)).length})
          </button>
          <button type="button" onClick={() => setPossibleReversalTableFilter(v => v === 'sell' ? 'all' : 'sell')}
            className={`px-3 py-1.5 rounded border font-semibold ${possibleReversalTableFilter === 'sell' ? 'bg-red-600 text-white border-red-400' : 'bg-gray-800 text-red-300 border-red-700'}`}>
            SELL ({signals.filter(s => masterVisibleSymbolSet.has(s.symbol) && s.multiTimeframeAlignment?.['15m']?.possibleReversal?.signal === 'SELL' && !['BUY', 'SELL'].includes(s.multiTimeframeAlignment?.['15m']?.confirmedReversal?.signal)).length})
          </button>
          <button type="button" onClick={() => setPossibleReversalTableFilter('all')}
            className={`px-3 py-1.5 rounded border ${possibleReversalTableFilter === 'all' ? 'bg-gray-700 text-white border-gray-500' : 'bg-gray-800 text-gray-300 border-gray-600'}`}>All</button>
          <span className="self-center text-xs text-gray-400 ml-2">24H:</span>
          <button type="button" onClick={() => { setSortField('priceChangePercent'); setSortOrder('desc'); }}
            className={`px-3 py-1.5 rounded border ${sortOrder === 'desc' ? 'bg-yellow-700 text-white border-yellow-500' : 'bg-gray-800 text-gray-300 border-gray-600'}`}>DESC ↓</button>
          <button type="button" onClick={() => { setSortField('priceChangePercent'); setSortOrder('asc'); }}
            className={`px-3 py-1.5 rounded border ${sortOrder === 'asc' ? 'bg-yellow-700 text-white border-yellow-500' : 'bg-gray-800 text-gray-300 border-gray-600'}`}>ASC ↑</button>
          </div>
        </div>
      </div>{possibleReversalExpanded && <>
      <p className="text-xs text-gray-500 mb-2">Showing {possibleReversalTableSignals.length} possible reversal signals. Tap BUY or SELL again, or choose All, to reset this table.</p>
      <div className="overflow-auto max-h-[55vh]">
        <table className="w-full min-w-[850px] text-xs border-collapse">
          <thead className="sticky top-0 bg-gray-800 text-yellow-300">
            <tr>
              <th className="p-2 text-left">Symbol</th><th className="p-2">24H Change</th><th className="p-2">Signal</th>
              <th className="p-2">Main Trend</th><th className="p-2">Previous Session Level</th>
              <th className="p-2">Today's Breakout</th><th className="p-2">RSI Extreme → Current</th>
              <th className="p-2">Price Extreme Time</th><th className="p-2">RSI Extreme Time</th><th className="p-2">Latest RSI Time</th>
            </tr>
          </thead>
          <tbody>
            {visiblePossibleReversalRows.map(s => {
              const r = s.multiTimeframeAlignment?.['15m']?.possibleReversal;
              const sell = r?.signal === 'SELL';
              return <tr key={s.symbol} className="border-t border-gray-700 hover:bg-gray-800/70">
                <td className="p-2 font-semibold whitespace-nowrap">
                  <button type="button" onClick={() => toggleFavorite(s.symbol)}
                    aria-label={favorites.has(s.symbol) ? `Remove ${s.symbol} from favorites` : `Add ${s.symbol} to favorites`}
                    title={favorites.has(s.symbol) ? 'Remove from favorites' : 'Add to favorites'}
                    className={`mr-1 ${favorites.has(s.symbol) ? 'text-yellow-300' : 'text-gray-500 hover:text-yellow-300'}`}>
                    {favorites.has(s.symbol) ? '★' : '☆'}
                  </button><button type="button" onClick={() => openBinanceChart(s.symbol)} className="text-cyan-300 hover:text-cyan-200 hover:underline" title={`Open ${s.symbol} on Binance Futures`}>{s.symbol}</button>
                </td>
                <td className={`p-2 text-right font-semibold tabular-nums ${Number(s.priceChangePercent) > 0 ? "text-green-400" : Number(s.priceChangePercent) < 0 ? "text-red-400" : "text-gray-300"}`}>
                  {s.priceChangePercent != null && Number.isFinite(Number(s.priceChangePercent)) ? `${Number(s.priceChangePercent).toFixed(2)}%` : "N/A"}
                </td>
                <td className={`p-2 text-center font-bold ${sell ? 'text-red-400' : 'text-green-400'}`}>{sell ? 'POSSIBLE REVERSAL — PRESSURE SELL' : 'POSSIBLE REVERSAL — PRESSURE BUY'}</td>
                <td className="p-2 text-center">{String(r.mainTrend ?? 'N/A').toUpperCase()}</td>
                <td className="p-2 text-right">{Number(r.previousPrice).toPrecision(7)}</td>
                <td className="p-2 text-right">{Number(r.breakoutPrice).toPrecision(7)}</td>
                <td className="p-2 text-center">{Number(r.rsiExtreme).toFixed(2)} → {Number(r.currentRSI).toFixed(2)}</td>
                <td className="p-2 text-center whitespace-nowrap">{formatSignalExtremeTime(r.priceTimestamp)}</td>
                <td className="p-2 text-center whitespace-nowrap">{formatSignalExtremeTime(r.rsiExtremeTimestamp)}</td>
                <td className="p-2 text-center whitespace-nowrap">{formatSignalExtremeTime(r.currentRSITimestamp)}</td>
              </tr>;
            })}
            {possibleReversalTableSignals.length === 0 && <tr><td colSpan={11} className="p-4 text-center text-gray-500">No possible reversal BUY/SELL signals match this filter.</td></tr>}
          </tbody>
        </table>
        <TablePagination page={possibleReversalPage} setPage={setPossibleReversalPage} totalRows={possibleReversalTableSignals.length} pageSize={TABLE_PAGE_SIZE} />
      </div>
      </>}
    </section>

    {/* Independent Confirmed Reversal Results Table */}
    <section className="mt-6 border border-blue-700/60 rounded-lg p-3 bg-gray-900/60">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div>
          <h2 className="text-lg font-bold text-blue-300">Continuation Confirmed Table — 15m</h2>
          <p className="text-xs text-gray-400">Confirmed using the latest completed 15m candle, all five EMAs, and RSI14. Follows Table 1 master filters and sort order; BUY/SELL narrows this table further.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setConfirmedReversalExpanded(v => !v)}
            aria-expanded={confirmedReversalExpanded}
            className="px-3 py-1.5 rounded border border-blue-700 bg-gray-800 text-blue-300 hover:bg-gray-700">
            {confirmedReversalExpanded ? 'Hide Table ▲' : 'Show Table ▼'}
          </button>
          <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setConfirmedReversalTableFilter(v => v === 'buy' ? 'all' : 'buy')}
            className={`px-3 py-1.5 rounded border font-semibold ${confirmedReversalTableFilter === 'buy' ? 'bg-green-600 text-white border-green-400' : 'bg-gray-800 text-green-300 border-green-700'}`}>
            BUY ({signals.filter(s => masterVisibleSymbolSet.has(s.symbol) && s.multiTimeframeAlignment?.['15m']?.confirmedReversal?.signal === 'BUY').length})
          </button>
          <button type="button" onClick={() => setConfirmedReversalTableFilter(v => v === 'sell' ? 'all' : 'sell')}
            className={`px-3 py-1.5 rounded border font-semibold ${confirmedReversalTableFilter === 'sell' ? 'bg-red-600 text-white border-red-400' : 'bg-gray-800 text-red-300 border-red-700'}`}>
            SELL ({signals.filter(s => masterVisibleSymbolSet.has(s.symbol) && s.multiTimeframeAlignment?.['15m']?.confirmedReversal?.signal === 'SELL').length})
          </button>
          <button type="button" onClick={() => setConfirmedReversalTableFilter('all')}
            className={`px-3 py-1.5 rounded border ${confirmedReversalTableFilter === 'all' ? 'bg-gray-700 text-white border-gray-500' : 'bg-gray-800 text-gray-300 border-gray-600'}`}>All</button>
          <span className="self-center text-xs text-gray-400 ml-2">24H:</span>
          <button type="button" onClick={() => { setSortField('priceChangePercent'); setSortOrder('desc'); }}
            className={`px-3 py-1.5 rounded border ${sortOrder === 'desc' ? 'bg-blue-700 text-white border-blue-500' : 'bg-gray-800 text-gray-300 border-gray-600'}`}>DESC ↓</button>
          <button type="button" onClick={() => { setSortField('priceChangePercent'); setSortOrder('asc'); }}
            className={`px-3 py-1.5 rounded border ${sortOrder === 'asc' ? 'bg-blue-700 text-white border-blue-500' : 'bg-gray-800 text-gray-300 border-gray-600'}`}>ASC ↑</button>
          </div>
        </div>
      </div>{confirmedReversalExpanded && <>
      <p className="text-xs text-gray-500 mb-2">Showing {confirmedReversalTableSignals.length} confirmed continuation signals. Tap BUY or SELL again, or choose All, to reset this table.</p>
      <div className="overflow-auto max-h-[55vh]">
        <table className="w-full min-w-[850px] text-xs border-collapse">
          <thead className="sticky top-0 bg-gray-800 text-blue-300">
            <tr>
              <th className="p-2 text-left">Symbol</th><th className="p-2">24H Change</th><th className="p-2">Continuation Signal</th>
              <th className="p-2">Completed Candle Close</th><th className="p-2">RSI14</th>
              <th className="p-2">EMA14</th><th className="p-2">EMA50</th><th className="p-2">EMA70</th>
              <th className="p-2">EMA100</th><th className="p-2">EMA200</th><th className="p-2">Candle Time</th>
            </tr>
          </thead>
          <tbody>
            {visibleConfirmedReversalRows.map(s => {
              const r = s.multiTimeframeAlignment?.['15m']?.confirmedReversal;
              const sell = r?.signal === 'SELL';
              return <tr key={s.symbol} className="border-t border-gray-700 hover:bg-gray-800/70">
                <td className="p-2 font-semibold whitespace-nowrap">
                  <button type="button" onClick={() => toggleFavorite(s.symbol)}
                    aria-label={favorites.has(s.symbol) ? `Remove ${s.symbol} from favorites` : `Add ${s.symbol} to favorites`}
                    title={favorites.has(s.symbol) ? 'Remove from favorites' : 'Add to favorites'}
                    className={`mr-1 ${favorites.has(s.symbol) ? 'text-yellow-300' : 'text-gray-500 hover:text-yellow-300'}`}>
                    {favorites.has(s.symbol) ? '★' : '☆'}
                  </button><button type="button" onClick={() => openBinanceChart(s.symbol)} className="text-cyan-300 hover:text-cyan-200 hover:underline" title={`Open ${s.symbol} on Binance Futures`}>{s.symbol}</button>
                </td>
                <td className={`p-2 text-right font-semibold tabular-nums ${Number(s.priceChangePercent) > 0 ? "text-green-400" : Number(s.priceChangePercent) < 0 ? "text-red-400" : "text-gray-300"}`}>
                  {s.priceChangePercent != null && Number.isFinite(Number(s.priceChangePercent)) ? `${Number(s.priceChangePercent).toFixed(2)}%` : "N/A"}
                </td>
                <td className={`p-2 text-center font-bold ${sell ? 'text-red-400' : 'text-green-400'}`}>{sell ? 'BEARISH CONTINUATION' : 'BULLISH CONTINUATION'}</td>
                <td className="p-2 text-right">{Number(r.close).toPrecision(7)}</td>
                <td className="p-2 text-right">{Number(r.rsi14).toFixed(2)}</td>
                <td className="p-2 text-right">{Number(r.ema14).toPrecision(7)}</td>
                <td className="p-2 text-right">{Number(r.ema50).toPrecision(7)}</td>
                <td className="p-2 text-right">{Number(r.ema70).toPrecision(7)}</td>
                <td className="p-2 text-right">{Number(r.ema100).toPrecision(7)}</td>
                <td className="p-2 text-right">{Number(r.ema200).toPrecision(7)}</td>
                <td className="p-2 text-center whitespace-nowrap">{formatSignalExtremeTime(r.timestamp)}</td>
              </tr>;
            })}
            {confirmedReversalTableSignals.length === 0 && <tr><td colSpan={11} className="p-4 text-center text-gray-500">No confirmed continuation BUY/SELL signals match this filter.</td></tr>}
          </tbody>
        </table>
        <TablePagination page={confirmedReversalPage} setPage={setConfirmedReversalPage} totalRows={confirmedReversalTableSignals.length} pageSize={TABLE_PAGE_SIZE} />
      </div>
      </>}
    </section>

    {/* 4H combined support/resistance with strict completed-15M rejection detector */}
    
    {/* Extreme Upside Potential — separate research classification; does not alter main scanner signals. */}
    <section className="mt-6 border border-amber-700/60 rounded-lg p-3 bg-gray-900/60">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div>
          <h2 className="text-lg font-bold text-amber-300">Extreme Upside Potential — Binance USDT Perpetuals</h2>
          <p className="text-xs text-gray-400">Early expansion-condition research score, not a price prediction. Breakout status uses completed 15m candles and prior 20-candle support/resistance; PRE-BREAKOUT means within 1% below resistance.</p>
        </div>
        <select value={eupStageFilter} onChange={e => setEupStageFilter(e.target.value as typeof eupStageFilter)}
          className="px-2 py-1.5 rounded border border-amber-700 bg-gray-800 text-xs text-amber-200">
          <option value="all">All EUP candidates</option>
          <option value="watch">Early Watch</option>
          <option value="accumulation">Accumulation Candidates</option>
          <option value="strong">Strong Expansion Setups</option>
          <option value="exceptional">Exceptional Conditions</option>
          <option value="pre-breakout">Pre-Breakout (within 1% of resistance)</option>
          <option value="developing">Breakout Developing</option>
          <option value="not-broken">Not Yet Broken Out</option>
          <option value="confirmed">Breakout Confirmed</option>
          <option value="breakdown">Breakdown Confirmed</option>
        </select>
      </div>
      <div className="flex flex-wrap gap-3 text-xs mb-2">
        <span className="text-amber-200">Candidates: {eupRows.length}</span>
        <span className="text-gray-400">Score is normalized across available inputs</span>
        <span className="text-yellow-300">Open Interest / taker flow not yet integrated</span>
      </div>
      <div className="overflow-auto max-h-[55vh]">
        <table className="w-full min-w-[1250px] text-xs border-collapse">
          <thead className="sticky top-0 bg-gray-800 text-amber-200"><tr>
            <th className="p-2 text-left">Symbol</th>
            <th className="p-2 whitespace-nowrap">
              <button type="button" onClick={() => setEupPriceChangeSort(current => current === 'none' ? 'desc' : current === 'desc' ? 'asc' : 'none')}
                className="hover:text-white" title="Click to sort 24H price change: descending, ascending, then default EUP score">
                24H Change {eupPriceChangeSort === 'desc' ? '↓' : eupPriceChangeSort === 'asc' ? '↑' : '↕'}
              </button>
            </th>
            <th className="p-2">EUP Score</th><th className="p-2">Classification</th>
            <th className="p-2">Data Coverage</th><th className="p-2">Accumulation</th><th className="p-2">Relative Volume</th>
            <th className="p-2">4H Structure</th><th className="p-2">Compression</th><th className="p-2">24H Quote Volume</th><th className="p-2">Breakout Status</th>
          </tr></thead>
          <tbody>
            {eupRows.map((s: any) => {
              const e = s.extremeUpsidePotential;
              const p = e.parts ?? {};
              const stageColor = e.stage === 'EXCEPTIONAL CONDITIONS' || e.stage === 'STRONG EXPANSION SETUP'
                ? 'text-green-300' : e.stage === 'ACCUMULATION CANDIDATE' ? 'text-cyan-300'
                : e.stage === 'EARLY WATCH' ? 'text-yellow-300' : 'text-gray-400';
              const part = (key: string) => p[key]?.score == null ? 'N/A' : `${p[key].score}/${p[key].max}`;
              return <tr key={s.symbol} className="border-t border-gray-700 hover:bg-gray-800/70">
                <td className="p-2 font-semibold whitespace-nowrap">
                  <button type="button" onClick={() => toggleFavorite(s.symbol)} className={`mr-1 ${favorites.has(s.symbol) ? 'text-yellow-300' : 'text-gray-500 hover:text-yellow-300'}`}>{favorites.has(s.symbol) ? '★' : '☆'}</button>
                  <button type="button" onClick={() => openBinanceChart(s.symbol)} className="text-cyan-300 hover:text-cyan-200 hover:underline" title={`Open ${s.symbol} on Binance Futures`}>{s.symbol}</button>
                </td>
                <td className={`p-2 text-center font-semibold tabular-nums whitespace-nowrap ${
                  Number(s.priceChangePercent) > 0 ? 'text-green-400' :
                  Number(s.priceChangePercent) < 0 ? 'text-red-400' : 'text-gray-400'
                }`}>
                  {Number.isFinite(Number(s.priceChangePercent)) ? `${Number(s.priceChangePercent) > 0 ? '+' : ''}${Number(s.priceChangePercent).toFixed(2)}%` : 'N/A'}
                </td>
                <td className="p-2 text-center font-bold tabular-nums text-amber-200">{e.score}/100</td>
                <td className={`p-2 text-center font-semibold ${stageColor}`}>{e.stage}</td>
                <td className="p-2 text-center">{e.coverage}%</td>
                <td className="p-2 text-center">{part('accumulation')}</td>
                <td className="p-2 text-center">{part('volume')}<div className="text-gray-500">{p.volume?.detail ?? ''}</div></td>
                <td className="p-2 text-center">{part('structure')}</td>
                <td className="p-2 text-center">{part('compression')}</td>
                <td className="p-2 text-right">{p.liquidity?.detail ?? 'N/A'}</td>
                <td className={`p-2 text-center font-semibold whitespace-nowrap ${
                  e.breakoutStatus === 'BREAKOUT CONFIRMED' ? 'text-green-300' :
                  e.breakoutStatus === 'BREAKDOWN' ? 'text-red-300' :
                  e.breakoutStatus === 'PRE-BREAKOUT' ? 'text-cyan-300' :
                  e.breakoutStatus === 'BREAKOUT DEVELOPING' ? 'text-yellow-300' : 'text-gray-400'
                }`}>
                  <div>{e.breakoutStatus}</div>
                  <div className="text-[10px] font-normal text-gray-500 whitespace-normal">{e.breakoutDetail ?? ''}</div>
                </td>
              </tr>;
            })}
            {eupRows.length === 0 && <tr><td colSpan={11} className="p-4 text-center text-gray-500">No EUP candidates match the current filter. Wait for the scanner to complete its symbol analysis or choose All EUP candidates.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[10px] leading-4 text-gray-500">Research limitations: futures positioning (Open Interest, funding and taker flow) is not included in this first implementation. Market capitalization, circulating supply, FDV and token unlocks are not available from this futures-only data source. A high score does not imply a 1,000% or 4,500% return.</p>
    </section>

<section className="mt-6 border border-purple-700/60 rounded-lg p-3 bg-gray-900/60">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div>
          <h2 className="text-lg font-bold text-purple-300">4H Support / Resistance — Strict 15M Rejection Detector</h2>
          <p className="text-xs text-gray-400">4H zones combine swing structure, EMA14/50/70/100/200 and previous PH session extremes. Confirmation uses completed 15M candles only.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setSrRejectionExpanded(v => !v)} aria-expanded={srRejectionExpanded}
            className="px-3 py-1.5 rounded border border-purple-700 bg-gray-800 text-purple-300 hover:bg-gray-700">
            {srRejectionExpanded ? 'Hide Table ▲' : 'Analyze / Show Table ▼'}
          </button>
          <select value={srRejectionFilter} onChange={e => setSrRejectionFilter(e.target.value as typeof srRejectionFilter)}
            className="bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-xs text-white">
            <option value="all">All statuses</option><option value="confirmed">Rejection confirmed</option>
            <option value="breakout">Breakout confirmed</option><option value="testing">Testing zone</option><option value="waiting">Waiting for test</option>
          </select>
        </div>
      </div>
      {srRejectionExpanded && <>
        <p className="text-[11px] text-purple-300 mb-2">On-demand analysis is enabled. Newly scanned symbols will populate this table during the next scanner cycle; previously scanned symbols may need one refresh cycle.</p>
        <p className="text-xs text-gray-500 mb-2">How to read this table: TESTING means price is touching a 4H zone; REJECTION FORMING is an unclosed 15M candle and is only a watch; REJECTED means a completed 15M candle met every rejection rule; BREAKOUT / BREAKDOWN CONFIRMED means a completed 15M candle closed beyond the 4H zone. These are market conditions, not automatic entries. Rejection requires a wick at least 1.5× the candle body and 40% of its range, plus RSI14 confirmation (BUY above 50 and rising; SELL below 50 and falling). Volume contributes to strength but is not mandatory.</p>
        <div className="overflow-auto max-h-[55vh]">
          <table className="w-full min-w-[1580px] text-xs border-collapse">
            <thead className="sticky top-0 bg-gray-800 text-purple-300"><tr>
              <th className="p-2 text-left">Symbol</th><th className="p-2">4H Trend</th><th className="p-2">4H RSI14</th><th className="p-2">4H Volume / Avg</th><th className="p-2">4H Support Zone</th>
              <th className="p-2">Support Confluence</th><th className="p-2">4H Resistance Zone</th><th className="p-2">Resistance Confluence</th>
              <th className="p-2">15M Status — What Price Is Doing</th><th className="p-2">Zone / Trade Bias</th><th className="p-2">RSI14</th>
              <th className="p-2">Wick / Range</th><th className="p-2">15M Volume / Avg</th><th className="p-2">Strength</th><th className="p-2">15M Candle Time</th><th className="p-2">Reason</th>
            </tr></thead>
            <tbody>
              {visibleSrRejectionRows.map(s => {
                const sr = s.fourHourSupportResistance ?? {};
                const r = s.strict15MRejection ?? {};
                const fmtZone = (z: any) => z && Number.isFinite(z.low) && Number.isFinite(z.high) ? `${Number(z.low).toPrecision(7)} – ${Number(z.high).toPrecision(7)}` : 'N/A';
                const statusLabel = (() => {
                  if (r.status === 'REJECTION CONFIRMED') return r.direction === 'SELL' ? 'RESISTANCE REJECTED — SELL BIAS' : r.direction === 'BUY' ? 'SUPPORT REJECTED — BUY BIAS' : 'REJECTION CONFIRMED';
                  if (r.status === 'REJECTION FORMING') return r.direction === 'SELL' ? 'RESISTANCE REJECTION FORMING — SELL WATCH' : r.direction === 'BUY' ? 'SUPPORT REJECTION FORMING — BUY WATCH' : 'REJECTION FORMING — WAIT FOR CLOSE';
                  if (r.status === 'BREAKOUT CONFIRMED') return r.direction === 'BUY' ? 'RESISTANCE BREAKOUT CONFIRMED — BUY BIAS' : r.direction === 'SELL' ? 'SUPPORT BREAKDOWN CONFIRMED — SELL BIAS' : 'BREAKOUT CONFIRMED';
                  if (r.status === 'TESTING') return r.direction === 'RESISTANCE' ? 'RESISTANCE BEING TESTED' : r.direction === 'SUPPORT' ? 'SUPPORT BEING TESTED' : '4H ZONE BEING TESTED';
                  if (r.status === 'WAITING FOR TEST') return 'WAITING — PRICE NOT TESTING A 4H ZONE';
                  return r.status ?? 'N/A';
                })();
                const zoneBiasLabel = (() => {
                  if (r.status === 'REJECTION CONFIRMED') return r.direction === 'SELL' ? 'RESISTANCE / SELL' : r.direction === 'BUY' ? 'SUPPORT / BUY' : '—';
                  if (r.status === 'REJECTION FORMING') return r.direction === 'SELL' ? 'RESISTANCE / SELL WATCH' : r.direction === 'BUY' ? 'SUPPORT / BUY WATCH' : '—';
                  if (r.status === 'BREAKOUT CONFIRMED') return r.direction === 'BUY' ? 'RESISTANCE / BUY BIAS' : r.direction === 'SELL' ? 'SUPPORT / SELL BIAS' : '—';
                  if (r.status === 'TESTING') return r.direction === 'RESISTANCE' ? 'RESISTANCE / WAIT' : r.direction === 'SUPPORT' ? 'SUPPORT / WAIT' : '—';
                  return 'NO ACTIVE ZONE';
                })();
                const sourceGroups = (zone: any) => {
                  const sources: string[] = Array.isArray(zone?.confluences) ? zone.confluences : [];
                  const swing = sources.filter(x => String(x).toLowerCase().includes('swing'));
                  const emas = sources.filter(x => /^EMA\d+$/i.test(String(x)));
                  const session = sources.filter(x => String(x).toLowerCase().includes('session'));
                  return [
                    { label: '4H Structure', values: swing },
                    { label: 'EMA Levels', values: emas },
                    { label: 'PH Session', values: session }
                  ].filter(group => group.values.length);
                };
                const renderSourceGroups = (zone: any) => {
                  const groups = sourceGroups(zone);
                  if (!groups.length) return 'N/A';
                  return <div className="flex flex-col gap-1 text-left">
                    {groups.map(group => <div key={group.label}>
                      <span className="text-gray-500">{group.label}: </span>
                      <span>{group.values.join(', ')}</span>
                    </div>)}
                  </div>;
                };
                return <tr key={s.symbol} className="border-t border-gray-700 hover:bg-gray-800/70">
                  <td className="p-2 font-semibold whitespace-nowrap">
                  <button type="button" onClick={() => toggleFavorite(s.symbol)}
                    aria-label={favorites.has(s.symbol) ? `Remove ${s.symbol} from favorites` : `Add ${s.symbol} to favorites`}
                    title={favorites.has(s.symbol) ? 'Remove from favorites' : 'Add to favorites'}
                    className={`mr-1 ${favorites.has(s.symbol) ? 'text-yellow-300' : 'text-gray-500 hover:text-yellow-300'}`}>
                    {favorites.has(s.symbol) ? '★' : '☆'}
                  </button><button type="button" onClick={() => openBinanceChart(s.symbol)} className="text-cyan-300 hover:text-cyan-200 hover:underline" title={`Open ${s.symbol} on Binance Futures`}>{s.symbol}</button>
                </td>
                  <td className="p-2 text-center">{String(sr.trend ?? 'N/A').toUpperCase()}</td>
                  <td className="p-2 text-right">{Number.isFinite(sr.rsi14) ? Number(sr.rsi14).toFixed(2) : 'N/A'}</td>
                  <td className="p-2 text-right">{Number.isFinite(sr.volumeRatio) ? `${Number(sr.volumeRatio).toFixed(2)}×` : 'N/A'}</td>
                  <td className="p-2 text-right">{fmtZone(sr.support)}</td>
                  <td className="p-2 text-left min-w-[190px]">
                    {sr.support ? <><div className="font-semibold mb-1">{sr.support.strength}/100 strength</div>{renderSourceGroups(sr.support)}</> : 'N/A'}
                  </td>
                  <td className="p-2 text-right">{fmtZone(sr.resistance)}</td>
                  <td className="p-2 text-left min-w-[190px]">
                    {sr.resistance ? <><div className="font-semibold mb-1">{sr.resistance.strength}/100 strength</div>{renderSourceGroups(sr.resistance)}</> : 'N/A'}
                  </td>
                  <td className={`p-2 text-center font-bold ${r.status === 'REJECTION CONFIRMED' ? 'text-green-400' : r.status === 'BREAKOUT CONFIRMED' ? 'text-red-400' : r.status === 'REJECTION FORMING' || r.status === 'TESTING' ? 'text-yellow-300' : 'text-gray-400'}`}>{statusLabel}</td>
                  <td className="p-2 text-center whitespace-nowrap">{zoneBiasLabel}</td>
                  <td className="p-2 text-right">{Number.isFinite(r.rsi14) ? Number(r.rsi14).toFixed(2) : 'N/A'}</td>
                  <td className="p-2 text-right">{Number.isFinite(r.wickRatio) ? `${(r.wickRatio * 100).toFixed(1)}%` : '—'}</td>
                  <td className="p-2 text-right">{Number.isFinite(r.volumeRatio) ? `${Number(r.volumeRatio).toFixed(2)}×` : '—'}</td>
                  <td className="p-2 text-right">{Number.isFinite(r.strength) ? `${r.strength}/100` : '—'}</td>
                  <td className="p-2 text-center whitespace-nowrap">{formatSignalExtremeTime(r.timestamp)}</td>
                  <td className="p-2 min-w-[280px] text-gray-400">{r.reason ?? 'N/A'}</td>
                </tr>;
              })}
            </tbody>
          </table>
        <TablePagination page={srRejectionPage} setPage={setSrRejectionPage} totalRows={srRejectionRows.length} pageSize={TABLE_PAGE_SIZE} />
        </div>
      </>}
    </section>

    {/* Table 5 — dedicated 4H Take Profit Targets */}
    <section className="mt-6 border border-emerald-700/60 rounded-lg p-3 bg-gray-900/60">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div>
          <h2 className="text-lg font-bold text-emerald-300">Table 5 — 4H Take Profit Targets</h2>
          <p className="text-xs text-gray-400">Scans completed 15M candles against 4H support and resistance. Shows the zone being tested, breakout or breakdown stage, reversal evidence, entry trigger, structural stop, and 4H profit targets. A setup is not an entry until live price crosses its trigger.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setZoneTradeExpanded(v => !v)} aria-expanded={zoneTradeExpanded}
            className="px-3 py-1.5 rounded border border-emerald-700 bg-gray-800 text-emerald-300 hover:bg-gray-700">
            {zoneTradeExpanded ? 'Hide Table ▲' : 'Analyze / Show Table ▼'}
          </button>
        </div>
      </div>
      {zoneTradeExpanded && <>
        <p className="text-[11px] text-emerald-300 mb-2">On-demand trade-plan analysis is enabled. Results populate progressively during the next scanner cycle using the candle data already fetched by the main scanner. The 4H Market Context / Phase column separates the prevailing 4H trend from the 15M trade direction: an opposite-direction signal is a countertrend possibility, not proof that the 4H trend has reversed.</p>
        <p className="text-[11px] text-amber-200 mb-2"><strong>Overall MSI Alignment:</strong> compares each Table 5 BUY / SELL setup with the broader market MSI. A BUY during bearish MSI or SELL during bullish MSI is labelled COUNTERTREND and calls for stronger local confirmation. MSI alignment is contextual only: it does not change the trade direction, entry trigger, stop-loss, targets, or setup status, and it never automatically flips BUY into SELL (or vice versa). When MSI is mixed or unavailable, the column reports no clear alignment.</p>
        <p className="text-xs text-gray-500 mb-2">Signal guide: <strong>Resistance breakout</strong> = BUY continuation watch. <strong>Support breakdown</strong> = SELL continuation watch. <strong>Potential fake breakout/breakdown</strong> means live price has returned inside the crossed 4H zone; a completed 15M reclaim candle is still required. <strong>Confirmed resistance fakeout</strong> = SELL. <strong>Confirmed support breakdown failure</strong> = BUY. A wick alone does not confirm a breakout. Entry requires live price to cross the trigger. Pending setups expire after four 15M candles. TP1 must offer at least 1:1.5 R:R. Levels are analytical references, not guaranteed fills or returns.</p>
        <div className="overflow-auto max-h-[55vh]">
          <table className="w-full min-w-[2050px] text-xs border-collapse">
            <thead className="sticky top-0 bg-gray-800 text-emerald-300"><tr>
              <th className="p-2 text-left">Symbol</th><th className="p-2">Trade Direction</th><th className="p-2">Overall MSI Alignment</th><th className="p-2">4H Market Context / Phase</th><th className="p-2">15M Trendline / Zone Pressure</th><th className="p-2">15M Reversal Pattern</th><th className="p-2">4H Zone Break / Failure Stage</th><th className="p-2">15M Entry Trigger</th>
              <th className="p-2">4H Stop-loss</th><th className="p-2">4H TP1</th><th className="p-2">4H TP2</th>
              <th className="p-2">4H TP3</th><th className="p-2">4H R:R</th><th className="p-2">Status</th>
            </tr></thead>
            <tbody>
              {visibleZoneTradeRows.map(s => {
                  const p = s.zoneTradePlan ?? {};
                  const breakoutZoneSide = p.breakoutZone?.side;
                  const breakoutStatusLabel =
                    p.breakoutStatus === 'BREAKOUT ATTEMPT' ? (breakoutZoneSide === 'RESISTANCE' ? 'RESISTANCE BREAKOUT ATTEMPT — BUY WATCH' : 'SUPPORT RECLAIM ATTEMPT — BUY WATCH') :
                    p.breakoutStatus === 'BREAKOUT HOLDING' ? (breakoutZoneSide === 'RESISTANCE' ? 'RESISTANCE BREAKOUT HOLDING — BUY WATCH' : 'SUPPORT RECLAIM HOLDING — BUY WATCH') :
                    p.breakoutStatus === 'BREAKDOWN ATTEMPT' ? (breakoutZoneSide === 'SUPPORT' ? 'SUPPORT BREAKDOWN ATTEMPT — SELL WATCH' : 'RESISTANCE BREAKDOWN ATTEMPT — SELL WATCH') :
                    p.breakoutStatus === 'BREAKDOWN HOLDING' ? (breakoutZoneSide === 'SUPPORT' ? 'SUPPORT BREAKDOWN HOLDING — SELL WATCH' : 'RESISTANCE BREAKDOWN HOLDING — SELL WATCH') :
                    p.breakoutStatus === 'POTENTIAL FAKE BREAKOUT' ? (breakoutZoneSide === 'RESISTANCE' ? 'POTENTIAL RESISTANCE FAKEOUT — SELL WATCH' : 'POTENTIAL SUPPORT RECLAIM FAILURE — SELL WATCH') :
                    p.breakoutStatus === 'POTENTIAL FAKE BREAKDOWN' ? (breakoutZoneSide === 'SUPPORT' ? 'POTENTIAL SUPPORT BREAKDOWN FAILURE — BUY WATCH' : 'POTENTIAL RESISTANCE BREAKDOWN FAILURE — BUY WATCH') :
                    p.breakoutStatus === 'BEARISH FAKE BREAKOUT' ? (breakoutZoneSide === 'RESISTANCE' ? 'RESISTANCE FAKEOUT CONFIRMED — SELL' : 'SUPPORT RECLAIM FAILURE CONFIRMED — SELL') :
                    p.breakoutStatus === 'BULLISH FAKE BREAKDOWN' ? (breakoutZoneSide === 'SUPPORT' ? 'SUPPORT BREAKDOWN FAILURE CONFIRMED — BUY' : 'RESISTANCE BREAKDOWN FAILURE CONFIRMED — BUY') :
                    p.breakoutStatus === 'NO ACTIVE BREAKOUT' ? 'NO ACTIVE 4H ZONE BREAK' :
                    p.breakoutStatus ?? 'UNAVAILABLE';
                  const fmtPrice = (value: any) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value).toPrecision(7) : '—';
                  const fmtTarget = (target: any) => target ? <strong>{fmtPrice(target.price)}</strong> : '—';
                  const fmtRR = (target: any) => target && Number.isFinite(target.riskReward) ? `1:${Number(target.riskReward).toFixed(2)}` : '—';
                  const opportunity = p.status === 'ENTRY TRIGGERED';
                  const sell = p.direction === 'SELL';
                  const marketClass = String(overallMarketMSI.classification ?? 'INSUFFICIENT DATA').toUpperCase();
                  const marketIsBearish = marketClass.includes('BEARISH');
                  const marketIsBullish = marketClass.includes('BULLISH');
                  const hasDirectionalMarketMSI = marketIsBearish || marketIsBullish;
                  const isCountertrend = hasDirectionalMarketMSI &&
                    ((p.direction === 'BUY' && marketIsBearish) || (p.direction === 'SELL' && marketIsBullish));
                  const marketAlignmentLabel = !p.direction ? 'NO TRADE DIRECTION' :
                    !hasDirectionalMarketMSI ? 'NO CLEAR MSI ALIGNMENT' :
                    isCountertrend ? `COUNTERTREND ${p.direction}` : `MSI-ALIGNED ${p.direction}`;
                  const marketAlignmentDetail = !p.direction ? 'No directional setup to compare' :
                    !hasDirectionalMarketMSI ? `Overall MSI: ${marketClass}` :
                    isCountertrend
                      ? `Overall ${marketClass}; require stronger local confirmation. Do not automatically reverse this setup.`
                      : `Overall ${marketClass}; direction agrees with broader market sentiment.`;
                  return <tr key={s.symbol} className="border-t border-gray-700 hover:bg-gray-800/70">
                    <td className="p-2 font-semibold whitespace-nowrap">
                      <button type="button" onClick={() => toggleFavorite(s.symbol)}
                        aria-label={favorites.has(s.symbol) ? `Remove ${s.symbol} from favorites` : `Add ${s.symbol} to favorites`}
                        title={favorites.has(s.symbol) ? 'Remove from favorites' : 'Add to favorites'}
                        className={`mr-1 ${favorites.has(s.symbol) ? 'text-yellow-300' : 'text-gray-500 hover:text-yellow-300'}`}>
                        {favorites.has(s.symbol) ? '★' : '☆'}
                      </button><button type="button" onClick={() => openBinanceChart(s.symbol)} className="text-cyan-300 hover:text-cyan-200 hover:underline" title={`Open ${s.symbol} on Binance Futures`}>{s.symbol}</button>
                    </td>
                    <td className={`p-2 text-center font-bold ${sell ? 'text-red-400' : p.direction === 'BUY' ? 'text-green-400' : 'text-gray-400'}`}>{p.direction ?? '—'}</td>
                    <td className="p-2 text-center min-w-[190px]">
                      <div className={`font-bold ${isCountertrend ? 'text-amber-300' : hasDirectionalMarketMSI ? 'text-cyan-300' : 'text-gray-400'}`}>{marketAlignmentLabel}</div>
                      <div className="text-[10px] text-gray-500 whitespace-normal mt-1">{marketAlignmentDetail}</div>
                    </td>
                    <td className="p-2 text-center min-w-[190px]">
                      <div className={`font-semibold ${p.trendRegime === 'BULLISH' ? 'text-green-300' : p.trendRegime === 'BEARISH' ? 'text-red-300' : 'text-yellow-300'}`}>
                        {p.marketContext ?? (p.trendRegime ? `${p.trendRegime} 4H TREND` : '4H TREND UNAVAILABLE')}
                      </div>
                      <div className={`text-[10px] mt-1 whitespace-normal ${String(p.marketPhase ?? '').includes('CONTINUATION') ? 'text-cyan-300' : String(p.marketPhase ?? '').includes('REVERSAL') ? 'text-amber-300' : 'text-gray-400'}`}>
                        {p.marketPhase ?? 'UNCLASSIFIED'}
                      </div>
                      <div className="text-[10px] text-gray-500">EMA regime: {p.emaRegime ?? '—'}</div>
                    </td>
                    <td className="p-2 text-center">
                      <div className={`font-semibold ${s.fifteenMinuteTrendline?.side === 'RESISTANCE' ? 'text-red-300' : s.fifteenMinuteTrendline?.side === 'SUPPORT' ? 'text-green-300' : 'text-gray-400'}`}>{s.fifteenMinuteTrendline?.status ?? 'UNAVAILABLE'}</div>
                      {s.fifteenMinuteTrendline?.available && s.fifteenMinuteTrendline?.points >= 3 && <div className="text-[10px] text-gray-400">3 confirmed swings · line {fmtPrice(s.fifteenMinuteTrendline.linePrice)} · zone {fmtPrice(s.fifteenMinuteTrendline.zonePrice)}</div>}
                      {s.fifteenMinuteTrendline?.available && <div className="text-[10px] text-gray-500">RSI {Number.isFinite(s.fifteenMinuteTrendline.rsi14) ? Number(s.fifteenMinuteTrendline.rsi14).toFixed(1) : '—'} · Vol {Number.isFinite(s.fifteenMinuteTrendline.volumeRatio) ? `${Number(s.fifteenMinuteTrendline.volumeRatio).toFixed(2)}×` : '—'}</div>}
                      {s.fifteenMinuteTrendline?.reason && <div className="text-[10px] text-gray-500 max-w-[190px] whitespace-normal">{s.fifteenMinuteTrendline.reason}</div>}
                    </td>
                    <td className="p-2 text-center">
                      <div className={`font-semibold ${s.fifteenMinuteReversal?.direction === 'SELL' ? 'text-red-300' : s.fifteenMinuteReversal?.direction === 'BUY' ? 'text-green-300' : 'text-gray-400'}`}>{s.fifteenMinuteReversal?.status ?? 'UNAVAILABLE'}</div>
                      {s.fifteenMinuteReversal?.available && <>
                        <div className="text-[10px] text-gray-300">{s.fifteenMinuteReversal.pattern} · {s.fifteenMinuteReversal.zone}</div>
                        <div className="text-[10px] text-cyan-300">Formed {s.fifteenMinuteReversal.ageCandles ?? 0} candle(s) ago · {s.fifteenMinuteReversal.ageMinutes ?? 0} min · 2h scan</div>
                        <div className="text-[10px] text-gray-400">Score {s.fifteenMinuteReversal.score ?? '—'}/100 · RSI {Number.isFinite(s.fifteenMinuteReversal.rsi) ? Number(s.fifteenMinuteReversal.rsi).toFixed(1) : '—'} · Vol {Number.isFinite(s.fifteenMinuteReversal.volumeRatio) ? `${Number(s.fifteenMinuteReversal.volumeRatio).toFixed(2)}×` : '—'}</div>
                        <div className="text-[10px] text-gray-500 whitespace-normal">{(s.fifteenMinuteReversal.confirmations ?? []).join(' · ')}</div>
                      </>}
                      {s.fifteenMinuteReversal?.reason && <div className="text-[10px] text-gray-500 max-w-[190px] whitespace-normal">{s.fifteenMinuteReversal.reason}</div>}
                    </td>
                    <td className="p-2 text-center">
                      <div className={`font-semibold ${breakoutStatusLabel.includes('SELL') ? 'text-red-300' : breakoutStatusLabel.includes('BUY') ? 'text-green-300' : 'text-yellow-300'}`}>{breakoutStatusLabel}</div>
                      {p.breakoutZone && <div className="text-[10px] text-gray-300">{p.breakoutZone.side} ZONE · {fmtPrice(p.breakoutZone.low)}–{fmtPrice(p.breakoutZone.high)}</div>}
                      {p.breakoutStatus === 'NO ACTIVE BREAKOUT' && <div className="text-[10px] text-gray-500">No completed 15M candle has closed beyond a tracked 4H zone in the recent scan window.</div>}
                      {p.strategy && <div className="text-[10px] text-gray-400">{p.strategy}</div>}
                      {p.breakoutPrice != null && <div className="text-[10px] text-gray-500">Breakout close {fmtPrice(p.breakoutPrice)} · reclaim close {fmtPrice(p.reclaimPrice)}</div>}
                    </td>
                    <td className="p-2 text-right"><div className="font-semibold">{fmtPrice(p.triggerPrice ?? p.entry)}</div>
                      {p.setupClose != null && <div className="text-[10px] text-gray-500">15M close {fmtPrice(p.setupClose)}</div>}
                      {p.livePrice != null && <div className="text-[10px] text-gray-400">Live {fmtPrice(p.livePrice)}</div>}</td>
                    <td className="p-2 text-right text-red-300">{fmtPrice(p.stopLoss)}</td>
                    <td className="p-2 text-right text-emerald-300">{fmtTarget(p.targets?.[0])}</td>
                    <td className="p-2 text-right text-emerald-300">{fmtTarget(p.targets?.[1])}</td>
                    <td className="p-2 text-right text-emerald-300">{fmtTarget(p.targets?.[2])}</td>
                    <td className="p-2 text-center"><div>TP1 {fmtRR(p.targets?.[0])}</div><div>TP2 {fmtRR(p.targets?.[1])}</div><div>TP3 {fmtRR(p.targets?.[2])}</div></td>
                    <td className={`p-2 text-center ${opportunity ? 'text-emerald-300' : p.status === 'NO TRADE' || p.status === 'EXPIRED' ? 'text-red-300' : p.status === 'ENTRY TRIGGERED' ? 'text-emerald-300' : 'text-yellow-300'}`}>
                      <div className="font-bold">{p.status ?? 'WAIT'}</div>
                      {p.available && <div className="mt-1 text-[10px] leading-4 text-gray-400 whitespace-nowrap">
                        Score {Number.isFinite(p.qualityScore) ? `${p.qualityScore}/100` : '—'} · {p.trendRegime ?? '—'} (EMA {p.emaRegime ?? '—'}) · {p.setupType ?? '—'}<br />
                        Vol {p.volumeConfirmation ?? '—'} · RSI {p.rsiConfirmation ?? '—'} · Structure {p.structureQuality ?? '—'}
                      </div>}
                    </td>
                  </tr>;
                })}
              {zoneTradeRows.length === 0 && <tr><td colSpan={13} className="p-4 text-center text-gray-500">No matching symbols have a calculated Table 5 plan. Check the search/favorite filter or wait for a qualifying completed 15M setup.</td></tr>}
            </tbody>
          </table>
        <TablePagination page={zoneTradePage} setPage={setZoneTradePage} totalRows={zoneTradeRows.length} pageSize={TABLE_PAGE_SIZE} />
        </div>
      </>}
    </section>

    {/* Table 6 — closed 1D reversal candle scanner */}
    <section className="mt-6 border border-cyan-700/60 rounded-lg p-3 bg-gray-900/60">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div>
          <h2 className="text-lg font-bold text-cyan-300">Table 6 — 1D Closed Reversal Candles</h2>
          <p className="text-xs text-gray-400">Detects reversal patterns only on the latest fully closed Binance daily candle. Uses 1D RSI(14), EMA14/50/200, volume and wick context. Pattern evidence is not a confirmed trade signal.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={dailyReversalFilter} onChange={e => setDailyReversalFilter(e.target.value as any)} className="px-2 py-1.5 rounded border border-gray-700 bg-gray-800 text-xs text-gray-200">
            <option value="all">All directions</option><option value="bullish">Bullish only</option><option value="bearish">Bearish only</option>
          </select>
          <button type="button" onClick={() => setDailyReversalExpanded(v => !v)} aria-expanded={dailyReversalExpanded} className="px-3 py-1.5 rounded border border-cyan-700 bg-gray-800 text-cyan-300 hover:bg-gray-700">{dailyReversalExpanded ? 'Hide Table ▲' : 'Analyze / Show Table ▼'}</button>
        </div>
      </div>
      {dailyReversalExpanded && <>
        <p className="text-[11px] text-cyan-300 mb-2">On-demand daily analysis is enabled. Results populate progressively during the next scanner cycle using the daily candles already fetched by the main scanner.</p>
        <div className="flex flex-wrap gap-3 text-xs mb-2">
          <span className="text-green-300">Bullish: {dailyReversalRows.filter((s:any)=>s.dailyReversal.direction==='BULLISH').length}</span>
          <span className="text-red-300">Bearish: {dailyReversalRows.filter((s:any)=>s.dailyReversal.direction==='BEARISH').length}</span>
          <span className="text-yellow-300">Mixed: {dailyReversalRows.filter((s:any)=>s.dailyReversal.direction==='MIXED').length}</span>
        </div>
        <div className="overflow-auto max-h-[55vh]">
          <table className="w-full min-w-[1500px] text-xs border-collapse">
            <thead className="sticky top-0 bg-gray-800 text-cyan-300"><tr>
              <th className="p-2 text-left">Symbol</th><th className="p-2">1D Closed Pattern</th><th className="p-2">Direction</th><th className="p-2">Score / Status</th><th className="p-2">1D RSI(14)</th><th className="p-2">EMA14 / 50 / 200</th><th className="p-2">Volume</th><th className="p-2">Wick / Range</th><th className="p-2">4H Context</th><th className="p-2">15M Execution</th><th className="p-2">Daily Candle Close (PH)</th>
            </tr></thead>
            <tbody>
              {visibleDailyReversalRows.map((s:any) => { const d=s.dailyReversal; const mtf=s.multiTimeframeAlignment??{}; const four=mtf['4h']??{}; const fifteen=mtf['15m']??{}; const bull=d.direction==='BULLISH'; return <tr key={s.symbol} className="border-t border-gray-700 hover:bg-gray-800/70">
                <td className="p-2 font-semibold whitespace-nowrap"><button type="button" onClick={()=>toggleFavorite(s.symbol)} className={`mr-1 ${favorites.has(s.symbol)?'text-yellow-300':'text-gray-500 hover:text-yellow-300'}`}>{favorites.has(s.symbol)?'★':'☆'}</button><button type="button" onClick={() => openBinanceChart(s.symbol)} className="text-cyan-300 hover:text-cyan-200 hover:underline" title={`Open ${s.symbol} on Binance Futures`}>{s.symbol}</button></td>
                <td className="p-2 text-center font-semibold whitespace-normal">{d.pattern}</td>
                <td className={`p-2 text-center font-bold ${bull?'text-green-300':d.direction==='BEARISH'?'text-red-300':'text-yellow-300'}`}>{d.direction}</td>
                <td className="p-2 text-center"><div className="font-bold">{d.score ?? '—'}/100</div><div className="text-gray-400">{d.status}</div></td>
                <td className="p-2 text-right">{Number.isFinite(d.rsi14)?d.rsi14.toFixed(1):'—'}</td>
                <td className="p-2 text-right whitespace-nowrap"><div>{d.aboveEma14?'Above':'Below'} EMA14</div><div>{d.aboveEma50?'Above':'Below'} EMA50 · {d.aboveEma200?'Above':'Below'} EMA200</div></td>
                <td className="p-2 text-right">{Number.isFinite(d.volumeRatio)?`${d.volumeRatio.toFixed(2)}×`:'—'}</td>
                <td className="p-2 text-right">{Number.isFinite(d.wickRatio)?`${(d.wickRatio*100).toFixed(1)}%`:'—'}</td>
                <td className="p-2 text-center">{four.mainTrend ?? four.trend ?? (four.aligned===true?'ALIGNED':four.aligned===false?'NOT ALIGNED':'N/A')}<div className="text-gray-500">RSI {Number.isFinite(four.rsi14)?Number(four.rsi14).toFixed(1):'—'}</div></td>
                <td className="p-2 text-center">{fifteen.mainTrend ?? fifteen.trend ?? (fifteen.aligned===true?'ALIGNED':fifteen.aligned===false?'NOT ALIGNED':'N/A')}<div className="text-gray-500">Execution confirmation required</div></td>
                <td className="p-2 text-center whitespace-nowrap">{formatSignalExtremeTime(d.candleTime)}</td>
              </tr>; })}
              {dailyReversalRows.length===0 && <tr><td colSpan={11} className="p-4 text-center text-gray-500">No matching closed 1D reversal patterns in the scanned symbols. The current/forming daily candle is excluded.</td></tr>}
            </tbody>
          </table>
        <TablePagination page={dailyReversalPage} setPage={setDailyReversalPage} totalRows={dailyReversalRows.length} pageSize={TABLE_PAGE_SIZE} />
        </div>
      </>}
    </section>

    </div>                    
  );
}
  