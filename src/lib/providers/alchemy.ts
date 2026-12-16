// Alchemy: EVM wallet balances, token metadata and transfers. Free tier: 300M CU/month.
// One key works for every supported network. https://dashboard.alchemy.com

import { fetchJson } from "@/lib/fetch";

export const ALCHEMY_NETWORKS: Record<string, { sub: string; native: { symbol: string; coingeckoId: string; decimals: number }; cgPlatform: string }> = {
  ethereum: { sub: "eth-mainnet", native: { symbol: "ETH", coingeckoId: "ethereum", decimals: 18 }, cgPlatform: "ethereum" },
  base: { sub: "base-mainnet", native: { symbol: "ETH", coingeckoId: "ethereum", decimals: 18 }, cgPlatform: "base" },
  polygon: { sub: "polygon-mainnet", native: { symbol: "POL", coingeckoId: "polygon-ecosystem-token", decimals: 18 }, cgPlatform: "polygon-pos" },
  arbitrum: { sub: "arb-mainnet", native: { symbol: "ETH", coingeckoId: "ethereum", decimals: 18 }, cgPlatform: "arbitrum-one" },
  optimism: { sub: "opt-mainnet", native: { symbol: "ETH", coingeckoId: "ethereum", decimals: 18 }, cgPlatform: "optimistic-ethereum" },
  bsc: { sub: "bnb-mainnet", native: { symbol: "BNB", coingeckoId: "binancecoin", decimals: 18 }, cgPlatform: "binance-smart-chain" },
};

const KEY = () => process.env.ALCHEMY_API_KEY;
export const ALCHEMY_ENABLED = () => Boolean(KEY());

// Stage 60.2: Alchemy's free plan limits requests per second. Reading one wallet used to send up to 60 token lookups
// at once, which hit that limit, and every lookup that failed was silently left out of the holdings. Now requests are
// paced (at most 3 at a time, one start every 80 ms, about 12 a second), and a "too many requests" answer pauses ALL
// queued requests for a moment (1 s, 2 s, 4 s...) before the failed one is retried, up to 6 times.
const MAX_PARALLEL = 3;
const GAP_MS = 80;
let active = 0;
let nextStart = 0;
let pauseUntil = 0;
const waiting: (() => void)[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_PARALLEL) await new Promise<void>((r) => waiting.push(r));
  active++;
  try {
    const at = Math.max(Date.now(), nextStart, pauseUntil);
    nextStart = at + GAP_MS;
    if (at > Date.now()) await sleep(at - Date.now());
    return await fn();
  } finally { active--; waiting.shift()?.(); }
}
const isRateLimit = (status: number, j: { error?: { code?: number; message?: string } } | null) =>
  status === 429 || j?.error?.code === 429 || /rate limit|throughput|compute units/i.test(j?.error?.message ?? "");

/** One Alchemy JSON-RPC call through the shared limiter, with retries on rate limits. Also used by the whale scan. */
export async function alchemyRpc<T>(chain: string, method: string, params: unknown[], ttl = 30_000): Promise<T> {
  const net = ALCHEMY_NETWORKS[chain];
  if (!net) throw new Error(`alchemy: unsupported chain ${chain}`);
  const url = `https://${net.sub}.g.alchemy.com/v2/${KEY()}`;
  const body = { jsonrpc: "2.0", id: 1, method, params };
  const key = url + JSON.stringify(body);
  const hit = postCache.get(key);
  if (hit && hit.exp > Date.now()) return hit.v as T;
  for (let attempt = 0; ; attempt++) {
    const { status, j } = await slot(async () => {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
      const j = (await res.json().catch(() => null)) as { result?: T; error?: { code?: number; message: string } } | null;
      return { status: res.status, j };
    });
    if (isRateLimit(status, j) && attempt < 6) { pauseUntil = Math.max(pauseUntil, Date.now() + 1000 * 2 ** Math.min(attempt, 3)); continue; }
    if (status < 200 || status >= 300) throw new Error(`alchemy HTTP ${status}`);
    if (j?.error) throw new Error(`alchemy ${method}: ${j.error.message}`);
    postCache.set(key, { v: j?.result, exp: Date.now() + ttl });
    return j?.result as T;
  }
}
const rpc = alchemyRpc;

