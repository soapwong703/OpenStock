import { inngest } from "@/lib/inngest/client";
import { NEWS_SUMMARY_EMAIL_PROMPT, PERSONALIZED_WELCOME_EMAIL_PROMPT } from "@/lib/inngest/prompts";
import { sendWelcomeEmail, sendAlertTriggeredEmail, sendReengagementEmail, sanitizeHtmlForEmail } from "@/lib/nodemailer";
import { getAllUsersForNewsEmail } from "@/lib/actions/user.actions";
import { getWatchlistSymbolsByEmail } from "@/lib/actions/watchlist.actions";
import { getNews } from "@/lib/actions/finnhub.actions";
import { getFormattedTodayDate } from "@/lib/utils";
import { callAIProviderWithFallback } from "@/lib/ai-provider";
import type { AlertData } from "@/database/models/alert.model";
import type { ScanResult } from "@/database/models/screener.model";
import type { UniverseRefreshResult } from "@/lib/market/universe";

function getAppBaseUrl(): string {
    return process.env.BETTER_AUTH_URL || "http://localhost:3000";
}

/** Resolve a user's email + name from the Better Auth `user` collection. */
async function getUserContact(userId: string): Promise<{ email: string; name?: string } | null> {
    try {
        const { connectToDatabase } = await import("@/database/mongoose");
        const mongoose = await connectToDatabase();
        const db = mongoose.connection.db;
        if (!db) return null;

        const user = await db
            .collection("user")
            .findOne<{ email?: string; name?: string }>(
                { id: userId }, // Better Auth stores a string `id` on user docs
                { projection: { email: 1, name: 1, _id: 1 } },
            );
        if (!user?.email) return null;
        return { email: user.email, name: user.name };
    } catch (error) {
        console.error(`Failed to resolve contact for user ${userId}:`, error);
        return null;
    }
}

export const sendSignUpEmail = inngest.createFunction(
    { id: 'sign-up-email' },
    [{ event: 'app/user.created' }],
    async ({ event, step }) => {
        const userProfile = `
            - Country: ${event.data.country}
            - Investment goals: ${event.data.investmentGoals}
            - Risk tolerance: ${event.data.riskTolerance}
            - Preferred industry: ${event.data.preferredIndustry}
        `

        const prompt = PERSONALIZED_WELCOME_EMAIL_PROMPT.replace('{{userProfile}}', userProfile)


        const introText = await step.run('generate-welcome-intro', async () => {
            try {
                return await callAIProviderWithFallback(prompt);
            } catch (error) {
                console.error("⚠️ All AI providers failed for welcome email", error);
                return 'Thanks for joining Openstock. You now have the tools to track markets and make smarter moves.';
            }
        });

        await step.run('send-welcome-email', async () => {
            try {

                const { data: { email, name } } = event;
                // introText is already a plain string from the AI provider

                console.log(`📧 Attempting to send welcome email to: ${email}`);
                const result = await sendWelcomeEmail({ email, name, intro: introText });
                console.log(`✅ Welcome email sent successfully to: ${email}`);
                return result;
            } catch (error) {
                console.error('❌ Error sending welcome email:', error);
                throw error;
            }
        })

        return {
            success: true,
            message: 'Welcome email sent successfully'
        }
    }
)

