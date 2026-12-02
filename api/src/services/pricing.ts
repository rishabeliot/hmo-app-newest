import { db } from '../../../lib/db';
import { ticketStages, ticketPackages, ticketTypes, priceMatrix, events } from '../../../lib/db/schema';
import { eq, and, lte, gt, asc, sql } from 'drizzle-orm';

export interface ResolvedPrice {
  price: number;        // total price in paise
  unitPrice: number;    // per-ticket price in paise
  attendeeCount: number;
  stageId: string | null;
  packageId: string | null;
  typeId: string | null;
  stageName: string | null;
  packageName: string | null;
  typeName: string | null;
}

export async function resolvePrice(params: {
  eventId: string;
  packageId?: string | null;
  typeId?: string | null;
  now?: Date;
}): Promise<ResolvedPrice> {
  const { eventId, packageId, typeId, now = new Date() } = params;

  // 1. Find active stage
  const [activeStage] = await db
    .select()
    .from(ticketStages)
    .where(
      and(
        eq(ticketStages.eventId, eventId),
        lte(ticketStages.startsAt, now),
        gt(ticketStages.endsAt, now),
      )
    )
    .orderBy(asc(ticketStages.sortOrder))
    .limit(1);

  const stageId = activeStage?.id ?? null;

  // 2. Validate package
  let attendeeCount = 1;
  let resolvedPackageId: string | null = null;
  let packageName: string | null = null;
  if (packageId) {
    const [pkg] = await db
      .select()
      .from(ticketPackages)
      .where(and(eq(ticketPackages.id, packageId), eq(ticketPackages.eventId, eventId)));
    if (!pkg) throw new Error('Invalid package_id for this event');
    attendeeCount = pkg.attendeeCount;
    resolvedPackageId = pkg.id;
    packageName = pkg.name;
  }

  // 3. Validate type
  let resolvedTypeId: string | null = null;
  let typeName: string | null = null;
  if (typeId) {
    const [typ] = await db
      .select()
      .from(ticketTypes)
      .where(and(eq(ticketTypes.id, typeId), eq(ticketTypes.eventId, eventId)));
    if (!typ) throw new Error('Invalid type_id for this event');
    resolvedTypeId = typ.id;
    typeName = typ.name;
  }

  // 4. Query price matrix using IS NOT DISTINCT FROM for nullable columns
  const [matrixRow] = await db
    .select()
    .from(priceMatrix)
    .where(
      and(
        eq(priceMatrix.eventId, eventId),
        stageId
          ? eq(priceMatrix.stageId, stageId)
          : sql`${priceMatrix.stageId} IS NULL`,
        resolvedPackageId
          ? eq(priceMatrix.packageId, resolvedPackageId)
          : sql`${priceMatrix.packageId} IS NULL`,
        resolvedTypeId
          ? eq(priceMatrix.typeId, resolvedTypeId)
          : sql`${priceMatrix.typeId} IS NULL`,
      )
    );

  if (matrixRow) {
    return {
      price: matrixRow.price,
      unitPrice: Math.round(matrixRow.price / attendeeCount),
      attendeeCount,
      stageId,
      packageId: resolvedPackageId,
      typeId: resolvedTypeId,
      stageName: activeStage?.name ?? null,
      packageName,
      typeName,
    };
  }

  // 5. Fallback to event default price
  const [event] = await db
    .select({ defaultTicketPrice: events.defaultTicketPrice })
    .from(events)
    .where(eq(events.id, eventId));

  if (!event) throw new Error('Event not found');

  const fallbackPrice = event.defaultTicketPrice * attendeeCount;
  return {
    price: fallbackPrice,
    unitPrice: event.defaultTicketPrice,
    attendeeCount,
    stageId,
    packageId: resolvedPackageId,
    typeId: resolvedTypeId,
    stageName: activeStage?.name ?? null,
    packageName,
    typeName,
  };
}

/**
 * Returns all pricing options for an event (for frontend display).
 */
export async function getEventPricing(eventId: string) {
  const [event] = await db
    .select({ defaultTicketPrice: events.defaultTicketPrice })
    .from(events)
    .where(eq(events.id, eventId));

  if (!event) throw new Error('Event not found');

  const now = new Date();

  const [stages, packages, types, matrix] = await Promise.all([
    db.select().from(ticketStages).where(eq(ticketStages.eventId, eventId)).orderBy(asc(ticketStages.sortOrder)),
    db.select().from(ticketPackages).where(eq(ticketPackages.eventId, eventId)).orderBy(asc(ticketPackages.sortOrder)),
    db.select().from(ticketTypes).where(eq(ticketTypes.eventId, eventId)).orderBy(asc(ticketTypes.sortOrder)),
    db.select().from(priceMatrix).where(eq(priceMatrix.eventId, eventId)),
  ]);

  // Find currently active stage
  const currentStage = stages.find(
    (s) => new Date(s.startsAt) <= now && new Date(s.endsAt) > now
  ) ?? null;

  return {
    defaultPrice: event.defaultTicketPrice,
    stages,
    packages,
    types,
    priceMatrix: matrix,
    currentStage,
  };
}
