// What's new. The newest entry is announced once to every member (inbox notification on the website, and a Telegram
// message to everyone with Telegram linked) by /api/cron/announce, and is shown on /whats-new and by /whatsnew in the bot.
// Plain sentences, hyphens only.

export interface Release { version: string; date: string; title: string; items: string[] }

export const RELEASES: Release[] = [
  {
    version: "59",
    date: "2026-12-02",
    title: "Past win rate on every call, and easier menus",
    items: [
      "Every Confirmed Trade and stock call in Telegram now shows how earlier signals in the same direction went: for example \"58% of past short signals on this 4h chart won (12 trades)\", plus how this app's real earlier calls on that coin ended (won, stopped, expired).",
      "When there are too few past signals to judge, the call says so instead of showing a misleading percentage.",
      "Coin cards on the website split the engine's record into longs and shorts too.",
      "New quick links under the menu on every page: Confirmed Trades, Stocks, Today's plan, Track record and My journal, one tap away.",
      "Menus are shorter: the calls come first, Track record leads the More menu, and rarely used pages (Engine performance, Simulator, Engine Lab, System status) are folded under Advanced.",
    ],
  },
  {
    version: "58",
    date: "2026-12-02",
    title: "Signals keep flowing even if the website is down",
    items: [
      "The engine that finds Confirmed Trades, stock calls and speculative setups, sends them to Telegram, follows them up and grades them now runs on its own machine, separate from the website.",
      "So if the website is ever down or slow, new calls, follow-ups (entry zone, TP1 to TP3, stop, cancelled), digests and the weekly recap still arrive in Telegram.",
      "The website itself is lighter and faster, because it no longer does the heavy scanning work every 5 minutes.",
    ],
  },
  {
    version: "57.2",
    date: "2026-11-30",
    title: "Live charts for stock calls",
    items: [
      "Every stock, ETF, commodity and currency contract now has its own live chart page, like a coin's setup page: candles, moving averages, support and resistance, patterns, and the call's entry zone, targets and stop drawn on it.",
      "Open it from any card on the Stocks page (tap the name or Live chart), or from the Live chart button under every stock call and follow-up in Telegram.",
      "The share card on stock calls now says \"stock call\".",
    ],
  },
  {
    version: "57",
    date: "2026-11-30",
    title: "Stock calls: stocks, ETFs, gold and oil",
    items: [
      "New Stocks section: calls on the stocks, ETFs, commodities and currencies Binance lists as futures (Binance Futures, TradFi tab), such as Tesla, NVIDIA, the S&P 500, gold, silver and oil. On the website under Trade, then Stocks & commodities.",
      "Same strict rules as Confirmed Trades, plus one more: new calls only while the real market is open, and none on a Friday afternoon, so a weekend gap cannot jump a fresh trade's stop.",
      "When crypto is choppy, the site and the bot say so and point you to the stock calls, where the cleaner setups usually are.",
      "In Telegram, stock calls are off by default. Send /stocks (or Alerts & list, then Stock calls) and tap Turn on. Groups can turn them on for the whole group the same way.",
      "Every stock call gets the same follow-ups (entry zone, TP1 to TP3, stop, cancelled), is graded in the weekly recap in its own block, and never mixes into the crypto track record.",
    ],
  },
  {
    version: "55",
    date: "2026-11-24",
    title: "Signal delivery repaired",
    items: [
      "Confirmed Trades are sent the moment the screener finds them again, in the same step, like before. If the signal log is ever unavailable, they still go out the original way instead of waiting.",
      "Speculative alerts: fixed a rule that blocked most pullback setups (their entry sits a few percent from the price by design). Now only signals whose move already ran, or that already reached TP1, are held back.",
      "Groups can now receive speculative alerts too: send /specalerts in the group and pick a preset. Off by default, and the group decides.",
      "The same speculative setup is not posted again within 6 hours.",
      "Admins get a Telegram alert if Confirmed Trades are found but none reach Telegram.",
    ],
  },
  {
    version: "54",
    date: "2026-11-22",
    title: "Health checks, follow-up tracking and your own alert settings",
    items: [
      "Follow-up messages (entry zone, TP1, TP2, TP3, stop, cancelled) now go to exactly the members who received the signal, and every one is logged.",
      "A watchdog warns the admins on Telegram if the worker stops or signals wait too long, and says so again when it recovers.",
      "The Status page shows the signal queue, what reached nobody in the last 24 hours, and any logged problems.",
      "Speculative alerts: pick your own limits on top of a preset (R:R, stop distance, setup score, alerts per day), your own coin list, and your time zone for quiet hours. All with buttons in /specalerts (or the Speculative alerts button on the signals screen).",
      "The dashboard and the Track record now show the same graded numbers as the weekly recap: what members actually received.",
      "Confidence is now called Setup score everywhere: how many checks lined up, out of 100. It is not a win chance.",
    ],
  },
  {
    version: "53",
    date: "2026-11-22",
    title: "Every signal is now tracked from start to finish",
    items: [
      "Confirmed Trades are queued before anything is sent, so a slow or interrupted run can no longer lose one.",
      "Every send is recorded per member: sent, skipped or filtered, each with the reason. Nothing is skipped silently.",
      "Telegram rate limits are respected and temporary failures retry on the next tick.",
      "The weekly recap now separates what members received (the headline) from what nobody received, and shows max drawdown and the longest losing streak.",
      "The Track record page now leads with the graded record of what members actually received. The engine's full log is kept below it.",
      "Speculative alerts (off by default): /specalerts lets you pick Conservative, Balanced or All. Each preset has fixed limits, and any signal a preset skips is logged with the reason.",
      "If a speculative alert never reaches its entry within 24 hours, everyone who got it is told it is cancelled.",
      "Partial exits are counted the way the plan is written: 30 percent at TP1, 30 percent at TP2, 40 percent at TP3, with the stop at break-even after TP1.",
      "Type /whatsnew in the bot at any time to see these notes.",
    ],
  },
];

export const LATEST = RELEASES[0];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Telegram HTML for one or more releases, newest first, always under 4096 characters. */
export function releaseHtml(list: Release | Release[] = LATEST): string {
  const rs = Array.isArray(list) ? list : [list];
  const part = (r: Release) => `✨ <b>AsheSignal update ${esc(r.version)}</b> (${esc(r.date)})\n<b>${esc(r.title)}</b>\n${r.items.map((i) => `• ${esc(i)}`).join("\n")}`;
  const foot = "\n\nFull notes on the website: What's new. In the bot: /whatsnew.";
  let body = "";
  for (const r of rs) {
    const next = body ? `${body}\n\n${part(r)}` : part(r);
    if (next.length + foot.length > 4000) { body += `\n\n(and ${rs.length - rs.indexOf(r)} earlier update${rs.length - rs.indexOf(r) === 1 ? "" : "s"} on the website)`; break; }
    body = next;
  }
  return body + foot;
}

/** Releases newer than the last one fully announced (all of them if none was). Newest first. */
export function unannounced(lastDone: string | null | undefined): Release[] {
  return RELEASES.filter((r) => lastDone == null || Number(r.version) > Number(lastDone));
}

/** Plain text for the inbox notification (newest release, plus a count of the others). */
export function releaseText(list: Release | Release[] = LATEST): string {
  const rs = Array.isArray(list) ? list : [list];
  const r = rs[0];
  return `${r.title}. ${r.items.slice(0, 2).join(" ")}${rs.length > 1 ? ` Plus ${rs.length - 1} more update${rs.length > 2 ? "s" : ""}: see What's new.` : ""}`;
}
