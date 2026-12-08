import { prisma } from '../../../src/lib/prisma.js';
import { readDatabaseSnapshot } from '../../helpers/database.js';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';

let app: Express;
let sessionCookie = '';

const origin = 'http://localhost:5173';

const account = {
  firstName: 'Trail',
  lastName: 'Tester',
  email: 'trail@example.com',
  password: 'Correct horse 45!',
  confirmPassword: 'Correct horse 45!',
};

beforeAll(async () => {
  app = (await import('../../../src/app.js')).default;
});

describe('customer authentication', () => {
  it('registers a normalized account and persists a hash without returning it', async () => {
    const response = await request(app)
      .post('/api/v1/auth/register')
      .set('Origin', origin)
      .send({
        ...account,
        email: ' TRAIL@EXAMPLE.COM ',
      })
      .expect(201);
    expect(response.body.data.email).toBe(account.email);
    expect(response.body.data.passwordHash).toBeUndefined();
    expect(response.body.data.password).toBeUndefined();
    const store = JSON.parse(await readDatabaseSnapshot());
    expect(store.users[0].passwordHash).toMatch(/^\$2b\$12\$/);
    expect(store.users[0].passwordHash).not.toBe(account.password);
  });

  it('logs in immediately and restores the same user from its cookie', async () => {
    const response = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .send({
        email: account.email,
        password: account.password,
      })
      .expect(200);
    const cookie = response.headers['set-cookie']?.[0] ?? '';
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.token).toBeUndefined();
    sessionCookie = cookie.split(';')[0]!;
    const me = await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', sessionCookie)
      .expect(200);
    expect(me.body.data).toEqual(response.body.data);
  });

  it('rejects normalized duplicate emails', async () => {
    const response = await request(app)
      .post('/api/v1/auth/register')
      .set('Origin', origin)
      .send({
        ...account,
        email: 'TRAIL@EXAMPLE.COM',
      })
      .expect(409);
    expect(response.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
  });

  it('uses the same credential error for wrong passwords and missing users', async () => {
    const wrong = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .send({
        email: account.email,
        password: 'Wrong password!',
      })
      .expect(401);
    const missing = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .send({
        email: 'missing@example.com',
        password: 'Wrong password!',
      })
      .expect(401);
    expect(wrong.body).toEqual(missing.body);
  });

  it('rejects invalid fields and passwords beyond bcrypt byte limits', async () => {
    const invalid = await request(app)
      .post('/api/v1/auth/register')
      .set('Origin', origin)
      .send({
        firstName: ' ',
        lastName: ' ',
        email: 'invalid',
        password: 'short',
        confirmPassword: 'short',
      })
      .expect(400);
    expect(Object.keys(invalid.body.error.fields)).toEqual(
      expect.arrayContaining(['firstName', 'email', 'password']),
    );
    const long = await request(app)
      .post('/api/v1/auth/register')
      .set('Origin', origin)
      .send({
        ...account,
        password: 'é'.repeat(37),
      })
      .expect(400);
    expect(long.body.error.fields.password).toBeDefined();
  });

  it('rejects unsigned, expired and anonymous sessions', async () => {
    await request(app).get('/api/v1/auth/me').expect(401);
    await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', 'wylderness_session=forged')
      .expect(401);
    const expired = jwt.sign({}, process.env.JWT_SECRET!, {
      subject: 'x',
      jwtid: 'y',
      issuer: 'wylderness',
      audience: 'wylderness-client',
      expiresIn: -1,
    });
    await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', `wylderness_session=${expired}`)
      .expect(401);
  });

  it('requires trusted origin on mutations, including logout', async () => {
    await request(app).post('/api/v1/auth/logout').send({}).expect(403);
    await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', 'https://untrusted.example')
      .send({})
      .expect(403);
  });

  it('serializes simultaneous signups for the same email', async () => {
    const results = await Promise.all(
      [1, 2].map(() =>
        request(app)
          .post('/api/v1/auth/register')
          .set('Origin', origin)
          .send({
            ...account,
            email: 'race@example.com',
          }),
      ),
    );
    expect(results.map((response) => response.status).sort()).toEqual([201, 409]);
  });

  it('restores sessions after reconnecting and fails closed when the database read fails', async () => {
    await prisma.$disconnect();
    await request(app).get('/api/v1/auth/me').set('Cookie', sessionCookie).expect(200);

    const failure = vi
      .spyOn(prisma.session, 'findFirst')
      .mockRejectedValueOnce(new Error('Forced database failure'));
    try {
      await request(app).get('/api/v1/auth/me').set('Cookie', sessionCookie).expect(500);
    } finally {
      failure.mockRestore();
    }
    await request(app).get('/api/v1/auth/me').set('Cookie', sessionCookie).expect(200);
  });

  it('revokes the server session on logout, even if the old cookie is replayed', async () => {
    const response = await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', origin)
      .set('Cookie', sessionCookie)
      .send({})
      .expect(200);
    expect(response.headers['set-cookie']?.[0]).toContain('Expires=Thu, 01 Jan 1970');
    await request(app).get('/api/v1/auth/me').set('Cookie', sessionCookie).expect(401);
    await request(app).post('/api/v1/auth/logout').set('Origin', origin).send({}).expect(200);
  });

  it('uses persistent database storage when running in a Vercel environment', async () => {
    process.env.VERCEL = '1';
    try {
      const response = await request(app)
        .post('/api/v1/auth/login')
        .set('Origin', origin)
        .send({
          email: account.email,
          password: account.password,
        })
        .expect(200);
      expect(response.body.data.email).toBe(account.email);
    } finally {
      delete process.env.VERCEL;
    }
  });

  it('rate-limits repeated credential attempts', async () => {
    const statuses: number[] = [];
    for (let index = 0; index < 21; index++) {
      const response = await request(app)
        .post('/api/v1/auth/login')
        .set('Origin', origin)
        .send({});
      statuses.push(response.status);
    }
    expect(statuses).toContain(429);
  });
});
