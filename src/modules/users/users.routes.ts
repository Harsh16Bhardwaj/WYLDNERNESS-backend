import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { mutateStore } from '../../repositories/auth.repository.js';
import { toPublicUser } from '../auth/auth.service.js';
import { HttpError } from '../../utils/http-error.js';
import { preferencesSchema } from './preferences.schema.js';

export const usersRouter = Router();

usersRouter.use(authenticate);

usersRouter.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

usersRouter.patch('/me/preferences', async (req, res) => {
  const preferences = preferencesSchema.parse(req.body);
  const user = await mutateStore((store) => {
    const user = store.users.find(
      (user) => user.id === req.user?.id && user.tokenVersion === req.user.tokenVersion,
    );
    if (!user) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Sign in to continue.');
    }
    user.preferences = preferences;
    user.onboardingStatus = 'completed';
    user.updatedAt = new Date().toISOString();
    return toPublicUser(user);
  });
  res.json({ data: user });
});

usersRouter.post('/me/onboarding/skip', async (req, res) => {
  const user = await mutateStore((store) => {
    const user = store.users.find(
      (user) => user.id === req.user?.id && user.tokenVersion === req.user.tokenVersion,
    );
    if (!user) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Sign in to continue.');
    }
    user.onboardingStatus = 'skipped';
    user.updatedAt = new Date().toISOString();
    return toPublicUser(user);
  });
  res.json({ data: user });
});
