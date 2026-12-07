import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { hashPassword } from './auth.service.js';
import { env } from '../../config/env.js';
import { mutateStore } from '../../repositories/auth.repository.js';
import { HttpError } from '../../utils/http-error.js';
import { requireEmailConfiguration, sendRecoveryCode } from '../../services/email.service.js';

const hmac = (value: string) =>
  createHmac('sha256', env.RESET_HMAC_SECRET ?? env.JWT_SECRET)
    .update(value)
    .digest('hex');

// Store a keyed fingerprint, never the recovery code itself.
const codeHash = (userId: string, code: string) => hmac(`password-reset:${userId}:${code}`);

const invalidCode = () =>
  new HttpError(
    400,
    'INVALID_RECOVERY_CODE',
    'This code is invalid or expired. Request a new code and try again.',
  );

export async function requestRecovery(email: string) {
  requireEmailConfiguration();

  const issued = await mutateStore((store) => {
    const now = Date.now();
    const key = hmac(`recovery-account:${email}`);

    // Keep only the last hour of request history for each account.
    store.recoveryRequests = store.recoveryRequests
      .map((item) => ({
        ...item,
        timestamps: item.timestamps.filter((time) => time > now - 3_600_000),
      }))
      .filter((item) => item.timestamps.length);

    let history = store.recoveryRequests.find((item) => item.key === key);
    const hourlyLimitReached = history && history.timestamps.length >= 5;
    const cooldownActive = history && now - (history.timestamps.at(-1) ?? 0) < 60_000;

    // Return the same public response for throttled requests and unknown accounts.
    if (hourlyLimitReached || cooldownActive) {
      return null;
    }

    if (!history) {
      history = {
        key,
        timestamps: [],
      };
      store.recoveryRequests.push(history);
    }

    history.timestamps.push(now);

    const user = store.users.find((item) => item.email === email);
    if (!user) {
      return null;
    }

    let code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const previous = store.passwordResets.find((item) => item.userId === user.id);
    while (previous?.codeHash === codeHash(user.id, code)) {
      code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    }

    const record = {
      id: randomUUID(),
      userId: user.id,
      codeHash: codeHash(user.id, code),
      expiresAt: new Date(now + 600_000).toISOString(),
      attempts: 0,
      createdAt: new Date(now).toISOString(),
    };

    store.passwordResets = store.passwordResets.filter(
      (item) => item.userId !== user.id && Date.parse(item.expiresAt) > now,
    );
    store.passwordResets.push(record);

    return {
      email: user.email,
      code,
      id: record.id,
    };
  });

  if (!issued) {
    return;
  }

  try {
    await sendRecoveryCode(issued.email, issued.code);
  } catch {
    await mutateStore((store) => {
      store.passwordResets = store.passwordResets.filter((item) => item.id !== issued.id);
    });

    throw new HttpError(
      503,
      'EMAIL_DELIVERY_FAILED',
      'Email recovery is currently unavailable. Please try again later.',
    );
  }
}

export async function resetPassword(email: string, code: string, password: string) {
  const passwordHash = await hashPassword(password);

  const success = await mutateStore((store) => {
    const user = store.users.find((item) => item.email === email);
    const reset = user && store.passwordResets.find((item) => item.userId === user.id);

    if (!user || !reset || Date.parse(reset.expiresAt) <= Date.now() || reset.attempts >= 5) {
      return false;
    }

    reset.attempts += 1; // Returned failures are persisted, rather than thrown before the write.
    const expected = Buffer.from(reset.codeHash, 'hex');
    const actual = Buffer.from(codeHash(user.id, code), 'hex');

    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      return false;
    }

    // Replacing the password also invalidates every previous login and reset code.
    user.passwordHash = passwordHash;
    user.tokenVersion += 1;
    user.updatedAt = new Date().toISOString();
    store.sessions = store.sessions.filter((item) => item.userId !== user.id);
    store.passwordResets = store.passwordResets.filter((item) => item.userId !== user.id);

    return true;
  });

  if (!success) {
    throw invalidCode();
  }
}
