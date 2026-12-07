import { describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import { env } from '../src/config/env.js';

describe('backend foundation', () => {
  it('responds to health with security headers and no framework disclosure', async () => {
    const response = await request(app).get('/health').expect(200);
    expect(response.body).toEqual({ status: 'ok' });
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(response.headers['content-security-policy']).toBeDefined();
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('allows credentialed requests from the configured frontend', async () => {
    const response = await request(app)
      .get('/health')
      .set('Origin', env.FRONTEND_ORIGIN)
      .expect(200);
    expect(response.headers['access-control-allow-origin']).toBe(env.FRONTEND_ORIGIN);
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  it('handles preflight before the JSON requirement', async () => {
    const response = await request(app)
      .options('/api/v1/orders')
      .set('Origin', env.FRONTEND_ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,idempotency-key')
      .expect(204);
    expect(response.headers['access-control-allow-headers']).toContain('Idempotency-Key');
  });

  it('rejects an untrusted browser origin', async () => {
    const response = await request(app)
      .post('/api/v1/orders')
      .set('Origin', 'https://untrusted.example')
      .send({})
      .expect(403);
    expect(response.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rejects non-JSON mutation requests', async () => {
    const response = await request(app)
      .post('/api/v1/orders')
      .type('form')
      .send({ name: 'Example' })
      .expect(415);
    expect(response.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('returns a safe, structured error for invalid JSON', async () => {
    const response = await request(app)
      .post('/api/v1/orders')
      .type('json')
      .send('{"privateInput":')
      .expect(400);
    expect(response.body).toEqual({
      error: {
        code: 'INVALID_JSON',
        message: 'Send valid JSON.',
      },
    });
  });

  it('rejects request bodies over the configured limit', async () => {
    const response = await request(app)
      .post('/api/v1/orders')
      .send({ value: 'x'.repeat(102_400) })
      .expect(413);
    expect(response.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('returns JSON 404s without exposing internal details', async () => {
    const response = await request(app).get('/api/v1/not-implemented').expect(404);
    expect(response.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'The requested route was not found.',
      },
    });
  });
});