const postCache = new Map<string, { v: unknown; exp: number }>();
void fetchJson;

export interface EvmHolding {
  chain: string;
  address: string | null; // null = native coin
  symbol: string;
  name: string;
  decimals: number;
  amount: number;
  logo?: string;
}

export async function getEvmHoldings(chain: string, wallet: string): Promise<EvmHolding[]> {
  const net = ALCHEMY_NETWORKS[chain];
  const out: EvmHolding[] = [];
  const nativeHex = await rpc<string>(chain, "eth_getBalance", [wallet, "latest"]);
  const native = parseInt(nativeHex, 16) / 10 ** net.native.decimals;
  if (native > 0) out.push({ chain, address: null, symbol: net.native.symbol, name: net.native.symbol, decimals: net.native.decimals, amount: native });

  const bal = await rpc<{ tokenBalances: { contractAddress: string; tokenBalance: string | null }[] }>(chain, "alchemy_getTokenBalances", [wallet, "erc20"]);
  const nonZero = bal.tokenBalances.filter((t) => t.tokenBalance && t.tokenBalance !== "0x0" && parseInt(t.tokenBalance, 16) > 0).slice(0, 60);
  const metas = await Promise.all(nonZero.map((t) => rpc<{ symbol: string | null; name: string | null; decimals: number | null; logo: string | null }>(chain, "alchemy_getTokenMetadata", [t.contractAddress], 86_400_000).catch(() => null)));
  nonZero.forEach((t, i) => {
    const m = metas[i];
    if (!m || m.decimals == null || !m.symbol) return; // spam / unknown tokens
    const amount = parseInt(t.tokenBalance!, 16) / 10 ** m.decimals;
    if (amount <= 0) return;
    out.push({ chain, address: t.contractAddress.toLowerCase(), symbol: m.symbol, name: m.name ?? m.symbol, decimals: m.decimals, amount, logo: m.logo ?? undefined });
  });
  return out;
}

export interface EvmTransfer {
  hash: string;
  chain: string;
  timestamp: string | null;
  from: string;
  to: string;
  direction: "in" | "out";
  asset: string;
  value: number | null;
  category: string;
}

export async function getEvmTransfers(chain: string, wallet: string, limit = 50): Promise<EvmTransfer[]> {
  const base = { fromBlock: "0x0", toBlock: "latest", category: ["external", "erc20"], withMetadata: true, excludeZeroValue: true, maxCount: `0x${limit.toString(16)}`, order: "desc" };
  const [outR, inR] = await Promise.all([
    rpc<{ transfers: any[] }>(chain, "alchemy_getAssetTransfers", [{ ...base, fromAddress: wallet }], 60_000).catch(() => ({ transfers: [] })), // eslint-disable-line @typescript-eslint/no-explicit-any
    rpc<{ transfers: any[] }>(chain, "alchemy_getAssetTransfers", [{ ...base, toAddress: wallet }], 60_000).catch(() => ({ transfers: [] })), // eslint-disable-line @typescript-eslint/no-explicit-any
  ]);
  const w = wallet.toLowerCase();
  const all = [...outR.transfers, ...inR.transfers].map((t) => ({
    hash: t.hash,
    chain,
    timestamp: t.metadata?.blockTimestamp ?? null,
    from: t.from,
    to: t.to,
    direction: (t.from?.toLowerCase() === w ? "out" : "in") as "in" | "out",
    asset: t.asset ?? "?",
    value: t.value ?? null,
    category: t.category,
  }));
  const seen = new Set<string>();
  return all.filter((t) => { const k = t.hash + t.asset + t.direction; if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => (b.timestamp ?? "").localeCompare(a.timestamp ?? "")).slice(0, limit);
}
