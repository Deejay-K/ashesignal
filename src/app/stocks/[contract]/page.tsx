import type { Metadata } from "next";
import StockChartView from "./StockChartView";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ contract: string }> }): Promise<Metadata> {
  const { contract } = await params;
  return { title: `${contract.toUpperCase().replace(/USDT$/, "")} stock chart · AsheSignal`, description: "Live chart with the engine's levels for a Binance stock, ETF, commodity or currency future. Manual trading only." };
}

/** Stage 57.2: the full page for one stock contract, the stock version of a coin's setup page. */
export default async function StockPage({ params, searchParams }: { params: Promise<{ contract: string }>; searchParams: Promise<{ tf?: string }> }) {
  const { contract } = await params;
  const { tf } = await searchParams;
  return <StockChartView contract={contract.toUpperCase()} initialTf={["1h", "4h", "1d"].includes(tf ?? "") ? tf! : "4h"} />;
}
