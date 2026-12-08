import { prisma } from '../../../src/lib/prisma.js';
import { readDatabaseSnapshot, restoreDatabaseSnapshot } from '../../helpers/database.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';

let app: Express;
let baseline: string;
const cookies: string[] = [];
const addressIds: string[] = [];
const origin = 'http://localhost:5173';
const delivery = {
  label: 'home',
  fullName: 'Trail Tester',
  phone: '+91 98765 43210',
  addressLine1: '14 Forest Road',
  addressLine2: '',
  landmark: '',
  city: 'Delhi',
  state: 'Delhi',
  postalCode: '110001',
  country: 'IN',
  isDefault: true,
};
const lines = [
  {
    variantId: 'wyld-01-lichen-l',
    quantity: 1,
  },
];
const post = (url: string, body: object, user = 0) =>
  request(app)
    .post(`/api/v1${url}`)
    .set('Origin', origin)
    .set('Cookie', cookies[user] ?? '')
    .send(body);
const quote = async (items = lines, user = 0, couponCode?: string) =>
  (
    await post(
      '/cart/quote',
      {
        items,
        ...(couponCode ? { couponCode } : {}),
      },
      user,
    ).expect(200)
  ).body.data;

async function purchase(items = lines, user = 0, couponCode?: string) {
  const current = await quote(items, user, couponCode);
  return {
    items,
    addressId: addressIds[user],
    paymentMethod: 'cod',
    idempotencyKey: randomUUID(),
    quoteToken: current.quoteToken,
    ...(couponCode ? { couponCode } : {}),
  };
}

beforeAll(async () => {
  app = (await import('../../../src/app.js')).default;

  for (let index = 0; index < 2; index++) {
    const response = await post('/auth/register', {
      firstName: 'Trail',
      lastName: 'Tester',
      email: `buyer-${index}@example.com`,
      password: 'A strong passphrase!',
      confirmPassword: 'A strong passphrase!',
    }).expect(201);
    cookies.push(response.headers['set-cookie']![0]!.split(';')[0]!);
    addressIds.push(
      (await post('/users/me/addresses', delivery, index).expect(201)).body.data.id,
    );
  }
  baseline = await readDatabaseSnapshot();
});

beforeEach(async () => {
  vi.restoreAllMocks();
  await restoreDatabaseSnapshot(baseline);
});

afterAll(async () => {
  vi.restoreAllMocks();
});

