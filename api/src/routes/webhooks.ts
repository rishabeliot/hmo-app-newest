import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { confirmPaidOrder } from '../services/booking';

const router = Router();

// POST /webhooks/razorpay — backup confirmation path (payment.captured only).
// Mounted with express.raw() before express.json() so the HMAC is computed on the raw body.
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
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, Buffer.from(expected))) {
    res.status(400).json({ error: 'Invalid signature' });
    return;
  }

  try {
    const event = JSON.parse(rawBody.toString());
    if (event.event !== 'payment.captured') {
      res.status(200).json({ received: true });
      return;
    }

    const razorpayOrderId: string | undefined = event.payload?.payment?.entity?.order_id;
    const razorpayPaymentId: string | undefined = event.payload?.payment?.entity?.id;
    if (razorpayOrderId && razorpayPaymentId) {
      // Same idempotent confirmation as /tickets/confirm; whichever runs second is a no-op.
      await confirmPaidOrder(razorpayOrderId, razorpayPaymentId);
    }
    res.status(200).json({ received: true });
  } catch (err) {
    console.error('[webhooks/razorpay]', err instanceof Error ? err.message : err);
    // 500 so Razorpay retries.
    res.status(500).json({ error: 'Webhook processing failed' });
  }
});

export default router;
