import { prisma } from '../../../src/lib/prisma.js';
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';

let app: Express;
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
  it('updates profile names without replacing identity, credentials or preferences', async () => {
    const original = await prisma.user.findUniqueOrThrow({
      where: { email: 'explorer@example.com' },
    });
    const response = await request(app)
      .patch('/api/v1/users/me/profile')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({ firstName: ' Updated ', lastName: 'Explorer' })
      .expect(200);

    expect(response.body.data.name).toBe('Updated Explorer');
    expect(response.body.data.id).toBe(original.id);
    expect(response.body.data.passwordHash).toBeUndefined();
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: original.id } });
    expect(saved.passwordHash).toBe(original.passwordHash);
    expect(saved.preferences).toEqual(original.preferences);
    await request(app).get('/api/v1/auth/me').set('Cookie', cookie).expect(200);
  });

  it('requires a session to edit the profile', async () => {
    await request(app)
      .patch('/api/v1/users/me/profile')
      .set('Origin', origin)
      .send({ firstName: 'Another', lastName: 'Person' })
      .expect(401);
  });

  it('rejects invalid names and attempts to change protected account fields', async () => {
    const invalidBodies = [
      { firstName: ' ', lastName: 'Explorer' },
      { firstName: 'x'.repeat(81), lastName: 'Explorer' },
      { firstName: 'Updated', lastName: 'Explorer', email: 'other@example.com' },
      { firstName: 'Updated', lastName: 'Explorer', tokenVersion: 0 },
    ];

    for (const body of invalidBodies) {
      await request(app)
        .patch('/api/v1/users/me/profile')
        .set('Origin', origin)
        .set('Cookie', cookie)
        .send(body)
        .expect(400);
    }

    const saved = await prisma.user.findUniqueOrThrow({
      where: { email: 'explorer@example.com' },
    });
    expect(saved.name).toBe('Updated Explorer');
  });
});
