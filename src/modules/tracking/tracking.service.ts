import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { json, orderRecord, trackingRecord } from '../../lib/records.js';
import {
  trackingStatuses,
  type TrackingRecord,
  type Order,
} from '../commerce/commerce.schema.js';
import { env } from '../../config/env.js';
import { HttpError } from '../../utils/http-error.js';

export const demoTrackingEnabled = () =>
  env.DEMO_TRACKING === 'true' ||
  (env.DEMO_TRACKING === undefined && env.NODE_ENV !== 'production');
const interval = 20_000;

export function initialTracking(
  orderId: string,
  trackingId: string,
  now: number,
): TrackingRecord {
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

async function loadTracking(transaction: Prisma.TransactionClient, trackingId: string) {
  // Lock only this delivery while reconciling or manually advancing it.
  await transaction.$queryRaw`SELECT "trackingId" FROM "TrackingRecord" WHERE "trackingId" = ${trackingId} FOR UPDATE`;
  const row = await transaction.trackingRecord.findUniqueOrThrow({ where: { trackingId } });
  return trackingRecord(row);
}

async function saveTracking(transaction: Prisma.TransactionClient, record: TrackingRecord) {
  await transaction.trackingRecord.update({
    where: { trackingId: record.trackingId },
    data: {
      currentStage: record.currentStage,
      status: record.status,
      updatedAt: new Date(record.updatedAt),
      nextTransitionAt: record.nextTransitionAt ? new Date(record.nextTransitionAt) : null,
      milestones: json(record.milestones),
    },
  });
}

export async function publicOrder(order: Order, transaction: Prisma.TransactionClient) {
  const tracking = await loadTracking(transaction, order.trackingId);
  const previousStage = tracking.currentStage;

  reconcileTracking(tracking);

  if (previousStage !== tracking.currentStage) {
    await saveTracking(transaction, tracking);
  }
  // List public fields explicitly so ownership and retry credentials stay private.
  const address = order.shippingAddress;
  const shippingAddress = {
    id: address.id,
    label: address.label,
    fullName: address.fullName,
    phone: address.phone,
    addressLine1: address.addressLine1,
    addressLine2: address.addressLine2,
    landmark: address.landmark,
    city: address.city,
    state: address.state,
    postalCode: address.postalCode,
    country: address.country,
    isDefault: address.isDefault,
  };

  return {
    id: order.id,
    trackingId: order.trackingId,
    items: order.items,
    shippingAddress,
    originalTotalMinor: order.originalTotalMinor,
    subtotalMinor: order.subtotalMinor,
    productSavingsMinor: order.productSavingsMinor,
    couponSavingsMinor: order.couponSavingsMinor,
    deliveryChargeMinor: order.deliveryChargeMinor,
    totalSavingsMinor: order.totalSavingsMinor,
    payableMinor: order.payableMinor,
    couponCode: order.couponCode,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    placedAt: order.placedAt,
    tracking,
  };
}

export async function getTracking(userId: string, trackingId: string, expectedStage?: number) {
  if (expectedStage !== undefined && !demoTrackingEnabled()) {
    throw new HttpError(
      403,
      'DEMO_DISABLED',
      'Manual tracking is disabled in this environment.',
    );
  }

  return prisma.$transaction(async (transaction) => {
    const row = await transaction.order.findFirst({ where: { trackingId, userId } });
    if (!row) {
      throw new HttpError(
        404,
        'TRACKING_NOT_FOUND',
        'This tracking record could not be found.',
      );
    }

    const record = await loadTracking(transaction, trackingId);
    const previousStage = record.currentStage;
    reconcileTracking(record);
    const manualAdvanceRequested = expectedStage !== undefined;
    const stageChanged = record.currentStage !== expectedStage;
    const delivered = record.currentStage === 4;
    const conflict = manualAdvanceRequested && (stageChanged || delivered);

    if (expectedStage !== undefined && !conflict) {
      advanceOne(record, Date.now());
    }
    if (previousStage !== record.currentStage) {
      await saveTracking(transaction, record);
    }

    return {
      conflict,
      tracking: {
        ...record,
        order: await publicOrder(orderRecord(row), transaction),
        demoAdvanceEnabled: demoTrackingEnabled(),
        serverTime: new Date().toISOString(),
      },
    };
  });
}
