import { getLatestScreenerScan } from "@/lib/actions/screener.actions";
import { getOptionalUserId } from "@/lib/actions/session";
import { isAdminUser } from "@/lib/actions/roles";
import ScreenerTable from "@/components/screener/ScreenerTable";
import ScanNowButton from "@/components/screener/ScanNowButton";
import RefreshUniverseButton from "@/components/screener/RefreshUniverseButton";
import AiTopPicksCard from "@/components/screener/AiTopPicksCard";

export const metadata = {
  title: "Screener — OpenStock",
  description:
    "US stocks ≥ $2B cap · MA stack with rising 200-day MA · RS ≥ 90 · within 15% of 52w high · strong accumulation · EPS/sales growth — refreshed every 30 minutes during market hours.",
};

// Session-dependent (requireUserId inside the scan actions) — never prerender.
export const dynamic = "force-dynamic";

export default async function ScreenerPage() {
  const scan = await getLatestScreenerScan();
  const userId = await getOptionalUserId();
  const isAdmin = userId ? await isAdminUser(userId) : false;

  return (
    <div className="min-h-screen bg-black text-gray-100 p-6 md:p-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between mb-8 gap-4">
        <div className="max-w-[50%]">
          <h1 className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-white to-gray-500">
            Stock Screener
          </h1>
          <p className="text-gray-500 mt-1">
            US stocks ≥ $2B cap · MA stack with rising 200-day MA · RS ≥ 90 · within 15%
            of 52w high · strong accumulation · EPS/sales growth — refreshed every 30
            minutes during market hours.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {isAdmin && <RefreshUniverseButton />}
          <ScanNowButton />
        </div>
      </div>

      <div className="mb-8">
        <AiTopPicksCard scanId={scan?._id ?? null} />
      </div>

      <ScreenerTable scan={scan} />
    </div>
  );
}
