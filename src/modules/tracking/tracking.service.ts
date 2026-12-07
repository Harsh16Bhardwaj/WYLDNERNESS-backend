import type { AuthStore } from '../../repositories/auth.repository.js';
import { mutateStore } from '../../repositories/auth.repository.js';
import { trackingStatuses, type TrackingRecord, type Order } from '../commerce/commerce.schema.js';
import { env } from '../../config/env.js';
import { HttpError } from '../../utils/http-error.js';

export const demoTrackingEnabled = () =>
  env.DEMO_TRACKING === 'true' ||
  (env.DEMO_TRACKING === undefined && env.NODE_ENV !== 'production');
const interval = 20_000;

export function initialTracking(orderId: string, trackingId: string, now: number): TrackingRecord {
  const reachedAt = new Date(now).toISOString();
  return {
    trackingId,
    orderId,
    currentStage: 0,
    status: 'maharashtra_distributor',
    nextTransitionAt: new Date(now + interval).toISOString(),
    updatedAt: reachedAt,
    milestones: [
      {
        status: 'maharashtra_distributor',
        reachedAt,
      },
    ],
  };
}

function advanceOne(record: TrackingRecord, now: number) {
  if (record.currentStage === 4) {
    return;
  }
  record.currentStage += 1;
  record.status = trackingStatuses[record.currentStage]!;
  record.updatedAt = new Date(now).toISOString();
  record.milestones.push({
    status: record.status,
    reachedAt: record.updatedAt,
  });
  record.nextTransitionAt =
    record.currentStage === 4 ? null : new Date(now + interval).toISOString();
}

// Catch up using persisted due times, including every stage missed during a restart.
export function reconcileTracking(record: TrackingRecord, now = Date.now()) {
  while (record.nextTransitionAt && Date.parse(record.nextTransitionAt) <= now) {
    advanceOne(record, Date.parse(record.nextTransitionAt));
  }
  return record;
}

export function publicOrder(order: Order, store: AuthStore) {
  const {
    userId: _userId,
    idempotencyKey: _key,
    requestFingerprint: _fingerprint,
    ...details
  } = order;
  const { userId: _addressUserId, ...shippingAddress } = details.shippingAddress;
  const tracking = store.trackingRecords.find((record) => record.trackingId === order.trackingId)!;
  return {
    ...details,
    shippingAddress,
    tracking: reconcileTracking(tracking),
  };
}

export async function getTracking(userId: string, trackingId: string, expectedStage?: number) {
  if (expectedStage !== undefined && !demoTrackingEnabled()) {
    throw new HttpError(403, 'DEMO_DISABLED', 'Manual tracking is disabled in this environment.');
  }

  return mutateStore((store) => {
    const order = store.orders.find(
      (order) => order.trackingId === trackingId && order.userId === userId,
    );
    if (!order) {
      throw new HttpError(404, 'TRACKING_NOT_FOUND', 'This tracking record could not be found.');
    }
    const record = store.trackingRecords.find((record) => record.trackingId === trackingId)!;
    reconcileTracking(record);
    const conflict =
      expectedStage !== undefined &&
      (record.currentStage !== expectedStage || record.currentStage === 4);

    if (expectedStage !== undefined && !conflict) {
      advanceOne(record, Date.now());
    }

    // Return conflicts after committing any automatic transitions already due.
    return {
      conflict,
      tracking: {
        ...record,
        order: publicOrder(order, store),
        demoAdvanceEnabled: demoTrackingEnabled(),
        serverTime: new Date().toISOString(),
      },
    };
  });
}
