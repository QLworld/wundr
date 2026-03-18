import { loadEnv } from "./env.js";
import { logger } from "./logger.js";

const env = loadEnv();

/**
 * Sends a verification email.
 *
 * In development (EMAIL_SMTP_URL not set): logs the link and returns — no-op.
 * In production: uses nodemailer via dynamic import. Add `nodemailer` to
 * dependencies and set EMAIL_SMTP_URL to enable.
 */
export async function sendVerificationEmail(to: string, token: string): Promise<void> {
  const verifyUrl = `${env.CORS_ORIGIN}/auth/verify-email?token=${token}`;

  if (!env.EMAIL_SMTP_URL) {
    logger.warn({ to, verifyUrl }, "email_smtp_not_configured_verification_link_logged");
    return;
  }

  const from = env.EMAIL_FROM ?? "noreply@wundr.app";

  // Dynamic import keeps nodemailer optional — only required when EMAIL_SMTP_URL is set.
  // Install with: pnpm add nodemailer && pnpm add -D @types/nodemailer
  let createTransport: any;
  try {
    const nm = await import("nodemailer" as any);
    createTransport = nm.createTransport ?? nm.default?.createTransport;
  } catch {
    logger.error({ to }, "nodemailer_not_installed_cannot_send_verification_email");
    throw new Error("nodemailer_not_installed");
  }

  const transport = createTransport(env.EMAIL_SMTP_URL);
  await transport.sendMail({
    from,
    to,
    subject: "Verify your Wundr account",
    text: `Click the link to verify your email: ${verifyUrl}`,
    html: `<p>Click the link to verify your email: <a href="${verifyUrl}">${verifyUrl}</a></p>`,
  });
}
