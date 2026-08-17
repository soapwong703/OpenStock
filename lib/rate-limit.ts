import { connectToDatabase } from "@/database/mongoose";
import { RateLimit } from "@/database/models/rate-limit.model";

export class RateLimitError extends Error {
  readonly status = 429;

  constructor(bucket: string) {
    super(`Rate limit exceeded for ${bucket}. Please try again later.`);
    this.name = "RateLimitError";
  }
}

/**
 * Fixed-window rate limiter backed by MongoDB.
 *
 * The first request in a window creates a document with `expireAt`; every
 * request atomically increments `count` via an upsert, so concurrent calls
 * cannot exceed `max`. The TTL index cleans the window up automatically.
 *
 * Throws `RateLimitError` when `max` is exceeded.
 */
export async function assertRateLimit(opts: {
  bucket: string;
  max: number;
  windowMs: number;
}): Promise<void> {
  await connectToDatabase();

  const now = new Date();
  const expireAt = new Date(now.getTime() + opts.windowMs);

  const doc = await RateLimit.findOneAndUpdate(
    { bucket: opts.bucket },
    {
      $inc: { count: 1 },
      $setOnInsert: { expireAt },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  if ((doc?.count ?? 0) > opts.max) {
    throw new RateLimitError(opts.bucket);
  }
}
