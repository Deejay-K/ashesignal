-- Stage 60: remove stock calls completely (they were added in stage 57).
-- Safe to run more than once, and safe on a database where stage57.sql was never run.
-- Run it once in the Supabase SQL editor, after deploying stage 60.
--
-- What it does:
--   1. Deletes every stock call from the signals ledger, with its deliveries, outcomes, follow-ups and messages.
--      The ledger tables refuse deletes on purpose (append-only), so their guards are paused for this one
--      transaction and switched back on at the end. Crypto rows are not touched.
--   2. Puts the ledger checks back to Confirmed Trades and speculative alerts only.
--   3. Drops the stock screener table and the stock on/off switches.
--   4. Clears the stock entries from the shared cache.

begin;

do $$
begin
  if to_regclass('public.signals') is null then return; end if;

  alter table signal_deliveries disable trigger deliveries_append_only;
  alter table signal_outcomes disable trigger outcomes_append_only;
  alter table signal_issues disable trigger issues_append_only;
  alter table signals disable trigger signals_guard;
  if to_regclass('public.followup_messages') is not null then
    execute 'alter table followup_messages disable trigger followup_messages_append_only';
    execute 'delete from followup_messages where signal_id in (select id from signals where kind = ''stock'')';
    execute 'alter table followup_messages enable trigger followup_messages_append_only';
  end if;
  if to_regclass('public.signal_claims') is not null then
    execute 'delete from signal_claims where signal_id in (select id from signals where kind = ''stock'')';
  end if;
  delete from signal_followups where asset_key like 'stk:%' or signal_id in (select id from signals where kind = 'stock');
  delete from signal_deliveries where signal_id in (select id from signals where kind = 'stock');
  delete from signal_outcomes where signal_id in (select id from signals where kind = 'stock');
  delete from signal_issues where signal_id in (select id from signals where kind = 'stock');
  delete from signals where kind = 'stock';

  alter table signal_deliveries enable trigger deliveries_append_only;
  alter table signal_outcomes enable trigger outcomes_append_only;
  alter table signal_issues enable trigger issues_append_only;
  alter table signals enable trigger signals_guard;

  alter table signals drop constraint if exists signals_kind_check;
  alter table signals add constraint signals_kind_check check (kind in ('confirmed','speculative'));
  alter table signal_deliveries drop constraint if exists signal_deliveries_channel_check;
  alter table signal_deliveries add constraint signal_deliveries_channel_check check (channel in ('confirmed','speculative'));
end $$;

drop table if exists stock_metrics;
alter table telegram_users drop column if exists stock_alerts;
alter table telegram_chats drop column if exists stock_alerts;
delete from api_cache where key like 'stocks:%';

commit;
