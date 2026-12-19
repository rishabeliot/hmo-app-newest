import express from 'express';
import cors from 'cors';
import authRouter from './routes/auth';
import staffAuthRouter from './routes/staffAuth';
import profileRouter from './routes/profile';
import eventsRouter from './routes/events';
import ticketsRouter from './routes/tickets';
import webhooksRouter from './routes/webhooks';
import adminRouter from './routes/admin';
import adminScannerRouter from './routes/adminScanner';
import adminStaffRouter from './routes/adminStaff';
import adminTicketingRouter from './routes/adminTicketing';
import adminBookingsRouter from './routes/adminBookings';
import waitlistRouter from './routes/waitlist';
import notifyRouter from './routes/notify';
import setsRouter from './routes/sets';
import adminSetsRouter from './routes/adminSets';
import adminSuggestionsRouter from './routes/adminSuggestions';
import { requireStaff } from './middleware/auth';
import { errorHandler } from './lib/http';

export function createApp() {
  if (process.env.NODE_ENV === 'production' && !process.env.CORS_ORIGIN) {
    throw new Error('CORS_ORIGIN must be set in production');
  }

  const app = express();
  app.disable('x-powered-by');

  app.use(cors({ origin: process.env.CORS_ORIGIN ?? 'http://localhost:3000', credentials: true }));

  // Webhook must receive raw body for Razorpay HMAC verification — mount BEFORE express.json()
  app.use('/webhooks', express.raw({ type: 'application/json' }), webhooksRouter);

  app.use(express.json({ limit: '100kb' }));

  app.get('/health', (_req, res) => res.json({ status: 'ok' }));
  app.use('/auth/staff', staffAuthRouter);
  app.use('/auth', authRouter);
  app.use('/auth', profileRouter);
  app.use('/events', eventsRouter);
  app.use('/tickets', ticketsRouter);
  // Every /admin route: staff session resolved from the DB, then per-route requirePermission.
  app.use(
    '/admin',
    requireStaff,
    adminRouter,
    adminScannerRouter,
    adminStaffRouter,
    adminTicketingRouter,
    adminBookingsRouter,
    adminSetsRouter,
    adminSuggestionsRouter
  );
  app.use('/waitlist', waitlistRouter);
  app.use('/notify', notifyRouter);
  app.use('/sets', setsRouter);
  // /qr/:ticket_id and /qr-image/:token were public and unused; removed (CLAUDE.md tech debt #1).

  app.use(errorHandler);
  return app;
}
