import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { prisma } from '../../lib/prisma.js';
import { json, userRecord } from '../../lib/records.js';
import { toPublicUser } from '../auth/auth.service.js';
import { preferencesSchema } from './preferences.schema.js';
import { profileSchema } from './profile.schema.js';
import { HttpError } from '../../utils/http-error.js';

export const usersRouter = Router();
usersRouter.use(authenticate);
usersRouter.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

usersRouter.patch('/me/profile', async (req, res) => {
  const input = profileSchema.parse(req.body);
  const [user] = await prisma.user.updateManyAndReturn({
    where: { id: req.user!.id, tokenVersion: req.user!.tokenVersion },
    data: { ...input, name: `${input.firstName} ${input.lastName}` },
  });

  if (!user) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Sign in to continue.');
  }
  res.json({ data: toPublicUser(userRecord(user)) });
});

usersRouter.patch('/me/preferences', async (req, res) => {
  const preferences = preferencesSchema.parse(req.body);
  const [user] = await prisma.user.updateManyAndReturn({
    where: { id: req.user!.id, tokenVersion: req.user!.tokenVersion },
    data: { preferences: json(preferences), onboardingStatus: 'completed' },
  });

  if (!user) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Sign in to continue.');
  }
  res.json({ data: toPublicUser(userRecord(user)) });
});

usersRouter.post('/me/onboarding/skip', async (req, res) => {
  const [user] = await prisma.user.updateManyAndReturn({
    where: { id: req.user!.id, tokenVersion: req.user!.tokenVersion },
    data: { onboardingStatus: 'skipped' },
  });

  if (!user) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Sign in to continue.');
  }
  res.json({ data: toPublicUser(userRecord(user)) });
});
