// What's new. The newest entry is announced once to every member (inbox notification on the website, and a Telegram
// message to everyone with Telegram linked) by /api/cron/announce, and is shown on /whats-new and by /whatsnew in the bot.
// Plain sentences, hyphens only.

export interface Release { version: string; date: string; title: string; items: string[] }

export const RELEASES: Release[] = [
  {
    version: "62",
    date: "2026-12-22",
    title: "New Retro 95 theme, and every theme redesigned",
    items: [
      "New theme: Retro 95. Teal desktop, grey bevelled windows, navy title bars and a taskbar, in the style of Windows 95. The minimize button on each window works.",
      "All six older themes were rebuilt so things stop blending together: the page, header bars, cards, card titles and inner boxes are now clearly different layers.",
      "Each theme has its own shape too: Terminal has outlined console boxes, Trader has solid amber title bars and green gains, Midnight is soft glass, Ember has glowing edges, Paper looks like white sheets on a desk.",
      "Small grey text is brighter and easier to read in every theme.",
      "The theme picker on the Account page shows a small live preview of each theme.",
      "Fixed: checkboxes now sit right next to their label.",
      "Fixed: the PNG button on price charts did nothing. It now saves the chart as an image, with the coin name on it.",
    ],
  },
  {
    version: "61",
    date: "2026-12-22",
    title: "New rules for Confirmed Trades, tested on five years of real prices",
    items: [
      "We ran the old rules over real prices of 10 major coins since 2022. They won only about a third of the time, because the stops sat too close and 1h calls lost money after fees. So the rules changed.",
      "Confirmed Trades now follow strong 4h and 1d moves in the direction of the long-term trend, with a wider stop and closer first target. In the test about 57% of trades won. The average gain per trade is small, so keep your size small too.",
      "1h setups are no longer sent as Confirmed. Expect fewer calls. They still show up as speculative ideas.",
      "Calls are judged on finished candles only, so a call can no longer appear because of a spike that disappears before the candle closes. The same coin is not called again right after a call ends.",
      "Results are graded more strictly: from the first price you could really get, not the middle of the entry zone.",
      "The pre-trade check now shows what your exchange's fees cost on that trade. At high fees they can eat the whole edge.",
      "Track record shows results week by week, longs and shorts apart. The Engine Lab page is readable on phones.",
    ],
  },
  {
    version: "60",
    date: "2026-12-15",
    title: "Smarter engine rules, tested before they go live",
    items: [
      "New rules the engine can use: failed breakouts and liquidity sweeps, breakout then retest entries, trading the edges of a range, calls that go with the trend, and a simpler trend read from the 50 EMA only.",
      "BTC becomes a risk dial instead of an on/off switch: each coin's own chart picks the side, and a call against BTC needs a stronger setup and comes with half the usual leverage. A sharp BTC drop still pauses new longs.",
      "None of this changes your calls blindly. The Engine Lab backtests every rule on the top 40 coins first, and switches on only the single best one that clearly improves results, at most one change every 2 days. You can follow it on the Engine Lab page.",
      "Stock calls are removed. AsheSignal is crypto only again.",
    ],
  },
  {
    version: "59",
    date: "2026-12-02",
    title: "Past win rate on every call, and easier menus",
    items: [
      "Every Confirmed Trade in Telegram now shows how earlier signals in the same direction went: for example \"58% of past short signals on this 4h chart won (12 trades)\", plus how this app's real earlier calls on that coin ended (won, stopped, expired).",
      "When there are too few past signals to judge, the call says so instead of showing a misleading percentage.",
      "Coin cards on the website split the engine's record into longs and shorts too.",
      "New quick links under the menu on every page: Confirmed Trades, Today's plan, Track record and My journal, one tap away.",
      "Menus are shorter: the calls come first, Track record leads the More menu, and rarely used pages (Engine performance, Simulator, Engine Lab, System status) are folded under Advanced.",
    ],
  },
  {
    version: "58",
    date: "2026-12-02",
    title: "Signals keep flowing even if the website is down",
    items: [
      "The engine that finds Confirmed Trades and speculative setups, sends them to Telegram, follows them up and grades them now runs on its own machine, separate from the website.",
      "So if the website is ever down or slow, new calls, follow-ups (entry zone, TP1 to TP3, stop, cancelled), digests and the weekly recap still arrive in Telegram.",
      "The website itself is lighter and faster, because it no longer does the heavy scanning work every 5 minutes.",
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
