/**
 * Demo mode: the admin portal runs on sample data inside the browser, with no Express
 * API, database or Redis. Enabled only by NEXT_PUBLIC_DEMO_MODE=1 at build time
 * (e.g. on a Vercel preview). Never set it for the real site.
 */
export const DEMO = process.env.NEXT_PUBLIC_DEMO_MODE === "1";
export const DEMO_OTP = "111111";
export const DEMO_ACCOUNTS = [
  { email: "admin@demo.hmo", label: "HMO Admin" },
  { email: "partner@demo.hmo", label: "Partner (Demo Night)" },
  { email: "bouncer@demo.hmo", label: "Bouncer (Demo Night)" },
];
