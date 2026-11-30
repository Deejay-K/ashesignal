-- Stage 57: stock, ETF, commodity and currency calls (Binance TradFi futures).
-- Safe to run more than once. Run it once in the Supabase SQL editor before (or right after) deploying stage 57.

-- 1. What the stock screener sees, per contract and timeframe (the website's Stocks section reads this).
create table if not exists stock_metrics (
  asset_key text not null,               -- stk:TSLAUSDT
  timeframe text not null,
  binance_symbol text not null,          -- TSLAUSDT
  symbol text not null,                  -- TSLA, GOLD, ...
  name text,
  asset_class text not null default 'stock' check (asset_class in ('stock','etf','commodity','fx')),
  tab text not null default 'stocks' check (tab in ('stocks','commodities')),
  market text not null default 'us',
  source text,                           -- binance or yahoo: where the candles came from
  session_open boolean,
  session_label text,
  price numeric, change_24h_pct numeric, score numeric, outlook text, rsi numeric, trend text,
  category text not null default 'none' check (category in ('confirmed','watching','none')),
  category_since timestamptz,
  watch_reasons text[],
  detail jsonb,
  setup_side text, setup_kind text, setup_rr numeric, setup_confidence numeric,
  bt_n int, bt_winrate numeric,
  updated_at timestamptz not null default now(),
  primary key (asset_key, timeframe)
);
alter table stock_metrics enable row level security;
drop policy if exists "stock_metrics read" on stock_metrics;
create policy "stock_metrics read" on stock_metrics for select using (true);
create index if not exists stock_metrics_category_idx on stock_metrics (category, tab);

-- 2. Stock calls live in the same signals ledger as Confirmed Trades, with kind 'stock' and delivery channel 'stock'.
alter table signals drop constraint if exists signals_kind_check;
alter table signals add constraint signals_kind_check check (kind in ('confirmed','speculative','stock'));
alter table signal_deliveries drop constraint if exists signal_deliveries_channel_check;
alter table signal_deliveries add constraint signal_deliveries_channel_check check (channel in ('confirmed','speculative','stock'));

-- 3. The on/off switch, per member and per group. Off by default (empty also means off): nobody gets stock calls
--    until they turn them on.
alter table telegram_users add column if not exists stock_alerts boolean default false;
alter table telegram_chats add column if not exists stock_alerts boolean default false;

-- 4. Shared cache used for the stock data health and the live contract list (created by stage56.sql; repeated here
--    so this file also works on its own).
create table if not exists api_cache (key text primary key, value jsonb not null, fetched_at timestamptz not null default now());
alter table api_cache enable row level security;
