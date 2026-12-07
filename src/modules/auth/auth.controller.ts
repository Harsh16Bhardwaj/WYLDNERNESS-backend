import type { CookieOptions, RequestHandler } from 'express';
import { env } from '../../config/env.js';
import { findSessionUser, deleteSession } from '../../repositories/auth.repository.js';
import { HttpError } from '../../utils/http-error.js';
import * as service from './auth.service.js';
import {
  registerSchema,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
} from './auth.schema.js';
import { requestRecovery, resetPassword as replacePassword } from './recovery.service.js';

const cookieName = 'wylderness_session';

const cookieOptions: CookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'lax',
  path: '/',
};

export const register: RequestHandler = async (req, res) => {
  const input = registerSchema.parse(req.body);
  const { user, token } = await service.register(input);

  // The browser receives the session in a private cookie, not in response JSON.
  res.cookie(cookieName, token, {
    ...cookieOptions,
    maxAge: service.SESSION_DURATION_MS,
  });
  res.status(201).json({ data: user });
};

export const login: RequestHandler = async (req, res) => {
  const input = loginSchema.parse(req.body);
  const { user, token } = await service.login(input);

  res.cookie(cookieName, token, {
    ...cookieOptions,
    maxAge: service.SESSION_DURATION_MS,
  });
  res.json({ data: user });
};

export const me: RequestHandler = async (req, res) => {
  const token: unknown = req.cookies?.[cookieName];
  const payload = typeof token === 'string' ? service.verifyToken(token) : null;
  const user = payload
    ? await findSessionUser(payload.sessionId, payload.userId, payload.version)
    : null;
  if (!user) {
    res.clearCookie(cookieName, cookieOptions);
    throw new HttpError(401, 'UNAUTHORIZED', 'Sign in to continue.');
  }
  res.json({ data: service.toPublicUser(user) });
};

export const logout: RequestHandler = async (req, res) => {
  const token: unknown = req.cookies?.[cookieName];
  const payload = typeof token === 'string' ? service.verifyToken(token) : null;
  if (payload) {
    await deleteSession(payload.sessionId);
  }
  res.clearCookie(cookieName, cookieOptions);
  res.json({ data: { message: 'Signed out successfully.' } });
};

export const forgotPassword: RequestHandler = async (req, res) => {
  const { email } = forgotPasswordSchema.parse(req.body);
  await requestRecovery(email);

  // Do not reveal whether an email belongs to a registered account.
  res.json({
    data: {
      message: 'If an account exists, a recovery code will be sent to its email address.',
      retryAfterSeconds: 60,
    },
  });
};

export const resetPassword: RequestHandler = async (req, res) => {
  const input = resetPasswordSchema.parse(req.body);
  await replacePassword(input.email, input.code, input.password);

  res.json({ data: { message: 'Your password has been reset. Please sign in.' } });
};
