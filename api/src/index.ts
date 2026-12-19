import 'dotenv/config';
import { createApp } from './app';

// Fail fast if critical secrets are missing — a misconfigured deploy must not start serving.
const REQUIRED_SECRETS = ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET', 'JWT_SECRET', 'QR_HMAC_SECRET'] as const;
for (const key of REQUIRED_SECRETS) {
  if (!process.env[key]) {
    throw new Error(`${key} is not set — refusing to start`);
  }
}

const port = Number(process.env.PORT ?? 4000);
createApp().listen(port, () => console.log(`[api] http://localhost:${port}`));
