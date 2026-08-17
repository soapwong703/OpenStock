import { getLatestScreenerScan } from "@/lib/actions/screener.actions";
import ScreenerTable from "@/components/screener/ScreenerTable";
import ScanNowButton from "@/components/screener/ScanNowButton";
import AiTopPicksCard from "@/components/screener/AiTopPicksCard";

export const metadata = {
  title: "Screener — OpenStock",
  description:
    "Stage 2 uptrends, golden crosses and breakout opportunities, refreshed every 30 minutes during market hours.",
};

// Session-dependent (requireUserId inside the scan actions) — never prerender.
export const dynamic = "force-dynamic";

export default async function ScreenerPage() {
  const scan = await getLatestScreenerScan();

  return (
    <div className="min-h-screen bg-black text-gray-100 p-6 md:p-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between mb-8 gap-4">
        <div>
          <h1 className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-white to-gray-500">
            Stock Screener
          </h1>
          <p className="text-gray-500 mt-1">
            Full US market — Stage 2 uptrends, golden crosses &amp; breakouts across
            every stock above $10B market cap, refreshed every 30 minutes during market hours.
          </p>
        </div>
        <ScanNowButton />
      </div>

      <div className="mb-8">
        <AiTopPicksCard scanId={scan?._id ?? null} />
      </div>

      <ScreenerTable scan={scan} />
    </div>
  );
}
