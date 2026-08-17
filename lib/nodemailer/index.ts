import nodemailer from 'nodemailer';
import {WELCOME_EMAIL_TEMPLATE, NEWS_SUMMARY_EMAIL_TEMPLATE} from "@/lib/nodemailer/templates";

// Verify transporter configuration
if (!process.env.NODEMAILER_EMAIL || !process.env.NODEMAILER_PASSWORD) {
    console.warn('⚠️ NODEMAILER_EMAIL or NODEMAILER_PASSWORD is not set. Email functionality will not work.');
}

export const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: process.env.NODEMAILER_EMAIL!,
        pass: process.env.NODEMAILER_PASSWORD!,
    },
    // Add connection timeout and retry options
    pool: true,
    maxConnections: 1,
    maxMessages: 3,
})

// Verify connection on startup
transporter.verify((error, success) => {
    if (error) {
        console.error('❌ Nodemailer transporter verification failed:', error);
    } else {
        console.log('✅ Nodemailer transporter is ready to send emails');
    }
});

/**
 * Strip markup that is dangerous in HTML emails: <script> blocks, inline
 * event handlers, and javascript: URLs. AI-generated content must pass
 * through this before it is interpolated into email templates.
 */
export function sanitizeHtmlForEmail(input: string): string {
    return input
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        .replace(/\bhref\s*=\s*["']\s*javascript:[^"']*["']/gi, 'href="#"')
        .replace(/\bsrc\s*=\s*["']\s*javascript:[^"']*["']/gi, 'src="#"');
}

export const sendWelcomeEmail = async ({ email, name, intro }: WelcomeEmailData) => {
    try {
        if (!process.env.NODEMAILER_EMAIL || !process.env.NODEMAILER_PASSWORD) {
            throw new Error('Email credentials not configured');
        }

        const htmlTemplate = WELCOME_EMAIL_TEMPLATE
            .replace('{{name}}', name)
            .replace('{{intro}}', sanitizeHtmlForEmail(intro));

        const mailOptions = {
            from: `"Openstock" <${process.env.NODEMAILER_EMAIL}>`,
            to: email,
            subject: `Welcome to Openstock - your open-source stock market toolkit!`,
            text: 'Thanks for joining Openstock, an initiative by open dev society',
            html: htmlTemplate,
        }

        const info = await transporter.sendMail(mailOptions);
        console.log('✅ Welcome email sent successfully:', info.messageId);
        return info;
    } catch (error) {
        console.error('❌ Failed to send welcome email:', error);
        throw error;
    }
}

export const sendNewsSummaryEmail = async (
    { email, date, newsContent }: { email: string; date: string; newsContent: string }
) => {
    try {
        if (!process.env.NODEMAILER_EMAIL || !process.env.NODEMAILER_PASSWORD) {
            throw new Error('Email credentials not configured');
        }

        const htmlTemplate = NEWS_SUMMARY_EMAIL_TEMPLATE
            .replace('{{date}}', date)
            .replace('{{newsContent}}', sanitizeHtmlForEmail(newsContent));

        const mailOptions = {
            from: `"Openstock" <${process.env.NODEMAILER_EMAIL}>`,
            to: email,
            subject: `📈 Market News Summary Today - ${date}`,
            text: `Today's market news summary from Openstock`,
            html: htmlTemplate,
        };

        const info = await transporter.sendMail(mailOptions);
        console.log('✅ News summary email sent successfully:', info.messageId);
        return info;
    } catch (error) {
        console.error('❌ Failed to send news summary email:', error);
        throw error;
    }
};

/**
 * Notify the alert owner that one of their price alerts fired.
 * Falls back to a log when email is not configured (never throws).
 */
