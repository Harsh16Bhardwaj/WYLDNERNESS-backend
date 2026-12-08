import type { RequestHandler } from 'express';
import { HttpError } from '../utils/http-error.js';

export const requireJson: RequestHandler = (req, res, next) => {
  if (['POST', 'PUT', 'PATCH'].includes(req.method) && !req.is('application/json')) {
    next(
      new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send the request as application/json.'),
    );
    return;
  }

  next();
};
