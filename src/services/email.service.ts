import nodemailer, { type SendMailOptions, type Transporter } from 'nodemailer';
import { env } from '../config/env.js';
import { HttpError } from '../utils/http-error.js';

interface EmailConfiguration {
  host: string;
  user: string;
  password: string;
  from: string;
}

function getEmailConfiguration(): EmailConfiguration {
  const { SMTP_HOST, SMTP_USER, SMTP_PASS, EMAIL_FROM } = env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || !EMAIL_FROM) {
    throw new HttpError(
      503,
      'EMAIL_NOT_CONFIGURED',
      'Email recovery is currently unavailable. Please try again later.',
    );
  }

  return {
    host: SMTP_HOST,
    user: SMTP_USER,
    password: SMTP_PASS,
    from: EMAIL_FROM,
  };
}

export function requireEmailConfiguration(): void {
  getEmailConfiguration();
}

function getTransport(configuration = getEmailConfiguration()): Transporter {
  return nodemailer.createTransport({
    host: configuration.host,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    requireTLS: env.SMTP_PORT !== 465,
    auth: {
      user: configuration.user,
      pass: configuration.password,
    },
    connectionTimeout: 15_000,
    socketTimeout: 20_000,
    logger: false,
    debug: false,
  });
}

export async function verifyEmailTransport(): Promise<void> {
  await getTransport().verify();
}

export async function sendRecoveryCode(email: string, code: string): Promise<void> {
  const configuration = getEmailConfiguration();
  const message: SendMailOptions = {
    from: configuration.from,
    to: email,
    subject: 'Your WYLDERNESS recovery code',
    text: `Lost your way? Your WYLDERNESS recovery code is ${code}. It expires in 10 minutes. If you did not request this, ignore this email. Wilderness, considered.`,
    html: `<div style="font-family:Arial,sans-serif;background:#EAE7DD;color:#111714;padding:32px"><p>WYLDERNESS / ABOVE THE TREELINE</p><h1>A fresh start.</h1><p>Your recovery code:</p><p style="font-size:32px;letter-spacing:8px">${code}</p><p>Expires in 10 minutes. Never share this code.</p><p>If you did not request this, you can ignore this email.</p><p>Wilderness, considered.</p></div>`,
  };
  await getTransport(configuration).sendMail(message);
}
