import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import request from 'supertest';
import type { Express } from 'express';

let app: Express;
let directory: string;
let cookie = '';

const origin = 'http://localhost:5173';

const password = 'A considered password';

const preferences = {
  activities: ['hiking', 'day-hiking', 'hill-walking', 'backpacking'],
  seasons: ['winter'],
  conditions: ['cold'],
  tripDuration: ['overnight'],
  collectionGroups: ['carry'],
  experienceLevel: 'regular',
};

beforeAll(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'wylderness-preferences-'));
  process.env.DATA_DIR = directory;
  app = (await import('../../../src/app.js')).default;
  const response = await request(app)
    .post('/api/v1/auth/register')
    .set('Origin', origin)
    .send({
      firstName: 'Explorer',
      lastName: 'Tester',
      email: 'explorer@example.com',
      password,
      confirmPassword: password,
    })
    .expect(201);
  cookie = response.headers['set-cookie']![0]!.split(';')[0]!;
  expect(response.body.data.onboardingStatus).toBe('pending');
});

afterAll(async () => {
  await rm(directory, {
    recursive: true,
    force: true,
  });
});

const patch = (body: object) =>
  request(app)
    .patch('/api/v1/users/me/preferences')
    .set('Origin', origin)
    .set('Cookie', cookie)
    .send(body);

describe('Explorer Profile', () => {
  it('requires an authenticated session and trusted mutation origin', async () => {
    await request(app)
      .patch('/api/v1/users/me/preferences')
      .set('Origin', origin)
      .send(preferences)
      .expect(401);
    await request(app)
      .patch('/api/v1/users/me/preferences')
      .set('Cookie', cookie)
      .send(preferences)
      .expect(403);
  });
  it('rejects unsupported catalogue values and internal fields', async () => {
    await patch({
      ...preferences,
      conditions: ['snow'],
    }).expect(400);
    await patch({
      ...preferences,
      seasons: ['mixed'],
    }).expect(400);
    await patch({
      ...preferences,
      activities: ['climbing'],
    }).expect(400);
    await patch({
      ...preferences,
      tokenVersion: 5,
    }).expect(400);
  });
  it('saves canonical values, deduplicates and completes onboarding', async () => {
    const response = await patch({
      ...preferences,
      activities: [...preferences.activities, 'hiking'],
    }).expect(200);
    expect(response.body.data.preferences).toEqual(preferences);
    expect(response.body.data.onboardingStatus).toBe('completed');
    expect(response.body.data.tokenVersion).toBeUndefined();
    expect(response.body.data.passwordHash).toBeUndefined();
  });
  it('restores saved preferences on session retrieval and subsequent login', async () => {
    const me = await request(app).get('/api/v1/auth/me').set('Cookie', cookie).expect(200);
    expect(me.body.data.preferences).toEqual(preferences);
    const login = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .send({
        email: 'explorer@example.com',
        password,
      })
      .expect(200);
    expect(login.body.data.onboardingStatus).toBe('completed');
    expect(login.body.data.preferences).toEqual(preferences);
  });
  it('skips without inventing or erasing interests and supports later editing', async () => {
    const skipped = await request(app)
      .post('/api/v1/users/me/onboarding/skip')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({})
      .expect(200);
    expect(skipped.body.data.onboardingStatus).toBe('skipped');
    expect(skipped.body.data.preferences).toEqual(preferences);
    const response = await patch({
      ...preferences,
      activities: [],
      experienceLevel: null,
    }).expect(200);
    expect(response.body.data.preferences.activities).toEqual([]);
    expect(response.body.data.onboardingStatus).toBe('completed');
  });
  it('migrates v1 users without replacing their identity, hash or sessions', async () => {
    const original = JSON.parse(await readFile(path.join(directory, 'auth.json'), 'utf8'));
    const legacy = {
      schemaVersion: 1,
      users: original.users.map(
        (user: {
          id: string;

          name: string;

          email: string;

          passwordHash: string;

          createdAt: string;
        }) => ({
          id: user.id,
          name: user.name,
          email: user.email,
          passwordHash: user.passwordHash,
          createdAt: user.createdAt,
        }),
      ),
      sessions: original.sessions,
    };
    await writeFile(path.join(directory, 'auth.json'), JSON.stringify(legacy));
    const me = await request(app).get('/api/v1/auth/me').set('Cookie', cookie).expect(200);
    expect(me.body.data.firstName).toBe('Explorer');
    expect(me.body.data.onboardingStatus).toBe('pending');
    await writeFile(path.join(directory, 'auth.json'), JSON.stringify(original));
  });
});
