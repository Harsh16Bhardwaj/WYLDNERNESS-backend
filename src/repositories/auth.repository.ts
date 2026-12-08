import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { json, userRecord } from '../lib/records.js';
import { HttpError } from '../utils/http-error.js';
import type { UserRecord, SessionRecord } from '../modules/auth/auth.types.js';

export async function findUserByEmail(email: string) {
  const user = await prisma.user.findUnique({ where: { email } });
  return user ? userRecord(user) : undefined;
}

export async function createUserWithSession(user: UserRecord, session: SessionRecord) {
  try {
    await prisma.user.create({
      data: {
        ...user,
        preferences: user.preferences ? json(user.preferences) : Prisma.DbNull,
        createdAt: new Date(user.createdAt),
        updatedAt: new Date(user.updatedAt),
        sessions: { create: { id: session.id, expiresAt: new Date(session.expiresAt) } },
      },
    });
    return user;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new HttpError(
        409,
        'EMAIL_ALREADY_EXISTS',
        'An account with this email already exists.',
        {
          email: 'This email is already registered.',
        },
      );
    }
    throw error;
  }
}

export async function createSession(session: SessionRecord, tokenVersion: number) {
  await prisma.$transaction(async (transaction) => {
    // Lock/check the account so recovery cannot race with a new login session.
    const current = await transaction.user.updateMany({
      where: { id: session.userId, tokenVersion },
      data: { tokenVersion: { increment: 0 } },
    });

    if (!current.count) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Your session changed. Please sign in again.');
    }

    await transaction.session.deleteMany({
      where: { userId: session.userId, expiresAt: { lte: new Date() } },
    });
    await transaction.session.create({
      data: { ...session, expiresAt: new Date(session.expiresAt) },
    });
  });
}

export async function findSessionUser(sessionId: string, userId: string, version: number) {
  const session = await prisma.session.findFirst({
    where: {
      id: sessionId,
      userId,
      expiresAt: { gt: new Date() },
      user: { tokenVersion: version },
    },
    include: { user: true },
  });
  return session ? userRecord(session.user) : undefined;
}

export async function deleteSession(sessionId: string) {
  await prisma.session.deleteMany({ where: { id: sessionId } });
}
