import type { RequestHandler } from 'express';
import { verifyToken } from '../modules/auth/auth.service.js';
import { findSessionUser } from '../repositories/auth.repository.js';
import { HttpError } from '../utils/http-error.js';
import type { UserRecord } from '../modules/auth/auth.types.js';

declare global {
  namespace Express {
    interface Request {
      user?: UserRecord;
    }
  }
}

export const authenticate: RequestHandler = async (req, _res, next) => {
  const token: unknown = req.cookies?.wylderness_session;
  const payload = typeof token === 'string' ? verifyToken(token) : null;
  const user = payload
    ? await findSessionUser(payload.sessionId, payload.userId, payload.version)
    : null;
  if (!user) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Sign in to continue.');
  }
  req.user = user;
  next();
};

// Guests can quote a bag. A valid cookie adds account-specific offer eligibility.
export const optionalAuthenticate: RequestHandler = async (req, _res, next) => {
  const token: unknown = req.cookies?.wylderness_session;
  const payload = typeof token === 'string' ? verifyToken(token) : null;
  const user = payload
    ? await findSessionUser(payload.sessionId, payload.userId, payload.version)
    : undefined;
  req.user = user;
  next();
};
