import type { RequestHandler } from 'express';
import { env } from '../config/env.js';
import { HttpError } from '../utils/http-error.js';

export const trustedOrigin: RequestHandler = (req, _res, next) => {
  if (
    !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
    req.get('origin') !== env.FRONTEND_ORIGIN
  ) {
    throw new HttpError(403, 'ORIGIN_REQUIRED', 'Use the trusted application origin.');
  }
  next();
};
