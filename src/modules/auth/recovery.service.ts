import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { hashPassword } from './auth.service.js';
import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { HttpError } from '../../utils/http-error.js';
import { requireEmailConfiguration, sendRecoveryCode } from '../../services/email.service.js';

function hmac(value: string) {
  const secret = env.RESET_HMAC_SECRET ?? env.JWT_SECRET;
  return createHmac('sha256', secret).update(value).digest('hex');
}

function codeHash(userId: string, code: string) {
  return hmac(`password-reset:${userId}:${code}`);
}

export async function requestRecovery(email: string) {
  requireEmailConfiguration();
  const key = hmac(`recovery-account:${email}`);

  const issued = await prisma.$transaction(async (transaction) => {
    // This per-account lock keeps resend/cooldown checks correct across server instances.
    await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
    const now = Date.now();
    const history = await transaction.recoveryRequest.findUnique({ where: { key } });
    const previousRequests = z.array(z.number()).parse(history?.timestamps ?? []);
    const timestamps = previousRequests.filter((time) => time > now - 3_600_000);
    const hourlyLimitReached = timestamps.length >= 5;
    const cooldownActive = now - (timestamps.at(-1) ?? 0) < 60_000;

    if (hourlyLimitReached || cooldownActive) {
      return null;
    }

    timestamps.push(now);
    await transaction.recoveryRequest.upsert({
      where: { key },
      create: { key, timestamps },
      update: { timestamps },
    });

    const user = await transaction.user.findUnique({ where: { email } });
    if (!user) {
      return null;
    }

    const previous = await transaction.passwordReset.findUnique({
      where: { userId: user.id },
    });
    let code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    while (previous?.codeHash === codeHash(user.id, code)) {
      code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    }

    const record = {
      id: randomUUID(),
      userId: user.id,
      codeHash: codeHash(user.id, code),
      expiresAt: new Date(now + 600_000),
      attempts: 0,
      createdAt: new Date(now),
    };
    await transaction.passwordReset.upsert({
      where: { userId: user.id },
      create: record,
      update: record,
    });
    return { email: user.email, code, id: record.id };
  });

  if (!issued) {
    return;
  }

  try {
    await sendRecoveryCode(issued.email, issued.code);
  } catch {
    await prisma.passwordReset.deleteMany({ where: { id: issued.id } });
    throw new HttpError(
      503,
      'EMAIL_DELIVERY_FAILED',
      'Email recovery is currently unavailable. Please try again later.',
    );
  }
}

export async function resetPassword(email: string, code: string, password: string) {
  const passwordHash = await hashPassword(password);
  const key = hmac(`recovery-account:${email}`);

  const success = await prisma.$transaction(async (transaction) => {
    await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
    const user = await transaction.user.findUnique({ where: { email } });
    const reset =
      user && (await transaction.passwordReset.findUnique({ where: { userId: user.id } }));

    if (!user || !reset || reset.expiresAt.getTime() <= Date.now() || reset.attempts >= 5) {
      return false;
    }

    // Commit failed attempts as well; throwing inside the transaction would undo them.
    await transaction.passwordReset.update({
      where: { id: reset.id },
      data: { attempts: { increment: 1 } },
    });
    const expected = Buffer.from(reset.codeHash, 'hex');
    const actual = Buffer.from(codeHash(user.id, code), 'hex');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      return false;
    }

    await transaction.user.update({
      where: { id: user.id },
      data: { passwordHash, tokenVersion: { increment: 1 } },
    });
    await transaction.session.deleteMany({ where: { userId: user.id } });
    await transaction.passwordReset.delete({ where: { id: reset.id } });
    return true;
  });

  if (!success) {
    throw new HttpError(
      400,
      'INVALID_RECOVERY_CODE',
      'This code is invalid or expired. Request a new code and try again.',
    );
  }
}