// Rename to Weekly
export const sendWeeklyNewsSummary = inngest.createFunction(
    { id: 'weekly-news-summary' },
    [{ event: 'app/send.weekly.news' }, { cron: '0 9 * * 1' }], // Every Monday at 9AM
    async ({ step }) => {
        // Step 1: Fetch General Market News
        const articles = await step.run('fetch-general-news', async () => {
            const news = await getNews();
            // Ideally getNews would accept range, but getting latest 10 is good for summary
            return (news || []).slice(0, 10);
        });

        if (!articles || articles.length === 0) {
            return { message: 'No news available to summarize.' };
        }

        // Doing AI step outside 'run' to use Inngest AI wrapper features properly
        const prompt = NEWS_SUMMARY_EMAIL_PROMPT.replace('{{newsData}}', JSON.stringify(articles, null, 2))
            .replace('daily', 'weekly')
            .replace('Daily', 'Weekly');


        const summaryText = await step.run('generate-news-summary', async () => {
            try {
                return await callAIProviderWithFallback(prompt);
            } catch (error) {
                console.error("⚠️ All AI providers failed for news summary", error);
                return 'Market is moving. Log in to see more.';
            }
        });

        // Step 3: Send Broadcast via Kit
        await step.run('send-kit-broadcast', async () => {
            const { kit } = await import("@/lib/kit");

            // Fetch subscribers for verification log
            try {
                const subData = await kit.listSubscribers();
                const subscriberList = subData.subscribers || [];
                const confirmedCount = subscriberList.filter(
                    (s: { state?: string }) => s.state === 'active',
                ).length;

                console.log(`📋 Target Audience: Found ${subData.total_subscribers} total subscribers in Kit.`);
                console.log(`✅ Confirmed (Active) Subscribers receiving email: ${confirmedCount}`);

                // Log names/emails for the user to see in Inngest dashboard
                if (subscriberList.length > 0) {
                    console.log('--- Recipient List ---');
                    subscriberList.forEach((s: { email_address?: string; first_name?: string; state?: string }) => {
                        console.log(`${s.email_address} (${s.first_name || 'No Name'}) - Status: ${s.state}`);
                    });
                    console.log('----------------------');
                }
            } catch (e) {
                console.warn("Could not list subscribers for logging:", e);
            }

            const date = getFormattedTodayDate();
            const subject = `📈 Weekly Market Summary - ${date}`;
            const baseUrl = getAppBaseUrl();

            // --- HTML EMAIL TEMPLATE ---
            // Using inline styles for compatibility. Accent Color: Teal (#20c997)
            const logoUrl = `${baseUrl}/assets/images/logo.png`;

            const content = `
            <!DOCTYPE html>
            <html>
            <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>${subject}</title>
            </head>
            <body style="margin: 0; padding: 0; background-color: #000000; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
                
                <!-- Main Container -->
                <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #000000; padding: 20px;">
                    <tr>
                        <td align="center">
                            
                            <!-- Content Wrapper with Teal Border -->
                            <div style="max-width: 600px; width: 100%; border: 2px dashed #20c997; border-radius: 4px; padding: 2px;"> 
                                <div style="background-color: #000000; padding: 30px 20px;">
                                    
                                    <!-- Header / Logo -->
                                    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin-bottom: 30px;">
                                        <tr>
                                            <td style="border-bottom: 1px dashed #333; padding-bottom: 20px;">
                                                 <h2 style="margin: 0; font-size: 24px; font-weight: 700; color: #ffffff; display: flex; align-items: center;">
                                                    <span style="color: #20c997; margin-right: 10px;">📊</span> OpenStock
                                                 </h2>
                                            </td>
                                        </tr>
                                    </table>

                                    <!-- Date & Title -->
                                    <div style="margin-bottom: 30px;">
                                        <h1 style="margin: 0 0 10px 0; font-size: 28px; font-weight: 700; color: #ffffff; line-height: 1.2;">Weekly Market News</h1>
                                        <p style="margin: 0; color: #888888; font-size: 16px;">${date}</p>
                                    </div>

                                    <!-- AI Summary Content -->
                                    <div style="text-align: left;">
                                        ${sanitizeHtmlForEmail(summaryText)
                    .replace(/<h3/g, '<h3 style="color: #ffffff; margin-top: 30px; margin-bottom: 15px; font-size: 20px;"')
                    .replace(/<div class="dark-info-box"/g, '<div style="background-color: #1e1e1e; padding: 20px; border-radius: 8px; margin-bottom: 25px;"')
                    .replace(/<h4/g, '<h4 style="color: #ffffff; margin-top: 0; margin-bottom: 15px; font-size: 18px; line-height: 1.4;"')
                    .replace(/<ul/g, '<ul style="padding-left: 0; list-style-type: none; margin: 0 0 15px 0;"')
                    .replace(/<li/g, '<li style="margin-bottom: 12px; color: #cccccc; font-size: 16px; line-height: 1.6; display: flex;"')
                    .replace(/class="dark-text-secondary"/g, '')
                    .replace(/•/g, '<span style="color: #20c997; font-weight: bold; margin-right: 10px; font-size: 18px;">•</span>') // Teal bullets
                    .replace(/<strong style="color: #FDD458;">/g, '<strong style="color: #20c997;">') // Teal strong text
                    .replace(/<a /g, '<a style="color: #20c997; text-decoration: none; font-weight: 600;" ') // Teal links
                }
                                    </div>

                                    <!-- Footer -->
                                    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin-top: 40px; border-top: 1px dashed #333; padding-top: 20px;">
                                        <tr>
                                            <td align="center" style="color: #666666; font-size: 14px; line-height: 1.5;">
                                                <p style="margin: 0 0 10px 0;">You're receiving this email because you signed up for OpenStock.</p>
                                                <p style="margin: 0;">
                                                    <a href="{{ unsubscribe_url }}" style="color: #20c997; text-decoration: underline;">Unsubscribe</a>
                                                    <span style="margin: 0 10px;">•</span>
                                                    <a href="${baseUrl}" style="color: #20c997; text-decoration: underline;">Visit OpenStock</a>
                                                </p>
                                                <p style="margin: 20px 0 0 0; font-size: 12px;">&copy; ${new Date().getFullYear()} OpenStock</p>
                                            </td>
                                        </tr>
                                    </table>

                                </div>
                            </div>

                        </td>
                    </tr>
                </table>
            </body>
            </html>
            `;

            console.log(`📢 Sending Weekly News Broadcast to all subscribers`);
            const broadcastResult = await kit.sendBroadcast(subject, content);
            console.log("👉 Kit API Response:", JSON.stringify(broadcastResult, null, 2));
            return { success: true, kitResponse: broadcastResult };
        })

        return { success: true, message: 'Weekly news broadcast sent' }
    }
)

