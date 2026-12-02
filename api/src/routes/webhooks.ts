import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import QRCode from 'qrcode';
import { db } from '../../../lib/db';
import { tickets, eventAllowlist, users, events } from '../../../lib/db/schema';
import { and, eq } from 'drizzle-orm';
import { sendTicketConfirmation } from '../services/mailer';

const router = Router();

router.post('/razorpay', async (req: Request, res: Response): Promise<void> => {
  const signature = req.headers['x-razorpay-signature'];

  if (!signature || typeof signature !== 'string') {
    res.status(400).json({ error: 'Missing signature' });
    return;
  }

  const rawBody = req.body as Buffer;
  const expected = crypto
    .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET!)
    .update(rawBody)
    .digest('hex');

  if (expected !== signature) {
    res.status(400).json({ error: 'Invalid signature' });
    return;
  }

  const event = JSON.parse(rawBody.toString());

  if (event.event !== 'payment.captured') {
    res.status(200).json({ received: true });
    return;
  }

  const razorpayOrderId: string = event.payload?.payment?.entity?.order_id;
  const razorpayPaymentId: string = event.payload?.payment?.entity?.id;

  if (!razorpayOrderId) {
    res.status(200).json({ received: true });
    return;
  }

  // Find ALL tickets with this order ID (may be multiple for packages)
  const orderTickets = await db
    .select()
    .from(tickets)
    .where(eq(tickets.razorpayOrderId, razorpayOrderId));

  if (orderTickets.length === 0) {
    res.status(200).json({ received: true });
    return;
  }

  const primaryTicket = orderTickets.find(t => t.isPackagePurchaser) ?? orderTickets[0];

  if (primaryTicket.bookingStatus === 'confirmed') {
    res.status(200).json({ received: true });
    return;
  }

  // Generate ONE QR token (shared across package)
  const qrPayload: Record<string, unknown> = {
    ticket_id: primaryTicket.id,
    event_id: primaryTicket.eventId,
    user_id: primaryTicket.userId,
    issued_at: Date.now(),
  };
  if (primaryTicket.packagePurchaseId) {
    qrPayload.package_purchase_id = primaryTicket.packagePurchaseId;
    qrPayload.attendee_count = orderTickets.length;
  }

  const qrCodeToken = jwt.sign(qrPayload, process.env.QR_HMAC_SECRET!, { expiresIn: '30d' });

  // Update ALL tickets to confirmed with shared QR token
  await db
    .update(tickets)
    .set({ bookingStatus: 'confirmed', razorpayPaymentId, qrCodeToken })
    .where(eq(tickets.razorpayOrderId, razorpayOrderId));

  await db
    .update(eventAllowlist)
    .set({ bookingStatus: 'Booked' })
    .where(and(eq(eventAllowlist.eventId, primaryTicket.eventId), eq(eventAllowlist.userId, primaryTicket.userId)));

  const [[user], [eventRecord], qrBuffer] = await Promise.all([
    db.select().from(users).where(eq(users.id, primaryTicket.userId)),
    db.select().from(events).where(eq(events.id, primaryTicket.eventId)),
    QRCode.toBuffer(qrCodeToken, { width: 300, margin: 2 }),
  ]);

  if (user && eventRecord) {
    sendTicketConfirmation(user.email, user.name, qrBuffer, eventRecord.title, eventRecord.eventDate).catch(console.error);
  }

  res.status(200).json({ received: true });
});

export default router;
