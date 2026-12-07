import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';

let app: Express;
let dataDir: string;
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
  dataDir = await mkdtemp(path.join(os.tmpdir(), 'wylderness-auth-'));
  process.env.DATA_DIR = dataDir;
  app = (await import('../../../src/app.js')).default;
});

afterAll(async () => {
  await rm(dataDir, {
    recursive: true,
    force: true,
  });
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
    const store = JSON.parse(await readFile(path.join(dataDir, 'auth.json'), 'utf8'));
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
    const me = await request(app).get('/api/v1/auth/me').set('Cookie', sessionCookie).expect(200);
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

  it('reloads stored accounts/sessions from disk and fails closed on malformed state', async () => {
    const contents = await readFile(path.join(dataDir, 'auth.json'), 'utf8');
    await request(app).get('/api/v1/auth/me').set('Cookie', sessionCookie).expect(200);
    await writeFile(path.join(dataDir, 'auth.json'), '{broken', 'utf8');
    const response = await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', sessionCookie)
      .expect(500);
    expect(response.body.error.code).toBe('STORAGE_ERROR');
    await writeFile(path.join(dataDir, 'auth.json'), contents, 'utf8');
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

  it('refuses ephemeral Vercel storage', async () => {
    process.env.VERCEL = '1';
    try {
      const response = await request(app)
        .post('/api/v1/auth/login')
        .set('Origin', origin)
        .send({
          email: account.email,
          password: account.password,
        })
        .expect(503);
      expect(response.body.error.code).toBe('STORAGE_NOT_CONFIGURED');
    } finally {
      delete process.env.VERCEL;
    }
  });

  it('rate-limits repeated credential attempts', async () => {
    const statuses: number[] = [];
    for (let index = 0; index < 21; index++) {
      const response = await request(app).post('/api/v1/auth/login').set('Origin', origin).send({});
      statuses.push(response.status);
    }
    expect(statuses).toContain(429);
  });
});