describe('cart and coupons', () => {
  it('quotes guests using shared selling prices and centralized delivery', async () => {
    const result = await post('/cart/quote', { items: lines }, 99).expect(200);
    expect(result.headers['cache-control']).toBe('no-store');
    expect(result.body.data.canCheckout).toBe(true);
    expect(result.body.data.subtotalMinor).toBe(result.body.data.items[0].unitPriceMinor);
    expect(result.body.data.deliveryChargeMinor).toBe(0);
    const detail = (await request(app).get('/api/v1/products/strata-shell')).body.data;
    expect(result.body.data.items[0].unitPriceMinor).toBe(
      detail.variants.find((variant: { id: string }) => variant.id === lines[0]!.variantId)
        .priceMinor,
    );
  });

  it('preserves and reports sold-out, removed, excessive and duplicate lines', async () => {
    expect(
      (
        await quote([
          {
            variantId: 'missing',
            quantity: 1,
          },
        ])
      ).issues[0].code,
    ).toBe('UNAVAILABLE_PRODUCT');
    expect(
      (
        await quote([
          {
            variantId: 'wyld-01-lichen-m',
            quantity: 1,
          },
        ])
      ).canCheckout,
    ).toBe(false);
    expect(
      (
        await quote([
          {
            ...lines[0]!,
            quantity: 999,
          },
        ])
      ).issues[0].code,
    ).toBe('QUANTITY_LIMIT');
    expect((await quote([...lines, ...lines])).issues[0].code).toBe('DUPLICATE_VARIANT');
    expect((await quote([])).canCheckout).toBe(false);
    await post('/cart/quote', {
      items: [
        {
          ...lines[0],
          quantity: 1.5,
        },
      ],
    }).expect(400);
  });

  it('discovers locked and expired offers and recommends the greatest saving', async () => {
    const result = (await post('/coupons/available', { items: lines })).body.data;
    expect(
      result.offers.find((offer: { code: string }) => offer.code === 'OLDTRAIL').reason,
    ).toContain('expired');
    expect(
      result.offers.find((offer: { code: string }) => offer.code === 'EXPEDITION').eligible,
    ).toBe(false);
    const best = Math.max(
      ...result.offers.map((offer: { savingsMinor: number }) => offer.savingsMinor),
    );
    expect(
      result.offers.find((offer: { code: string }) => offer.code === result.recommendedCode)
        .savingsMinor,
    ).toBe(best);
    const guest = (
      await post(
        '/coupons/validate',
        {
          items: lines,
          couponCode: 'FIRSTTRAIL',
        },
        99,
      )
    ).body.data;
    expect(guest.eligible).toBe(false);
    expect(guest.reason).toContain('Sign in');
    expect((await quote(lines, 0, 'OLDTRAIL')).couponSavingsMinor).toBe(0);
    expect((await quote(lines, 0, 'BADCODE')).canCheckout).toBe(false);
  });

  it('calculates category-only savings and does not consume coupons on selection', async () => {
    const input = {
      items: [
        ...lines,
        {
          variantId: 'wyld-24-obsidian-one',
          quantity: 1,
        },
      ],
      couponCode: 'GEARUP',
    };
    const first = (await post('/cart/quote', input)).body.data;
    expect(first.couponSavingsMinor).toBe(Math.round(first.items[0].unitPriceMinor * 0.1));
    expect((await post('/cart/quote', input)).body.data.couponSavingsMinor).toBe(
      first.couponSavingsMinor,
    );
    expect(JSON.parse(await readDatabaseSnapshot()).couponRedemptions).toHaveLength(0);
  });
});

