import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import * as controller from './auth.controller.js';

export const authRouter = Router();

// Registration and login share an IP limit; recovery has its own limit below.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    error: {
      code: 'TOO_MANY_ATTEMPTS',
      message: 'Too many attempts. Please try again in 15 minutes.',
    },
  },
});

authRouter.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

authRouter.post('/register', authLimiter, controller.register);
authRouter.post('/login', authLimiter, controller.login);
authRouter.post('/logout', controller.logout);
authRouter.get('/me', controller.me);

const recoveryLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    error: {
      code: 'TOO_MANY_ATTEMPTS',
      message: 'Too many recovery attempts. Please try again later.',
    },
  },
});

authRouter.post('/forgot-password', recoveryLimiter, controller.forgotPassword);
authRouter.post('/reset-password', recoveryLimiter, controller.resetPassword);
