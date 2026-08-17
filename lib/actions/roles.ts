import { connectToDatabase } from "@/database/mongoose";
import { assertRateLimit } from "@/lib/rate-limit";
import mongoose from "mongoose";

/**
 * Role-based access helpers. Admin users bypass AI rate limits.
 * Admin status lives on the Better Auth `user` doc as `role: "admin"`.
 */
export async function isAdminUser(userId: string): Promise<boolean> {
  if (!userId) return false;
  try {
    const mongooseConn = await connectToDatabase();
    const db = mongooseConn.connection.db;
    if (!db) return false;

    // Some user docs carry a string `id` (Better Auth), others only `_id`
    // (stored as an ObjectId — querying it with a string never matches).
    const clauses: Record<string, unknown>[] = [{ id: userId }];
    if (mongoose.isValidObjectId(userId)) {
      clauses.push({ _id: new mongoose.Types.ObjectId(userId) });
    }

    const user = await db
      .collection("user")
      .findOne({ $or: clauses }, { projection: { role: 1 } });
    return user?.role === "admin";
  } catch (error) {
    console.error("isAdminUser check failed:", error);
    return false;
  }
}

/** Rate limit that admins bypass entirely. */
export async function assertRateLimitUnlessAdmin(
  userId: string,
  opts: { bucket: string; max: number; windowMs: number },
): Promise<void> {
  if (await isAdminUser(userId)) return;
  await assertRateLimit(opts);
}