describe('addresses and orders', () => {
  it('keeps one default address when two default addresses are saved concurrently', async () => {
    const responses = await Promise.all([
      post('/users/me/addresses', { ...delivery, label: 'work' }),
      post('/users/me/addresses', { ...delivery, label: 'other' }),
    ]);

    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    const addresses = await request(app)
      .get('/api/v1/users/me/addresses')
      .set('Cookie', cookies[0]!)
      .expect(200);

    expect(addresses.body.data).toHaveLength(3);
    expect(
      addresses.body.data.filter((address: { isDefault: boolean }) => address.isDefault),
    ).toHaveLength(1);
  });

  it('keeps purchase snapshots private and unchanged after a profile edit', async () => {
    const created = await post('/orders', await purchase()).expect(201);
    const addressBefore = created.body.data.shippingAddress;

    await request(app)
      .patch('/api/v1/users/me/profile')
      .set('Origin', origin)
      .set('Cookie', cookies[0]!)
      .send({ firstName: 'Changed', lastName: 'Name' })
      .expect(200);

    const restored = await request(app)
      .get(`/api/v1/orders/${created.body.data.id}`)
      .set('Cookie', cookies[0]!)
      .expect(200);

    expect(restored.body.data.shippingAddress).toEqual(addressBefore);
    expect(restored.body.data.userId).toBeUndefined();
    expect(restored.body.data.shippingAddress.userId).toBeUndefined();
    expect(restored.body.data.idempotencyKey).toBeUndefined();
    expect(restored.body.data.requestFingerprint).toBeUndefined();
  });

  it('preserves optional address details when only changing the default flag', async () => {
    const saved = (
      await post('/users/me/addresses', {
        ...delivery,
        addressLine2: 'Floor 2',
        landmark: 'Near the park',
        isDefault: false,
      })
    ).body.data;
    const changed = (
      await request(app)
        .patch(`/api/v1/users/me/addresses/${saved.id}`)
        .set('Origin', origin)
        .set('Cookie', cookies[0]!)
        .send({ isDefault: true })
        .expect(200)
    ).body.data;
    expect(changed.addressLine2).toBe('Floor 2');
    expect(changed.landmark).toBe('Near the park');
  });

  it('replays simultaneous identical purchases without double stock or redemption', async () => {
    const input = await purchase(lines, 0, 'FIRSTTRAIL');
    const results = await Promise.all([post('/orders', input), post('/orders', input)]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 201]);
    const store = JSON.parse(await readDatabaseSnapshot());
    expect(store.orders).toHaveLength(1);
    expect(store.couponRedemptions).toHaveLength(1);
    await post('/orders', {
      ...input,
      payableMinor: 1,
    }).expect(400);
  });

  it('rejects a quote after expiry instead of silently placing a changed purchase', async () => {
    const input = await purchase();
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 5 * 60_000 + 1);
    await post('/orders', input).expect(409);
    expect(JSON.parse(await readDatabaseSnapshot()).orders).toHaveLength(0);
  });
  it('enforces address ownership, validation and a single default', async () => {
    await post('/users/me/addresses', {
      ...delivery,
      postalCode: '123',
    }).expect(400);
    await request(app)
      .patch(`/api/v1/users/me/addresses/${addressIds[0]}`)
      .set('Origin', origin)
      .set('Cookie', cookies[1]!)
      .send({ city: 'Mumbai' })
      .expect(404);
    const second = (
      await post('/users/me/addresses', {
        ...delivery,
        label: 'work',
      })
    ).body.data;
    const all = (
      await request(app).get('/api/v1/users/me/addresses').set('Cookie', cookies[0]!)
    ).body.data;
    expect(all.filter((address: { isDefault: boolean }) => address.isDefault)).toHaveLength(1);
    await request(app)
      .delete(`/api/v1/users/me/addresses/${second.id}`)
      .set('Origin', origin)
      .set('Cookie', cookies[0]!)
      .send({})
      .expect(200);
    expect(
      (await request(app).get('/api/v1/users/me/addresses').set('Cookie', cookies[0]!)).body
        .data[0].isDefault,
    ).toBe(true);
  });

  it('requires authentication and refuses another users address', async () => {
    const input = await purchase();
    await post('/orders', input, 99).expect(401);
    await post('/orders', {
      ...input,
      addressId: addressIds[1],
    }).expect(404);
  });

  it('creates an atomic snapshot, deducts stock once and replays duplicate keys', async () => {
    const input = await purchase(lines, 0, 'FIRSTTRAIL');
    const created = (await post('/orders', input).expect(201)).body.data;
    expect(created.id).toBe('WYLD-ORD-000001');
    expect(created.trackingId).toBe('WYLD-TRK-000001');
    expect(created.couponSavingsMinor).toBeGreaterThan(0);
    expect(created.requestFingerprint).toBeUndefined();
    expect(created.idempotencyKey).toBeUndefined();
    await post('/orders', input).expect(200);
    await post('/orders', {
      ...input,
      items: [
        {
          ...lines[0],
          quantity: 2,
        },
      ],
    }).expect(409);
    const store = JSON.parse(await readDatabaseSnapshot());
    expect(store.orders).toHaveLength(1);
    expect(store.trackingRecords).toHaveLength(1);
    expect(store.couponRedemptions).toHaveLength(1);
    await request(app)
      .get(`/api/v1/orders/${created.id}`)
      .set('Cookie', cookies[1]!)
      .expect(404);
    await request(app)
      .patch(`/api/v1/users/me/addresses/${addressIds[0]}`)
      .set('Origin', origin)
      .set('Cookie', cookies[0]!)
      .send({ city: 'Mumbai' })
      .expect(200);
    const restored = (
      await request(app).get(`/api/v1/orders/${created.id}`).set('Cookie', cookies[0]!)
    ).body.data;
    expect(restored.shippingAddress.city).toBe('Delhi');
    expect((await quote(lines, 0, 'FIRSTTRAIL')).canCheckout).toBe(false);
    expect(
      (
        await post('/coupons/validate', {
          items: lines,
          couponCode: 'TRAILAGAIN',
        })
      ).body.data.eligible,
    ).toBe(true);
  });

  it('serializes competing purchases of the final available unit', async () => {
    const lastUnit = [
      {
        variantId: 'wyld-24-obsidian-one',
        quantity: 1,
      },
    ];
    const first = await purchase(lastUnit, 0);
    const second = await purchase(lastUnit, 1);
    const responses = await Promise.all([
      post('/orders', first, 0),
      post('/orders', second, 1),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    const store = JSON.parse(await readDatabaseSnapshot());
    expect(store.inventory['wyld-24-obsidian-one']).toBe(0);
    expect(store.orders).toHaveLength(1);
  });

  it('rejects tampered quotes and rolls back stock/order writes after a database failure', async () => {
    const input = await purchase();
    await post('/orders', {
      ...input,
      quoteToken: 'tampered',
    }).expect(409);
    const original = await readDatabaseSnapshot();
    // Fail after stock/order writes to prove the database transaction rolls them back.
    await prisma.$executeRawUnsafe(
      `CREATE FUNCTION test_reject_tracking() RETURNS trigger LANGUAGE plpgsql AS $regression$ BEGIN RAISE EXCEPTION 'forced regression failure'; END $regression$`,
    );
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER test_reject_tracking BEFORE INSERT ON "TrackingRecord" FOR EACH ROW EXECUTE FUNCTION test_reject_tracking()`,
    );
    try {
      await post('/orders', input).expect(500);
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER test_reject_tracking ON "TrackingRecord"');
      await prisma.$executeRawUnsafe('DROP FUNCTION test_reject_tracking()');
    }

    expect(JSON.parse(await readDatabaseSnapshot())).toEqual(JSON.parse(original));
    await post('/orders', input).expect(201);
  });
});

describe('persisted tracking', () => {
  it('advances only once for competing manual requests and supports disabling demo controls', async () => {
    const order = (await post('/orders', await purchase()).expect(201)).body.data;
    const results = await Promise.all([
      post(`/tracking/${order.trackingId}/advance`, { expectedStage: 0 }),
      post(`/tracking/${order.trackingId}/advance`, { expectedStage: 0 }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    const { env } = await import('../../../src/config/env.js');
    const previous = env.DEMO_TRACKING;
    env.DEMO_TRACKING = 'false';
    try {
      await post(`/tracking/${order.trackingId}/advance`, { expectedStage: 1 }).expect(403);
    } finally {
      env.DEMO_TRACKING = previous;
    }
  });
  it('advances through the API, handles stale stages and catches up after downtime', async () => {
    const order = (await post('/orders', await purchase()).expect(201)).body.data;
    await request(app)
      .get(`/api/v1/tracking/${order.trackingId}`)
      .set('Cookie', cookies[1]!)
      .expect(404);
    const started = Date.parse(order.placedAt);
    vi.spyOn(Date, 'now').mockReturnValue(started + 20_001);
    const conflict = await post(`/tracking/${order.trackingId}/advance`, {
      expectedStage: 0,
    }).expect(409);
    expect(conflict.body.data.currentStage).toBe(1);
    const advanced = await post(`/tracking/${order.trackingId}/advance`, {
      expectedStage: 1,
    }).expect(200);
    expect(advanced.body.data.currentStage).toBe(2);
    const persisted = JSON.parse(await readDatabaseSnapshot());
    expect(persisted.trackingRecords[0].currentStage).toBe(2);
    vi.mocked(Date.now).mockReturnValue(started + 100_000);
    const delivered = (
      await request(app)
        .get(`/api/v1/tracking/${order.trackingId}`)
        .set('Cookie', cookies[0]!)
        .expect(200)
    ).body.data;
    expect(delivered.currentStage).toBe(4);
    expect(delivered.milestones).toHaveLength(5);
    expect(delivered.nextTransitionAt).toBeNull();
    expect(
      (await request(app).get('/api/v1/orders').set('Cookie', cookies[0]!)).body.data[0]
        .tracking.status,
    ).toBe('delivered');
    await post(`/tracking/${order.trackingId}/advance`, { expectedStage: 4 }).expect(409);
  });
});
