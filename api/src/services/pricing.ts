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

  // 5. No price for this ticket. An event with a price list sells only what is priced
  //    (an empty cell in the admin editor means "not on sale in this stage"); an event
  //    without one keeps the old single default price.
  const [anyPrice] = await db.select({ id: priceMatrix.id }).from(priceMatrix).where(eq(priceMatrix.eventId, eventId)).limit(1);
  if (anyPrice) throw new Error('This ticket is not on sale right now');

  // Fallback to event default price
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
  const now = new Date();

  // All five reads in parallel: one round trip instead of two
  const [[event], stages, packages, types, matrix] = await Promise.all([
    db.select({ defaultTicketPrice: events.defaultTicketPrice }).from(events).where(eq(events.id, eventId)),
    db.select().from(ticketStages).where(eq(ticketStages.eventId, eventId)).orderBy(asc(ticketStages.sortOrder)),
    db.select().from(ticketPackages).where(eq(ticketPackages.eventId, eventId)).orderBy(asc(ticketPackages.sortOrder)),
    db.select().from(ticketTypes).where(eq(ticketTypes.eventId, eventId)).orderBy(asc(ticketTypes.sortOrder)),
    db.select().from(priceMatrix).where(eq(priceMatrix.eventId, eventId)),
  ]);

  if (!event) throw new Error('Event not found');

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

/**
 * Same result as resolvePrice() for every package × type combo, computed in memory from
 * getEventPricing() data instead of 4–5 sequential queries per combo (which took ~14 s for
 * 6 combos from India). Display only: create-order still prices via resolvePrice().
 */
export function resolveCurrentPrices(pricing: Awaited<ReturnType<typeof getEventPricing>>) {
  const stageId = pricing.currentStage?.id ?? null;
  const pkgList = pricing.packages.length > 0 ? pricing.packages : [null];
  const typeList = pricing.types.length > 0 ? pricing.types : [null];

  // With a price list, only priced combinations are on sale (see resolvePrice).
  const hasPriceList = pricing.priceMatrix.length > 0;
  return pkgList.flatMap((pkg) =>
    typeList.flatMap((typ) => {
      const packageId = pkg?.id ?? null;
      const typeId = typ?.id ?? null;
      const attendeeCount = pkg?.attendeeCount ?? 1;
      const row = pricing.priceMatrix.find(
        (m) => m.stageId === stageId && m.packageId === packageId && m.typeId === typeId
      );
      if (!row && hasPriceList) return [];
      return [{
        packageId,
        packageName: pkg?.name ?? null,
        /** Shown under the ticket: the package's description, else the type's. */
        description: pkg?.description ?? typ?.description ?? null,
        typeId,
        typeName: typ?.name ?? null,
        price: row ? row.price : pricing.defaultPrice * attendeeCount,
        unitPrice: row ? Math.round(row.price / attendeeCount) : pricing.defaultPrice,
        attendeeCount,
      }];
    })
  );
}
