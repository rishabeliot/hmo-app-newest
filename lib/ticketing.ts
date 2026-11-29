/**
 * Ticket availability — pure computation shared by the API (api/src/services/ticketing.ts)
 * and the admin demo mode. Sold counts are passed in; nothing here touches a database.
 */
import type { events, ticketOptions, ticketPhases } from "./db/schema";
import { passBreakdown, startingPrice, type FeeConfig } from "./pricing";

type EventRow = typeof events.$inferSelect;
type PhaseRow = typeof ticketPhases.$inferSelect;
type OptionRow = typeof ticketOptions.$inferSelect;

/** Passes and people sold per option, plus total people. */
export type SoldCounts = { byOption: Map<string, { passes: number; people: number }>; people: number };

export type EventSaleState = 'draft' | 'ended' | 'closed' | 'not_started' | 'sales_ended' | 'sold_out' | 'on_sale';
export type PhaseState = 'open' | 'closed' | 'not_started' | 'ended' | 'sold_out';
export type OptionState = 'open' | 'closed' | 'sold_out' | 'unavailable' | 'hidden';

export const PAYMENT_HOLD_MINUTES = 15;
export const EVENT_DEFAULT_WINDOW_MS = 36 * 60 * 60 * 1000;

export function feeConfig(e: EventRow): FeeConfig {
  return {
    feeType: e.feeType,
    feeValue: e.feeValue,
    feeApplies: e.feeApplies,
    gstRateBp: e.gstRateBp,
    gstAppliesTo: e.gstAppliesTo,
    priceDisplay: e.priceDisplay,
  };
}

/** Ended either because an admin said so, or because the event is over. */
export function isEventOver(e: Pick<EventRow, 'status' | 'endsAt' | 'eventDate'>, now = new Date()): boolean {
  if (e.status === 'ended') return true;
  const end = e.endsAt ?? new Date(e.eventDate.getTime() + EVENT_DEFAULT_WINDOW_MS);
  return end <= now;
}

export type OptionView = OptionRow & {
  sold: number;
  remaining: number | null;
  state: OptionState;
  available: boolean;
  customerPrice: ReturnType<typeof passBreakdown>;
};
export type PhaseView = PhaseRow & { sold: number; state: PhaseState; options: OptionView[] };
export type TicketingView = {
  event: EventRow;
  state: EventSaleState;
  peopleSold: number;
  capacityRemaining: number | null;
  fewLeft: boolean;
  startingPrice: number | null;
  phases: PhaseView[];
};

const minOrNull = (...xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? Math.max(0, Math.min(...v)) : null;
};

export function computeTicketing(
  event: EventRow,
  phases: PhaseRow[],
  options: OptionRow[],
  sold: SoldCounts,
  now = new Date()
): TicketingView {
  const cfg = feeConfig(event);
  const capacityRemaining = event.capacity == null ? null : Math.max(0, event.capacity - sold.people);

  let state: EventSaleState;
  if (event.status === 'draft') state = 'draft';
  else if (isEventOver(event, now)) state = 'ended';
  else if (event.isTicketingClosed) state = 'closed';
  else if (event.salesOpenAt && event.salesOpenAt > now) state = 'not_started';
  else if (event.salesCloseAt && event.salesCloseAt <= now) state = 'sales_ended';
  else if (capacityRemaining === 0) state = 'sold_out';
  else state = 'on_sale';

  const phaseViews: PhaseView[] = phases.map((p) => {
    const opts = options.filter((o) => o.phaseId === p.id);
    const phaseSold = opts.reduce((s, o) => s + (sold.byOption.get(o.id)?.passes ?? 0), 0);
    const capLeft = p.passCap == null ? null : Math.max(0, p.passCap - phaseSold);

    const optionViews = opts.map((o) => {
      const optSold = sold.byOption.get(o.id)?.passes ?? 0;
      const remaining = minOrNull(
        o.quantity == null ? null : o.quantity - optSold,
        capLeft,
        capacityRemaining == null ? null : Math.floor(capacityRemaining / o.peoplePerPass)
      );
      return { o, optSold, remaining };
    });
    const allSoldOut = optionViews.length > 0 && optionViews.every((v) => v.remaining === 0);

    let pState: PhaseState;
    if (p.status === 'closed') pState = 'closed';
    else if (p.startsAt && p.startsAt > now) pState = 'not_started';
    else if (p.endsAt && p.endsAt <= now) pState = 'ended';
    else if (capLeft === 0 || allSoldOut) pState = 'sold_out';
    else pState = 'open';

    return {
      ...p,
      sold: phaseSold,
      state: pState,
      options: optionViews.map(({ o, optSold, remaining }) => {
        let oState: OptionState;
        if (o.visibility === 'hidden') oState = 'hidden';
        else if (o.status === 'closed') oState = 'closed';
        else if (remaining === 0) oState = 'sold_out';
        else if (pState !== 'open') oState = 'unavailable';
        else oState = 'open';
        return {
          ...o,
          sold: optSold,
          remaining,
          state: oState,
          available: state === 'on_sale' && oState === 'open',
          customerPrice: passBreakdown(o.pricePaise, cfg),
        };
      }),
    };
  });

  const allOptions = phaseViews.flatMap((p) => p.options);
  return {
    event,
    state,
    peopleSold: sold.people,
    capacityRemaining,
    fewLeft:
      state === 'on_sale' &&
      event.fewLeftThreshold != null &&
      capacityRemaining != null &&
      capacityRemaining > 0 &&
      capacityRemaining <= event.fewLeftThreshold,
    startingPrice: startingPrice(allOptions, cfg),
    phases: phaseViews,
  };
}