export const checkStockAlerts = inngest.createFunction(
    { id: 'check-stock-alerts' },
    [{ cron: '*/5 * * * *' }], // Run every 5 minutes
    async ({ step }) => {
        // Step 1: Fetch active alerts
        const activeAlerts = await step.run(
            'fetch-active-alerts',
            async (): Promise<AlertData[]> => {
                const { connectToDatabase } = await import("@/database/mongoose");
                const { Alert } = await import("@/database/models/alert.model");

                await connectToDatabase();
                const now = new Date();

                const docs = await Alert.find({
                    active: true,
                    triggered: false,
                    expiresAt: { $gt: now }
                }).lean();

                // Serialize to plain objects so step tooling can Jsonify them
                return JSON.parse(JSON.stringify(docs));
            },
        );

        if (!activeAlerts || activeAlerts.length === 0) {
            return { message: 'No active alerts to check.' };
        }

        // Step 2: Group by symbol
        const symbols = [...new Set(activeAlerts.map((a) => a.symbol))];

        // Step 3: Fetch prices
        const prices = await step.run(
            'fetch-prices',
            async (): Promise<Record<string, number>> => {
            const { getQuote } = await import("@/lib/actions/finnhub.actions");
            const priceMap: Record<string, number> = {};

            // Process sequentially to stay within Finnhub free-tier rate limits
            for (const sym of symbols) {
                try {
                    const quote = await getQuote(sym as string);
                    if (quote && quote.c) {
                        priceMap[sym as string] = quote.c;
                    }
                } catch (e) {
                    console.error(`Failed to fetch price for ${sym}`, e);
                }
            }
            return priceMap;
        });

        // Step 4: Check conditions
        type TriggeredAlert = { alert: (typeof activeAlerts)[number]; currentPrice: number };
        const triggeredAlerts: TriggeredAlert[] = [];

        for (const alert of activeAlerts) {
            const currentPrice = prices[alert.symbol];
            if (!currentPrice) continue;

            let isTriggered = false;
            // Simple check
            if (alert.condition === 'ABOVE' && currentPrice >= alert.targetPrice) {
                isTriggered = true;
            } else if (alert.condition === 'BELOW' && currentPrice <= alert.targetPrice) {
                isTriggered = true;
            }

            if (isTriggered) {
                triggeredAlerts.push({ alert, currentPrice });
            }
        }

        // Step 5: Process triggers
        if (triggeredAlerts.length > 0) {
            await step.run('process-triggered-alerts', async () => {
                const { connectToDatabase } = await import("@/database/mongoose");
                const { Alert } = await import("@/database/models/alert.model");
                await connectToDatabase();

                for (const { alert, currentPrice } of triggeredAlerts) {
                    console.log(`🚀 ALERT FIRED: ${alert.symbol} is ${currentPrice} (${alert.condition} ${alert.targetPrice})`);

                    // Mark triggered
                    await Alert.findByIdAndUpdate(alert._id, { triggered: true, active: false });

                    // Notify the alert owner (never throws)
                    const contact = await getUserContact(alert.userId);
                    if (contact) {
                        await sendAlertTriggeredEmail({
                            email: contact.email,
                            name: contact.name,
                            symbol: alert.symbol,
                            condition: alert.condition,
                            targetPrice: alert.targetPrice,
                            currentPrice,
                        });
                    } else {
                        console.warn(`⚠️ Alert fired for ${alert.symbol} but owner contact could not be resolved`);
                    }
                }
            });
        }

        return {
            processed: activeAlerts.length,
            triggered: triggeredAlerts.length
        };
    }
);

