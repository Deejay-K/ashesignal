// Stage 57 - the stocks, ETFs, commodities and currency pairs Binance lists as TradFi perpetual futures
// (USDT-margined, Binance Futures > TradFi tab). Calls name the Binance contract (for example TSLAUSDT); the chart data
// comes from Binance when the app can reach it, otherwise from the underlying market (see stocks/data.ts).
//
// The built-in list holds the contracts confirmed in Binance's listing announcements. When the app can reach Binance's
// futures API, the live list (every contract with contractType TRADIFI_PERPETUAL) replaces it automatically, and
// STOCK_EXTRA_SYMBOLS (comma separated, for example "MSFT,AMD") can add more by hand.

export type AssetClass = "stock" | "etf" | "commodity" | "fx";
export type Market = "us" | "hk" | "kr" | "commodity" | "fx";
/** The two tabs of the Stocks section: shares and funds, then commodities and currencies. */
export type StockTab = "stocks" | "commodities";

export interface Instrument {
  /** Binance contract, e.g. TSLAUSDT. */
  binance: string;
  /** Short ticker shown in messages, e.g. TSLA, GOLD. */
  ticker: string;
  name: string;
  cls: AssetClass;
  market: Market;
  /** Underlying symbol for the fallback chart source (Yahoo Finance), e.g. TSLA, GC=F, 0700.HK. null = no fallback. */
  yahoo: string | null;
}

const us = (t: string, name: string, cls: AssetClass = "stock"): Instrument => ({ binance: `${t}USDT`, ticker: t, name, cls, market: "us", yahoo: t });

export const BUILTIN: Instrument[] = [
  us("TSLA", "Tesla"), us("NVDA", "NVIDIA"), us("AAPL", "Apple"), us("META", "Meta Platforms"), us("GOOGL", "Alphabet"),
  us("AMZN", "Amazon"), us("MSTR", "Strategy"), us("COIN", "Coinbase"), us("CRCL", "Circle"), us("PLTR", "Palantir"),
  us("INTC", "Intel"), us("HOOD", "Robinhood"), us("SNPS", "Synopsys"), us("RDW", "Redwire"), us("CCJ", "Cameco"),
  us("ETN", "Eaton"), us("SMR", "NuScale Power"), us("OXY", "Occidental Petroleum"), us("AMGN", "Amgen"), us("PFE", "Pfizer"),
  us("MELI", "MercadoLibre"),
  us("SPY", "S&P 500 ETF", "etf"), us("QQQ", "Nasdaq 100 ETF", "etf"), us("TQQQ", "Nasdaq 100 3x ETF", "etf"),
  us("SOXL", "Semiconductors 3x ETF", "etf"), us("SOXX", "Semiconductor ETF", "etf"), us("IGV", "Software ETF", "etf"),
  us("ARTY", "AI and Tech ETF", "etf"), us("IBIT", "Bitcoin ETF", "etf"), us("MSTU", "MSTR 2x ETF", "etf"),
  us("EWZS", "Brazil Small-Cap ETF", "etf"), us("ZCSH", "Zcash ETF", "etf"),
  { binance: "TENCENTUSDT", ticker: "TENCENT", name: "Tencent (Hong Kong)", cls: "stock", market: "hk", yahoo: "0700.HK" },
  { binance: "SAMSUNGUSDT", ticker: "SAMSUNG", name: "Samsung Electronics (Korea)", cls: "stock", market: "kr", yahoo: "005930.KS" },
  { binance: "NAVERUSDT", ticker: "NAVER", name: "Naver (Korea)", cls: "stock", market: "kr", yahoo: "035420.KS" },
  { binance: "KODEX200USDT", ticker: "KODEX200", name: "KOSPI 200 ETF (Korea)", cls: "etf", market: "kr", yahoo: "069500.KS" },
  { binance: "XAUUSDT", ticker: "GOLD", name: "Gold", cls: "commodity", market: "commodity", yahoo: "GC=F" },
  { binance: "XAGUSDT", ticker: "SILVER", name: "Silver", cls: "commodity", market: "commodity", yahoo: "SI=F" },
  { binance: "XPTUSDT", ticker: "PLATINUM", name: "Platinum", cls: "commodity", market: "commodity", yahoo: "PL=F" },
  { binance: "XPDUSDT", ticker: "PALLADIUM", name: "Palladium", cls: "commodity", market: "commodity", yahoo: "PA=F" },
  { binance: "COPPERUSDT", ticker: "COPPER", name: "Copper", cls: "commodity", market: "commodity", yahoo: "HG=F" },
  { binance: "CLUSDT", ticker: "WTI OIL", name: "WTI crude oil", cls: "commodity", market: "commodity", yahoo: "CL=F" },
  { binance: "BZUSDT", ticker: "BRENT", name: "Brent crude oil", cls: "commodity", market: "commodity", yahoo: "BZ=F" },
  { binance: "NATGASUSDT", ticker: "NATGAS", name: "Natural gas", cls: "commodity", market: "commodity", yahoo: "NG=F" },
  { binance: "USDBRLUSDT", ticker: "USD/BRL", name: "US dollar vs Brazilian real", cls: "fx", market: "fx", yahoo: "BRL=X" },
];

