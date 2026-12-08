// Run intentionally against the local API after migrating/seeding Neon.
// This creates temporary demo records and removes only those records afterward.
import assert from 'node:assert/strict';
import { randomBytes, randomInt, randomUUID, createHmac } from 'node:crypto';
import { prisma } from '../../src/lib/prisma.js';
import { env } from '../../src/config/env.js';
import { orderSchema } from '../../src/modules/commerce/commerce.schema.js';

const origin = process.env.SMOKE_ORIGIN || 'http://localhost:5174';
const api = origin + '/api/v1';
const email = `migration-${randomUUID()}@example.invalid`;
const otherEmail = `migration-${randomUUID()}@example.invalid`;
const password = randomBytes(24).toString('hex');
const replacement = randomBytes(24).toString('hex');
let cookie = '';

async function call(method: string, path: string, body?: object, session = cookie) {
  const response = await fetch(api + path, {
    method,
    headers: {
      Origin: origin,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(session ? { Cookie: session } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json();
  return {
    status: response.status,
    data: payload.data,
    error: payload.error,
    cookie: response.headers.getSetCookie()[0]?.split(';')[0] ?? '',
  };
}

async function cleanup() {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(873210)`;
    const users = await tx.user.findMany({
      where: { email: { in: [email, otherEmail] } },
      select: { id: true },
    });
    const ids = users.map((user) => user.id);
    const orders = await tx.order.findMany({ where: { userId: { in: ids } } });

    for (const order of orders) {
      const items = orderSchema.shape.items.parse(order.items);
      for (const item of items) {
        await tx.inventory.update({
          where: { variantId: item.variantId },
          data: { quantity: { increment: item.quantity } },
        });
      }
    }

    const orderIds = orders.map((order) => order.id);
    await tx.couponRedemption.deleteMany({ where: { orderId: { in: orderIds } } });
    await tx.trackingRecord.deleteMany({ where: { orderId: { in: orderIds } } });
    await tx.order.deleteMany({ where: { id: { in: orderIds } } });
    await tx.user.deleteMany({ where: { id: { in: ids } } });
  });
}

try {
  const registration = await call('POST', '/auth/register', {
    firstName: 'Migration',
    lastName: 'Demo',
    email,
    password,
    confirmPassword: password,
  });
  assert.equal(registration.status, 201, 'registration');
  cookie = registration.cookie;
  assert.ok(cookie, 'session cookie');

  assert.equal(
    (await call('PATCH', '/users/me/profile', { firstName: 'Neon', lastName: 'Demo' })).status,
    200,
    'profile update',
  );
  assert.equal((await call('GET', '/auth/me')).data.firstName, 'Neon', 'session restore');
  assert.equal(
    (await call('PATCH', '/users/me/profile', { firstName: ' ', lastName: 'Demo' })).status,
    400,
    'profile validation',
  );
  assert.equal(
    (
      await call('PATCH', '/users/me/preferences', {
        activities: [],
        conditions: [],
        seasons: [],
        tripDuration: [],
        collectionGroups: [],
        experienceLevel: null,
      })
    ).status,
    200,
    'preferences',
  );

  const address = await call('POST', '/users/me/addresses', {
    label: 'home',
    fullName: 'Migration Demo',
    phone: '9876543210',
    addressLine1: '14 Demo Road',
    addressLine2: '',
    landmark: '',
    city: 'Delhi',
    state: 'Delhi',
    postalCode: '110001',
    country: 'IN',
    isDefault: true,
  });
  assert.equal(address.status, 201, 'address creation');
  assert.equal(
    (await call('PATCH', '/users/me/addresses/' + address.data.id, { fullName: 'Neon Demo' }))
      .status,
    200,
    'address editing',
  );

  const product = await call('GET', '/products/strata-shell');
  const variant = product.data.variants.find(
    (item: { availableStock: number }) => item.availableStock > 0,
  );
  assert.ok(variant, 'available variant');
  const items = [{ variantId: variant.id, quantity: 1 }];
  const offers = await call('POST', '/coupons/available', { items });
  assert.equal(offers.status, 200, 'coupon discovery');
  const couponCode = offers.data.offers.find(
    (offer: { eligible: boolean }) => offer.eligible,
  )?.code;
  const quoteInput = { items, ...(couponCode ? { couponCode } : {}) };
  if (couponCode) {
    assert.equal(
      (await call('POST', '/coupons/validate', quoteInput)).data.eligible,
      true,
      'coupon validation',
    );
  }
  const quote = await call('POST', '/cart/quote', quoteInput);
  assert.equal(quote.status, 200, 'quote');
  assert.equal(quote.data.canCheckout, true, 'checkout eligibility');

  const purchase = {
    ...quoteInput,
    addressId: address.data.id,
    paymentMethod: 'cod',
    idempotencyKey: randomUUID(),
    quoteToken: quote.data.quoteToken,
  };
  const placed = await call('POST', '/orders', purchase);
  assert.equal(placed.status, 201, 'order placement');
  assert.equal(placed.data.payableMinor, quote.data.payableMinor, 'server pricing');
  assert.equal((await call('POST', '/orders', purchase)).status, 200, 'idempotent replay');
  assert.equal(
    (
      await call('POST', '/orders', {
        ...purchase,
        items: [{ variantId: variant.id, quantity: 2 }],
      })
    ).status,
    409,
    'changed replay',
  );
  assert.equal((await call('GET', '/orders')).data.length, 1, 'order history');
  assert.equal((await call('GET', '/orders/' + placed.data.id)).status, 200, 'order detail');
  const tracking = await call('GET', '/tracking/' + placed.data.trackingId);
  assert.equal(tracking.status, 200, 'tracking');
  const advanced = await call('POST', '/tracking/' + placed.data.trackingId + '/advance', {
    expectedStage: tracking.data.currentStage,
  });
  assert.ok([200, 409].includes(advanced.status), 'tracking advance');
  assert.equal(
    (await call('GET', '/products/strata-shell')).data.variants.find(
      (item: { id: string }) => item.id === variant.id,
    ).availableStock,
    variant.availableStock - 1,
    'stock decrement',
  );

  const other = await call(
    'POST',
    '/auth/register',
    {
      firstName: 'Other',
      lastName: 'Demo',
      email: otherEmail,
      password,
      confirmPassword: password,
    },
    '',
  );
  assert.equal(other.status, 201, 'second account');
  assert.equal(
    (await call('GET', '/orders/' + placed.data.id, undefined, other.cookie)).status,
    404,
    'order ownership',
  );

  // Exercise recovery verification without sending any real email.
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const codeHash = createHmac('sha256', env.RESET_HMAC_SECRET ?? env.JWT_SECRET)
    .update(`password-reset:${registration.data.id}:${code}`)
    .digest('hex');
  await prisma.passwordReset.create({
    data: {
      id: randomUUID(),
      userId: registration.data.id,
      codeHash,
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  const wrongCode = code === '000000' ? '000001' : '000000';
  assert.equal(
    (
      await call(
        'POST',
        '/auth/reset-password',
        { email, code: wrongCode, password: replacement, confirmPassword: replacement },
        '',
      )
    ).status,
    400,
    'wrong recovery code',
  );
  assert.equal(
    (await prisma.passwordReset.findUniqueOrThrow({ where: { userId: registration.data.id } }))
      .attempts,
    1,
    'failed attempt persisted',
  );
  assert.equal(
    (
      await call(
        'POST',
        '/auth/reset-password',
        { email, code, password: replacement, confirmPassword: replacement },
        '',
      )
    ).status,
    200,
    'password reset',
  );
  assert.equal((await call('GET', '/auth/me')).status, 401, 'old session revoked');
  const login = await call('POST', '/auth/login', { email, password: replacement }, '');
  assert.equal(login.status, 200, 'login with new password');
  assert.equal((await call('POST', '/auth/logout', {}, login.cookie)).status, 200, 'logout');

  console.log(
    'Database smoke passed: auth/profile/preferences, addresses, coupons, quote, purchase/replay, ownership, inventory, tracking and recovery verification. No email sent.',
  );
} finally {
  try {
    await cleanup();
    console.log('Temporary demo accounts/orders removed; their purchased inventory restored.');
  } finally {
    await prisma.$disconnect();
  }
}