export const sendAlertTriggeredEmail = async ({
    email,
    name,
    symbol,
    condition,
    targetPrice,
    currentPrice,
}: {
    email: string;
    name?: string | null;
    symbol: string;
    condition: 'ABOVE' | 'BELOW';
    targetPrice: number;
    currentPrice: number;
}) => {
    try {
        if (!process.env.NODEMAILER_EMAIL || !process.env.NODEMAILER_PASSWORD) {
            console.warn(`📭 Alert fired for ${symbol} but email is not configured — skipping notification.`);
            return null;
        }

        const firstName = (name || '').trim().split(/\s+/)[0] || 'there';
        const direction = condition === 'ABOVE' ? 'above' : 'below';

        const html = `
            <div style="font-family: -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; background: #000; color: #fff; padding: 24px;">
              <div style="max-width: 520px; margin: 0 auto; border: 2px dashed #20c997; border-radius: 8px; padding: 24px;">
                <h2 style="margin: 0 0 12px; color: #20c997;">🔔 Price Alert Triggered</h2>
                <p style="color: #ccc; margin: 0 0 20px;">Hi ${firstName}, your alert for <strong style="color: #fff;">${symbol}</strong> has fired.</p>
                <p style="color: #ccc; margin: 0 0 8px;">Current price: <strong style="color: #fff;">$${currentPrice.toFixed(2)}</strong></p>
                <p style="color: #ccc; margin: 0 0 24px;">Condition: price moved ${direction} your target of <strong style="color: #fff;">$${targetPrice.toFixed(2)}</strong></p>
                <p style="color: #888; font-size: 12px; margin: 0;">Remember: OpenStock is not a brokerage and nothing here is financial advice.</p>
              </div>
            </div>
        `;

        const info = await transporter.sendMail({
            from: `"Openstock" <${process.env.NODEMAILER_EMAIL}>`,
            to: email,
            subject: `🔔 Alert triggered: ${symbol} is ${direction} $${targetPrice.toFixed(2)}`,
            html,
        });
        console.log(`✅ Alert notification sent for ${symbol} to ${email}:`, info.messageId);
        return info;
    } catch (error) {
        console.error(`❌ Failed to send alert notification for ${symbol}:`, error);
        return null;
    }
};

/**
 * Send a re-engagement email to an inactive user via Nodemailer.
 * Per-user transactional send — never a broadcast.
 */
export const sendReengagementEmail = async ({
    email,
    name,
    baseUrl,
}: {
    email: string;
    name?: string | null;
    baseUrl: string;
}) => {
    try {
        if (!process.env.NODEMAILER_EMAIL || !process.env.NODEMAILER_PASSWORD) {
            console.warn(`📭 Re-engagement email for ${email} skipped — email is not configured.`);
            return null;
        }

        const firstName = (name || '').trim().split(/\s+/)[0] || 'Indiestocker';

        const html = `
            <!DOCTYPE html>
            <html>
            <body style="margin: 0; padding: 0; background-color: #000000; font-family: sans-serif; color: #ffffff;">
                <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="padding: 20px;">
                    <tr>
                        <td align="center">
                            <div style="max-width: 600px; width: 100%; border: 2px dashed #20c997; border-radius: 4px; padding: 2px;">
                                <div style="background-color: #111; padding: 40px 30px; text-align: left;">
                                    <h2 style="margin: 0 0 20px 0; font-size: 24px; color: #ffffff;">
                                        <span style="color: #20c997; margin-right: 10px;">📊</span> OpenStock
                                    </h2>
                                    <h1 style="margin: 0 0 20px 0; font-size: 28px; font-weight: 700; color: #ffffff;">We Miss You, ${firstName}</h1>
                                    <p style="color: #cccccc; font-size: 16px; line-height: 1.6;">
                                        Hi ${firstName},<br><br>
                                        We noticed you haven't visited OpenStock in a while. The markets have been moving, and there might be some opportunities you don't want to miss!
                                    </p>
                                    <div style="background-color: #1e1e1e; padding: 20px; border-radius: 8px; margin: 30px 0;">
                                        <h3 style="color: #20c997; margin: 0 0 10px 0; font-size: 18px;">Market Update</h3>
                                        <p style="color: #cccccc; margin: 0; font-size: 14px; line-height: 1.5;">
                                            Markets have been active lately! Your watchlists are still active and ready to help you stay on top of your investments.
                                        </p>
                                    </div>
                                    <table role="presentation" border="0" cellspacing="0" cellpadding="0" width="100%">
                                        <tr>
                                            <td align="center">
                                                <a href="${baseUrl}" style="display: inline-block; background-color: #20c997; color: #000000; font-weight: bold; padding: 14px 30px; text-decoration: none; border-radius: 6px; font-size: 16px;">Return to Dashboard</a>
                                            </td>
                                        </tr>
                                    </table>
                                    <p style="margin-top: 40px; color: #666; font-size: 14px;">
                                        Stay sharp,<br>OpenStock Team
                                    </p>
                                </div>
                            </div>
                        </td>
                    </tr>
                </table>
            </body>
            </html>
        `;

        const info = await transporter.sendMail({
            from: `"Openstock" <${process.env.NODEMAILER_EMAIL}>`,
            to: email,
            subject: `🔔 ${firstName}, opportunities are waiting for you`,
            html,
        });
        console.log(`✅ Re-engagement email sent to ${email}:`, info.messageId);
        return info;
    } catch (error) {
        console.error(`❌ Failed to send re-engagement email to ${email}:`, error);
        return null;
    }
};