/** Known non-US and commodity contracts, so a contract from the live Binance list gets the right market and chart. */
const KNOWN = new Map(BUILTIN.map((i) => [i.binance, i]));
/** Pre-IPO contracts (OpenAI, Anthropic, ...) have no public chart before listing: no calls for them. */
const PRE_IPO = /^(OPENAI|ANTHROPIC|SPACEX|CXMT|STRIPE|DATABRICKS|XAI)USDT$/;
const ETF_HINT = /^(SPY|QQQ|TQQQ|SQQQ|SOXL|SOXS|SOXX|IGV|ARTY|IBIT|MSTU|MSTZ|EWZS|EWZ|EWJ|EWT|IWM|ZCSH|GLD|SLV|USO|TLT|DIA|XLE|XLF|XLK|ARKK|BITO|ETHA|FBTC)$/;

/** Turn a contract from Binance's live list into an Instrument; null when it cannot be charted (pre-IPO, quanto copy). */
export function fromBinance(symbol: string, baseAsset?: string): Instrument | null {
  const sym = symbol.toUpperCase();
  if (KNOWN.has(sym)) return KNOWN.get(sym)!;
  if (!sym.endsWith("USDT") || PRE_IPO.test(sym)) return null;
  if (/^HK\d{4}USDT$/.test(sym)) return null; // quanto copy of a Hong Kong share that is already listed by name
  const t = (baseAsset && baseAsset.toUpperCase() !== "USDT" ? baseAsset.toUpperCase() : sym.slice(0, -4));
  if (!/^[A-Z]{1,6}$/.test(t)) return null; // unknown non-US naming: skip rather than chart the wrong thing
  return us(t, t, ETF_HINT.test(t) ? "etf" : "stock");
}

/** Extra US tickers the owner adds by hand (STOCK_EXTRA_SYMBOLS="MSFT,AMD"). */
export function extraFromEnv(raw = process.env.STOCK_EXTRA_SYMBOLS ?? ""): Instrument[] {
  return raw.split(",").map((s) => s.trim().toUpperCase().replace(/USDT$/, "")).filter((s) => /^[A-Z]{1,6}$/.test(s)).map((t) => KNOWN.get(`${t}USDT`) ?? us(t, t, ETF_HINT.test(t) ? "etf" : "stock"));
}

export const tabOf = (i: Pick<Instrument, "cls">): StockTab => (i.cls === "commodity" || i.cls === "fx" ? "commodities" : "stocks");
export const assetKey = (binance: string) => `stk:${binance}`;
export const signalId = (binance: string) => `stock:${binance}`;
export const isStockKey = (k: string | null | undefined) => !!k && (k.startsWith("stk:") || k.startsWith("stock:"));
export const binanceOf = (k: string) => k.replace(/^(stk|stock):/, "");
export const CLASS_LABEL: Record<AssetClass, string> = { stock: "Stock", etf: "ETF", commodity: "Commodity", fx: "Currency" };

// ---------- Market hours ----------
// Binance's contracts trade 24/7, but the real market behind them does not. Outside its hours the contract price is
// driven by Binance's own order book and can jump when the market reopens (a weekend gap can pass a stop). So new calls
// only go out while the underlying market is open. Exchange holidays are not modelled; the data simply has no candles then.

export interface Session { open: boolean; label: string; /** True when a new call would sit through a weekend or overnight close soon. */ closingSoon: boolean }

function local(now: number, tz: string): { wd: number; min: number } {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(now));
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { wd, min: Number(get("hour")) * 60 + Number(get("minute")) };
}
const hm = (h: number, m = 0) => h * 60 + m;

export function sessionOf(market: Market, now = Date.now()): Session {
  if (market === "us") {
    const { wd, min } = local(now, "America/New_York");
    const weekday = wd >= 1 && wd <= 5;
    const regular = weekday && min >= hm(9, 30) && min < hm(16);
    // No new US calls on Friday afternoon: they would be held through the weekend, when the price can gap.
    return { open: regular, label: regular ? "US market open" : weekday && min >= hm(4) && min < hm(20) ? "US pre-market or after-hours" : "US market closed", closingSoon: wd === 5 && min >= hm(14) };
  }
  if (market === "commodity" || market === "fx") {
    // CME Globex hours: Sunday 18:00 to Friday 17:00 New York time, with a daily pause from 17:00 to 18:00.
    const { wd, min } = local(now, "America/New_York");
    const open = (wd === 0 && min >= hm(18)) || (wd >= 1 && wd <= 4 && !(min >= hm(17) && min < hm(18))) || (wd === 5 && min < hm(17));
    return { open, label: open ? "Futures market open" : "Futures market closed", closingSoon: wd === 5 && min >= hm(12) };
  }
  if (market === "hk") {
    const { wd, min } = local(now, "Asia/Hong_Kong");
    const open = wd >= 1 && wd <= 5 && ((min >= hm(9, 30) && min < hm(12)) || (min >= hm(13) && min < hm(16)));
    return { open, label: open ? "Hong Kong market open" : "Hong Kong market closed", closingSoon: wd === 5 && min >= hm(13) };
  }
  const { wd, min } = local(now, "Asia/Seoul");
  const open = wd >= 1 && wd <= 5 && min >= hm(9) && min < hm(15, 20);
  return { open, label: open ? "Korea market open" : "Korea market closed", closingSoon: wd === 5 && min >= hm(12) };
}
