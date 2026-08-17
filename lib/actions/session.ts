import { auth } from "@/lib/better-auth/auth";
import { headers } from "next/headers";

/**
 * Resolve the authenticated user id from the request session.
 * Throws when there is no session — every mutating server action must
 * derive the acting user from the session, never from client-supplied args.
 */
export async function requireUserId(): Promise<string> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }
  return session.user.id;
}

/** Resolve the acting user id, or null when unauthenticated. */
export async function getOptionalUserId(): Promise<string | null> {
  const session = await auth.api.getSession({ headers: await headers() });
  return session?.user?.id ?? null;
}

/** Best-effort client IP from forwarding headers (may be empty behind proxies). */
export async function getClientIp(): Promise<string> {
  const h = await headers();
  const fwd = h.get("x-forwarded-for");
  const ip = fwd?.split(",")[0]?.trim();
  return ip || "unknown";
}
