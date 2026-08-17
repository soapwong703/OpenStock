import { Schema, model, models, type Document, type Model } from "mongoose";

export interface IRateLimit extends Document {
  /** Unique bucket key, e.g. "signin:user@example.com" or "ai:followup:userId" */
  bucket: string;
  /** Number of requests observed in the current window */
  count: number;
  /** When the window closes; MongoDB TTL index deletes the doc afterwards */
  expireAt: Date;
}

const RateLimitSchema = new Schema<IRateLimit>(
  {
    bucket: { type: String, required: true, unique: true },
    count: { type: Number, required: true, default: 1 },
    expireAt: { type: Date, required: true },
  },
  { timestamps: false },
);

// Auto-delete windows once they close
RateLimitSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export const RateLimit: Model<IRateLimit> =
  (models?.RateLimit as Model<IRateLimit>) ||
  model<IRateLimit>("RateLimit", RateLimitSchema);
