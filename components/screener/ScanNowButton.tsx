"use client";

import { useState } from "react";
import { RefreshCw, Loader2 } from "lucide-react";
import { runScreenerScan } from "@/lib/actions/screener.actions";
import { toast } from "sonner";

export default function ScanNowButton() {
  const [scanning, setScanning] = useState(false);

  const handleScan = async () => {
    if (scanning) return;
    setScanning(true);
    try {
      const result = await runScreenerScan();
      if (!result.success) {
        toast.error(result.error ?? "Scan failed");
        return;
      }
      toast.success(`Scan complete — ${result.hits?.length ?? 0} opportunities found`);
      window.location.reload();
    } catch (error) {
      console.error("Scan now failed:", error);
      toast.error("Scan failed. Please try again shortly.");
    } finally {
      setScanning(false);
    }
  };

  return (
    <button
      onClick={handleScan}
      disabled={scanning}
      className="flex shrink-0 items-center gap-2 rounded-lg border border-teal-600/50 bg-teal-500/10 px-4 py-2 text-sm font-medium text-teal-300 transition-all hover:border-teal-500 hover:bg-teal-500/20 disabled:opacity-50"
    >
      {scanning ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : (
        <RefreshCw className="h-4 w-4" />
      )}
      {scanning ? "Scanning universe…" : "Scan Now"}
    </button>
  );
}
