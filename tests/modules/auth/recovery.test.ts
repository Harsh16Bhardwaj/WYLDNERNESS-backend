import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import type { Express } from 'express';

const mail = vi.hoisted(() => ({ send: vi.fn(async (_email: string, _code: string) => {}) }));

vi.mock('../../../src/services/email.service.js', () => ({
  requireEmailConfiguration: () => {},
  sendRecoveryCode: mail.send,
}));

let app: Express;
let directory: string;
let email = '';
let cookie = '';
let now = Date.now();
let count = 0;

const origin = 'http://localhost:5173';

const password = 'Original passphrase!';

const replacement = 'My new passphrase!';

const post = (route: string, data: object) =>
  request(app).post(`/api/v1/auth/${route}`).set('Origin', origin).send(data);

const lastCode = () => mail.send.mock.calls.at(-1)![1];

beforeAll(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'wylderness-recovery-'));
  process.env.DATA_DIR = directory;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  app = (await import('../../../src/app.js')).default;
});

beforeEach(async () => {
  email = `recover-${++count}@example.com`;
  mail.send.mockClear();
  const registered = await post('register', {
    firstName: 'Recovery',
    lastName: 'Tester',
    email,
    password,
    confirmPassword: password,
  }).expect(201);
  cookie = registered.headers['set-cookie']![0]!.split(';')[0]!;
});

afterAll(async () => {
  vi.useRealTimers();
  await rm(directory, {
    recursive: true,
    force: true,
  });
});

describe('email code recovery', () => {
  it('uses generic responses, HMAC-only storage and a resend cooldown', async () => {
    const known = await post('forgot-password', { email }).expect(200);
    const unknown = await post('forgot-password', { email: 'unknown@example.com' }).expect(200);
    expect(known.body).toEqual(unknown.body);
    expect(mail.send).toHaveBeenCalledTimes(1);
    const store = JSON.parse(await readFile(path.join(directory, 'auth.json'), 'utf8'));
    expect(store.passwordResets[0].codeHash).toHaveLength(64);
    expect(store.passwordResets[0].code).toBeUndefined();
    await post('forgot-password', { email }).expect(200);
    expect(mail.send).toHaveBeenCalledTimes(1);
  });
  it('replaces the password once and revokes existing sessions', async () => {
    await post('forgot-password', { email }).expect(200);
    const code = lastCode();
    await post('reset-password', {
      email,
      code,
      password: replacement,
      confirmPassword: replacement,
    }).expect(200);
    await request(app).get('/api/v1/auth/me').set('Cookie', cookie).expect(401);
    await post('login', {
      email,
      password,
    }).expect(401);
    await post('login', {
      email,
      password: replacement,
    }).expect(200);
    await post('reset-password', {
      email,
      code,
      password: replacement,
      confirmPassword: replacement,
    }).expect(400);
  });
  it('expires a code after ten minutes', async () => {
    await post('forgot-password', { email }).expect(200);
    const code = lastCode();
    now += 600_001;
    vi.setSystemTime(now);
    await post('reset-password', {
      email,
      code,
      password: replacement,
      confirmPassword: replacement,
    }).expect(400);
  });
  it('locks a code after five attempts, including across disk reloads', async () => {
    await post('forgot-password', { email }).expect(200);
    const code = lastCode();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      await post('reset-password', {
        email,
        code: wrong,
        password: replacement,
        confirmPassword: replacement,
      }).expect(400);
    }
    await post('reset-password', {
      email,
      code,
      password: replacement,
      confirmPassword: replacement,
    }).expect(400);
    const store = JSON.parse(await readFile(path.join(directory, 'auth.json'), 'utf8'));
    expect(
      store.passwordResets.find((item: { userId: string }) => item.userId === store.users.at(-1).id)
        .attempts,
    ).toBe(5);
  });
  it('invalidates the previous code when a new code is issued', async () => {
    await post('forgot-password', { email }).expect(200);
    const old = lastCode();
    now += 60_001;
    vi.setSystemTime(now);
    await post('forgot-password', { email }).expect(200);
    const current = lastCode();
    const store = JSON.parse(await readFile(path.join(directory, 'auth.json'), 'utf8'));
    expect(
      store.passwordResets.filter(
        (item: { userId: string }) => item.userId === store.users.at(-1).id,
      ),
    ).toHaveLength(1);
    if (old !== current) {
      await post('reset-password', {
        email,
        code: old,
        password: replacement,
        confirmPassword: replacement,
      }).expect(400);
    }
    await post('reset-password', {
      email,
      code: current,
      password: replacement,
      confirmPassword: replacement,
    }).expect(200);
  });
  it('rejects cross-user codes and mismatched password confirmation', async () => {
    await post('forgot-password', { email }).expect(200);
    const code = lastCode();
    await post('reset-password', {
      email: 'another@example.com',
      code,
      password: replacement,
      confirmPassword: replacement,
    }).expect(400);
    await post('reset-password', {
      email,
      code,
      password: replacement,
      confirmPassword: 'different',
    }).expect(400);
  });
  it('reports SMTP failure and removes the undelivered code', async () => {
    mail.send.mockRejectedValueOnce(new Error('transport unavailable'));
    await post('forgot-password', { email }).expect(503);
    const store = JSON.parse(await readFile(path.join(directory, 'auth.json'), 'utf8'));
    expect(
      store.passwordResets.some(
        (item: { userId: string }) => item.userId === store.users.at(-1).id,
      ),
    ).toBe(false);
  });
  it('limits account recovery requests across resend cooldowns', async () => {
    const { requestRecovery } = await import('../../../src/modules/auth/recovery.service.js');
    for (let index = 0; index < 6; index++) {
      await requestRecovery(email);
      now += 60_001;
      vi.setSystemTime(now);
    }
    expect(mail.send).toHaveBeenCalledTimes(5);
  });
  it('consumes a code only once under concurrent resets', async () => {
    const { requestRecovery, resetPassword } = await import(
      '../../../src/modules/auth/recovery.service.js'
    );
    await requestRecovery(email);
    const code = lastCode();
    const results = await Promise.allSettled([
      resetPassword(email, code, replacement),
      resetPassword(email, code, replacement),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const store = JSON.parse(await readFile(path.join(directory, 'auth.json'), 'utf8'));
    expect(store.users.at(-1).tokenVersion).toBe(1);
  });
});
