import { Schema, model, models, type Document, type Model } from "mongoose";

export type UniverseRefreshStatus = "queued" | "running" | "completed" | "failed";

export interface UniverseRefreshResult {
  processed: number;
  gated: number;
  barsWarmed: number;
  cursorIndex: number;
  total: number;
  /** Chunks processed so far in this pass (0 = pass complete). */
  chunksCompleted: number;
  /** Expected chunks for a full pass over the listing (ceil(total / chunk size)). */
  totalChunks: number;
}

/** Single-doc record of the async universe refresh job. */
export interface UniverseRefreshDoc extends Document {
  key: string; // "status" — exactly one document
  status: UniverseRefreshStatus;
  requestedBy: string | null;
  requestedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  /** Last time the job's state/result changed — the refresh's update time. */
  lastUpdatedAt: Date;
  result: UniverseRefreshResult | null;
  error: string | null;
}

/** Plain shape returned to callers (status polling). */
export interface UniverseRefreshData {
  status: UniverseRefreshStatus;
  requestedBy: string | null;
  requestedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  lastUpdatedAt: Date;
  result: UniverseRefreshResult | null;
  error: string | null;
}

const UniverseRefreshResultSchema = new Schema<UniverseRefreshResult>(
  {
    processed: { type: Number, required: true },
    gated: { type: Number, required: true },
    barsWarmed: { type: Number, required: true },
    cursorIndex: { type: Number, required: true },
    total: { type: Number, required: true },
    chunksCompleted: { type: Number, required: true },
    totalChunks: { type: Number, required: true },
  },
  { _id: false },
);

const UniverseRefreshSchema = new Schema<UniverseRefreshDoc>(
  {
    key: { type: String, required: true, unique: true },
    status: { type: String, enum: ["queued", "running", "completed", "failed"], required: true },
    requestedBy: { type: String, default: null },
    requestedAt: { type: Date, required: true },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    lastUpdatedAt: { type: Date, required: true },
    result: { type: UniverseRefreshResultSchema, default: null },
    error: { type: String, default: null },
  },
  { timestamps: false },
);

export const UniverseRefresh: Model<UniverseRefreshDoc> =
  (models?.UniverseRefresh as Model<UniverseRefreshDoc>) ||
  model<UniverseRefreshDoc>("UniverseRefresh", UniverseRefreshSchema);