export const checkInactiveUsers = inngest.createFunction(
    { id: 'check-inactive-users' },
    [{ cron: '0 10 * * *' }], // Run every day at 10 AM
    async ({ step }) => {        // Step 1: Fetch Inactive Users
        const inactiveUsers = await step.run('fetch-inactive-users', async () => {
            const { connectToDatabase } = await import("@/database/mongoose");
            const mongoose = await connectToDatabase();
            const db = mongoose.connection.db;
            if (!db) throw new Error("No DB Connection");

            const thirtyDaysAgo = new Date();
            thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

            // Criteria:
            // 1. lastActiveAt < 30 days ago OR (undefined and createdAt < 30 days ago)
            // 2. lastReengagementSentAt < 30 days ago OR undefined (don't spam)
            const users = await db.collection('user').find({
                $and: [
                    {
                        $or: [
                            { lastActiveAt: { $lt: thirtyDaysAgo } },
                            { lastActiveAt: { $exists: false }, createdAt: { $lt: thirtyDaysAgo } }
                        ]
                    },
                    {
                        $or: [
                            { lastReengagementSentAt: { $exists: false } },
                            { lastReengagementSentAt: { $lt: thirtyDaysAgo } }
                        ]
                    }
                ]
            }, { projection: { email: 1, name: 1, _id: 1 } }).limit(50).toArray(); // Limit 50 per run for safety

            return users.map(u => ({ email: u.email, name: u.name, id: u._id.toString() }));
        });

        if (inactiveUsers.length === 0) {
            return { message: "No inactive users found." };
        }

        // Step 2: Send one transactional email per user via Nodemailer
        const results = await step.run('send-reengagement-emails', async () => {
            const { connectToDatabase } = await import("@/database/mongoose");
            const mongoose = await connectToDatabase();
            const db = mongoose.connection.db;
            const baseUrl = getAppBaseUrl();

            const sent: string[] = [];
            const failed: string[] = [];

            for (const user of inactiveUsers) {
                if (!user.email) continue;

                const result = await sendReengagementEmail({
                    email: user.email,
                    name: user.name,
                    baseUrl,
                });

                // Update DB to avoid re-targeting regardless of send outcome
                if (db) {
                    await db.collection('user').updateOne(
                        { _id: new mongoose.Types.ObjectId(user.id) },
                        { $set: { lastReengagementSentAt: new Date() } }
                    );
                }

                if (result) {
                    sent.push(user.email);
                } else {
                    failed.push(user.email);
                }
            }
            return { sent, failed };
        });

        return { processed: inactiveUsers.length, ...results };
    }
);

/**
 * Intraday screener scan: every 30 minutes during US market hours
 * (13:00–20:00 UTC = 9:00–16:00 ET, weekdays).
 */
export const runScreenerScan = inngest.createFunction(
    { id: 'run-screener-scan' },
    [{ cron: '0,30 13-20 * * 1-5' }],
    async ({ step }) => {
        const result = await step.run(
            'scan-universe',
            async (): Promise<ScanResult> => {
                const { persistScan } = await import('@/lib/screener/scan');
                return await persistScan('intraday');
            },
        );

        return {
            success: true,
            scanId: result.scanId,
            scanned: result.scanned,
            hits: result.hits.length,
        };
    },
);

/**
 * Market-wide universe refresh: sweeps the full US listing in chunks
 * (batched quotes → $10B gate → bars warm-up) so the screener scans the
 * live market, not a hardcoded list. A full pass completes every ~1h;
 * each run is bounded to stay well under function time limits.
 */
export const refreshMarketUniverse = inngest.createFunction(
    { id: 'refresh-market-universe' },
    [{ cron: '*/15 * * * *' }],
    async ({ step }) => {
        const result = await step.run(
            'refresh-universe-chunk',
            async (): Promise<UniverseRefreshResult> => {
                const { refreshUniverseChunk } = await import('@/lib/market/universe');
                return await refreshUniverseChunk();
            },
        );

        return { success: true, ...result };
    },
);
