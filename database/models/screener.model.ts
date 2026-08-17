import { Schema, model, models, type Document, type Model } from "mongoose";

/** One screened symbol that qualified as an opportunity. */
export interface ScreenerHitData {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePercent: number;
  marketCap: number | null;
  rsRating: number | null; // IBD-style 1-99 relative strength
  stage2: boolean;
  gc20_50: boolean; // fresh 20/50 golden cross
  gc50_200: boolean; // fresh 50/200 golden cross
  gcRetest: boolean; // post-cross pullback to rising 50-day MA
  goldenCrossActive: boolean; // 50-day SMA currently above 200-day
  daysSinceCross: number | null;
  breakout: boolean;
  priorHigh: number | null;
  volumeConfirmed: boolean;
  volumeRatio: number | null;
  score: number;
  rsi14: number | null;
  sma50: number | null;
  sma200: number | null;
}

/** Plain (non-Document) shape of a scan run, returned to callers. */
export interface ScreenerScanData {
  _id: string;
  type: "intraday" | "manual";
  generatedAt: Date;
  scanned: number;
  hits: ScreenerHitData[];
}

/** Result of a completed scan (persisted or not yet persisted). */
export interface ScanResult {
  scanId: string;
  type: "intraday" | "manual";
  generatedAt: Date;
  scanned: number;
  hits: ScreenerHitData[];
}

export interface ScreenerScanDoc extends Document {
  type: "intraday" | "manual";
  generatedAt: Date;
  scanned: number;
  hits: ScreenerHitData[];
}

const ScreenerHitSchema = new Schema<ScreenerHitData>(
  {
    symbol: { type: String, required: true },
    name: { type: String, required: true },
    price: { type: Number, required: true },
    change: { type: Number, required: true },
    changePercent: { type: Number, required: true },
    marketCap: { type: Number, default: null },
    rsRating: { type: Number, default: null },
    stage2: { type: Boolean, required: true },
    gc20_50: { type: Boolean, required: true },
    gc50_200: { type: Boolean, required: true },
    gcRetest: { type: Boolean, required: true },
    goldenCrossActive: { type: Boolean, required: true },
    daysSinceCross: { type: Number, default: null },
    breakout: { type: Boolean, required: true },
    priorHigh: { type: Number, default: null },
    volumeConfirmed: { type: Boolean, required: true },
    volumeRatio: { type: Number, default: null },
    score: { type: Number, required: true },
    rsi14: { type: Number, default: null },
    sma50: { type: Number, default: null },
    sma200: { type: Number, default: null },
  },
  { _id: false },
);

const ScreenerScanSchema = new Schema<ScreenerScanDoc>(
  {
    type: { type: String, enum: ["intraday", "manual"], required: true },
    generatedAt: { type: Date, required: true, index: true },
    scanned: { type: Number, required: true },
    hits: { type: [ScreenerHitSchema], default: [] },
  },
  { timestamps: false },
);

// Keep only ~7 days of scan history
ScreenerScanSchema.index({ generatedAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 });

export const ScreenerScan: Model<ScreenerScanDoc> =
  (models?.ScreenerScan as Model<ScreenerScanDoc>) ||
  model<ScreenerScanDoc>("ScreenerScan", ScreenerScanSchema);
