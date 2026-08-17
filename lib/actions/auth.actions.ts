'use server';

import { auth } from "@/lib/better-auth/auth";
import { inngest } from "@/lib/inngest/client";
import { headers } from "next/headers";
import { assertRateLimit, RateLimitError } from "@/lib/rate-limit";
import { getClientIp } from "./session";

const SIGNUP_EMAIL_MAX = 5;
const SIGNUP_EMAIL_WINDOW_MS = 60 * 60 * 1000; // per email / hour
const SIGNUP_IP_MAX = 20;
const SIGNUP_IP_WINDOW_MS = 60 * 60 * 1000; // per IP / hour
const SIGNIN_EMAIL_MAX = 10;
const SIGNIN_EMAIL_WINDOW_MS = 5 * 60 * 1000;
const SIGNIN_IP_MAX = 30;
const SIGNIN_IP_WINDOW_MS = 5 * 60 * 1000;
const RESET_EMAIL_MAX = 5;
const RESET_EMAIL_WINDOW_MS = 15 * 60 * 1000;

async function enforceAuthLimits(opts: {
  scope: "signup" | "signin" | "reset";
  email: string;
}): Promise<void> {
  const ip = await getClientIp();
  const normalizedEmail = opts.email.trim().toLowerCase();

  if (opts.scope === "signup") {
    await assertRateLimit({
      bucket: `signup:email:${normalizedEmail}`,
      max: SIGNUP_EMAIL_MAX,
      windowMs: SIGNUP_EMAIL_WINDOW_MS,
    });
    await assertRateLimit({
      bucket: `signup:ip:${ip}`,
      max: SIGNUP_IP_MAX,
      windowMs: SIGNUP_IP_WINDOW_MS,
    });
  } else if (opts.scope === "signin") {
    await assertRateLimit({
      bucket: `signin:email:${normalizedEmail}`,
      max: SIGNIN_EMAIL_MAX,
      windowMs: SIGNIN_EMAIL_WINDOW_MS,
    });
    await assertRateLimit({
      bucket: `signin:ip:${ip}`,
      max: SIGNIN_IP_MAX,
      windowMs: SIGNIN_IP_WINDOW_MS,
    });
  } else {
    await assertRateLimit({
      bucket: `reset:email:${normalizedEmail}`,
      max: RESET_EMAIL_MAX,
      windowMs: RESET_EMAIL_WINDOW_MS,
    });
  }
}

export const signUpWithEmail = async ({ email, password, fullName, country, investmentGoals, riskTolerance, preferredIndustry }: SignUpFormData) => {
    try {
        await enforceAuthLimits({ scope: "signup", email });

        const response = await auth.api.signUpEmail({ body: { email, password, name: fullName } })

        if (response) {
            try {
                console.log('📤 Sending Inngest event: app/user.created for', email);
                await inngest.send({
                    name: 'app/user.created',
                    data: { email, name: fullName, country, investmentGoals, riskTolerance, preferredIndustry }
                });
                console.log('✅ Inngest event sent successfully');
            } catch (error) {
                console.error('❌ Failed to send Inngest event:', error);
                // Don't fail signup if email fails
            }
        }

        return { success: true, data: response }
    } catch (e) {
        if (e instanceof RateLimitError) {
            return { success: false, error: e.message }
        }
        console.log('Sign up failed', e)
        return { success: false, error: 'Sign up failed' }
    }
}

export const signInWithEmail = async ({ email, password }: SignInFormData) => {
    try {
        await enforceAuthLimits({ scope: "signin", email });

        const response = await auth.api.signInEmail({ body: { email, password } })

        // Update lastActiveAt
        if (response) {
            try {
                // Dynamic import or ensure path is correct
                const { connectToDatabase } = await import("@/database/mongoose");
                const mongoose = await connectToDatabase();
                const db = mongoose.connection.db;
                if (db) {
                    await db.collection('user').updateOne(
                        { email },
                        { $set: { lastActiveAt: new Date() } }
                    );
                }
            } catch (err) {
                console.error("Failed to update lastActiveAt", err);
            }
        }

        return { success: true, data: response }
    } catch (e) {
        if (e instanceof RateLimitError) {
            return { success: false, error: e.message }
        }
        console.log('Sign in failed', e)
        return { success: false, error: 'Sign in failed' }
    }
}

export const requestPasswordResetEmail = async ({ email }: { email: string }) => {
    if (!process.env.NODEMAILER_EMAIL || !process.env.NODEMAILER_PASSWORD) {
        return { success: false, error: 'Password reset email is not configured.' }
    }

    try {
        await enforceAuthLimits({ scope: "reset", email });

        const configuredBaseUrl = process.env.BETTER_AUTH_URL;
        const baseUrl = configuredBaseUrl || (
            process.env.NODE_ENV !== 'production' ? 'http://localhost:3000' : null
        );

        if (!baseUrl) {
            return {
                success: false,
                error: 'BETTER_AUTH_URL must be configured before password reset emails can be sent.',
            }
        }

        await auth.api.requestPasswordReset({
            body: {
                email,
                redirectTo: `${baseUrl}/reset-password`,
            },
        });

        return { success: true }
    } catch (e) {
        if (e instanceof RateLimitError) {
            return { success: false, error: e.message }
        }
        console.log('Password reset request failed', e)
        return { success: false, error: 'Unable to send password reset email.' }
    }
}

export const resetPasswordWithToken = async (
    { token, newPassword }: { token: string; newPassword: string }
) => {
    try {
        await auth.api.resetPassword({
            body: {
                token,
                newPassword,
            },
        });

        return { success: true }
    } catch (e) {
        console.log('Password reset failed', e)
        return { success: false, error: 'Reset link is invalid or expired.' }
    }
}

export const signOut = async () => {
    try {
        await auth.api.signOut({ headers: await headers() });
    } catch (e) {
        console.log('Sign out failed', e)
        return { success: false, error: 'Sign out failed' }
    }
}

