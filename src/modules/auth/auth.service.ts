import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { env } from '../../config/env.js';
import * as repository from '../../repositories/auth.repository.js';
import { HttpError } from '../../utils/http-error.js';
import type { LoginInput, RegisterInput } from './auth.schema.js';
import type { UserPublic, UserRecord } from './auth.types.js';

export const SESSION_DURATION_MS = 24 * 60 * 60 * 1000;

const tokenOptions = {
  issuer: 'wylderness',
  audience: 'wylderness-client',
};

// Still run bcrypt for missing accounts so login timing does not trivially reveal them.
const dummyHash = '$2b$12$LQv3c1yqBWVHxkd0LHAkCOY4zJ/QWcNwC5hQZQGmO6K9J6QhZZV7m';

export const hashPassword = (password: string) => bcrypt.hash(password, 12);

export const comparePassword = (password: string, hash: string | null | undefined) =>
  bcrypt.compare(password, hash ?? dummyHash);

export const toPublicUser = ({
  id,
  firstName,
  lastName,
  name,
  email,
  preferences,
  onboardingStatus,
  createdAt,
}: UserRecord): UserPublic => ({
  id,
  firstName,
  lastName,
  name,
  email,
  preferences,
  onboardingStatus,
  createdAt,
});

function makeSession(user: UserRecord) {
  const session = {
    id: randomUUID(),
    userId: user.id,
    expiresAt: new Date(Date.now() + SESSION_DURATION_MS).toISOString(),
  };
  const token = jwt.sign({ version: user.tokenVersion }, env.JWT_SECRET, {
    ...tokenOptions,
    algorithm: 'HS256',
    subject: user.id,
    jwtid: session.id,
    expiresIn: '24h',
  });
  return {
    session,
    token,
  };
}

export async function register(input: RegisterInput) {
  const now = new Date().toISOString();
  const user: UserRecord = {
    id: randomUUID(),
    firstName: input.firstName,
    lastName: input.lastName,
    name: `${input.firstName} ${input.lastName}`,
    email: input.email,
    passwordHash: await hashPassword(input.password),
    googleId: null,
    preferences: null,
    onboardingStatus: 'pending',
    tokenVersion: 0,
    createdAt: now,
    updatedAt: now,
  };
  const { session, token } = makeSession(user);
  await repository.createUserWithSession(user, session);
  return {
    user: toPublicUser(user),
    token,
  };
}

export async function login(input: LoginInput) {
  const user = await repository.findUserByEmail(input.email);
  const matches = await comparePassword(input.password, user?.passwordHash);
  if (!user || !user.passwordHash || !matches) {
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
  }
  const { session, token } = makeSession(user);
  await repository.createSession(session, user.tokenVersion);
  return {
    user: toPublicUser(user),
    token,
  };
}

export function verifyToken(token: string) {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, {
      ...tokenOptions,
      algorithms: ['HS256'],
    });

    if (
      typeof payload === 'string' ||
      typeof payload.sub !== 'string' ||
      typeof payload.jti !== 'string'
    ) {
      return null;
    }
    const version: unknown = payload.version ?? 0;
    if (typeof version !== 'number' || !Number.isInteger(version)) {
      return null;
    }

    return {
      userId: payload.sub,
      sessionId: payload.jti,
      version,
    };
  } catch {
    return null;
  }
}
