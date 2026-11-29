"use client";

import { Suspense, useRef, useState, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { homePath, type Me } from "../_components/staff";
import { DemoLoginHint } from "../_demo/DemoLoginHint";

type Phase = "email" | "otp";

function isValidEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

const REASONS: Record<string, string> = {
  expired: "Your session has expired. Please log in again.",
  no_access: "This account no longer has team access.",
};

/** Staff portal login: email OTP via /api/auth/staff/*. Routes each role to its home. */
export default function AdminLoginPage() {
  return (
    <Suspense fallback={null}>
      <AdminLogin />
    </Suspense>
  );
}

function AdminLogin() {
  const router = useRouter();
  const reason = useSearchParams().get("reason");
  const [phase, setPhase] = useState<Phase>("email");
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState("");
  const [otp, setOtp] = useState<string[]>(Array(6).fill(""));
  const [countdown, setCountdown] = useState(30);
  const [canResend, setCanResend] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(reason ? REASONS[reason] ?? "" : "");
  const otpRefs = useRef<(HTMLInputElement | null)[]>([]);

  // Already signed in? Go straight to the right place.
  useEffect(() => {
    fetch("/api/admin/me")
      .then((r) => (r.ok ? (r.json() as Promise<Me>) : null))
      .then((me) => {
        if (me) router.replace(homePath(me));
      })
      .catch(() => undefined);
  }, [router]);

  useEffect(() => {
    if (phase !== "otp") return;
    setCountdown(30);
    setCanResend(false);
    const interval = setInterval(() => {
      setCountdown((c) => {
        if (c <= 1) {
          clearInterval(interval);
          setCanResend(true);
          return 0;
        }
        return c - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [phase]);

  async function handleSendOtp() {
    if (!isValidEmail(email)) {
      setEmailError("Enter a valid email address");
      return;
    }
    setEmailError("");
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth/staff/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) {
        const data = await res.json();
        setError(data?.error ?? "Failed to send OTP");
        return;
      }
      setPhase("otp");
      setTimeout(() => otpRefs.current[0]?.focus(), 350);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleResend() {
    if (!canResend) return;
    setOtp(Array(6).fill(""));
    setPhase("email");
    setTimeout(() => setPhase("otp"), 50);
    await handleSendOtp();
  }

  async function handleVerifyOtp() {
    const code = otp.join("");
    if (code.length < 6) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth/staff/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, otp: code }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error ?? "Invalid code");
        if (res.status === 403) {
          setPhase("email");
          setOtp(Array(6).fill(""));
        }
        return;
      }

      const meRes = await fetch("/api/admin/me");
      if (!meRes.ok) {
        setError("Could not load your access. Please try again.");
        return;
      }
      router.push(homePath((await meRes.json()) as Me));
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  function handleOtpChange(index: number, value: string) {
    const digit = value.replace(/\D/g, "").slice(-1);
    const next = [...otp];
    next[index] = digit;
    setOtp(next);
    if (digit && index < 5) {
      otpRefs.current[index + 1]?.focus();
    }
  }

  function handleOtpKeyDown(index: number, e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Backspace" && !otp[index] && index > 0) {
      otpRefs.current[index - 1]?.focus();
    }
  }

  const otpComplete = otp.every((d) => d !== "");
  const cardHeightEmail = 203;
  const cardHeightOtp = 300;

  return (
    <div style={{ background: "#000000", minHeight: "100dvh", position: "relative" }}>
      <h1
        style={{
          fontFamily: "var(--font-jersey)",
          fontSize: "40px",
          color: "#ffffff",
          position: "absolute",
          top: "60px",
          left: "32px",
          margin: 0,
        }}
      >
        Team
      </h1>

      <div style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%, -50%)" }}>
        <motion.div
          className="glass"
          style={{ width: "292px", borderRadius: "18px", overflow: "visible", position: "relative" }}
          animate={{ height: phase === "otp" ? cardHeightOtp : cardHeightEmail }}
          initial={{ height: cardHeightEmail }}
          transition={{ duration: 0.3, ease: "easeInOut" }}
        >
          <div style={{ padding: "24px 20px 32px" }}>
            <p
              style={{
                fontFamily: "var(--font-dm-sans)",
                fontSize: "14px",
                color: "rgba(255,255,255,0.8)",
                marginBottom: "20px",
                textAlign: "center",
              }}
            >
              Team login — enter your email
            </p>

            <input
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={phase === "otp"}
              onKeyDown={(e) => e.key === "Enter" && phase === "email" && handleSendOtp()}
              style={{
                width: "100%",
                background: "transparent",
                border: "none",
                borderBottom: "1px dashed rgba(255,255,255,0.4)",
                color: "#ffffff",
                fontSize: "14px",
                fontFamily: "var(--font-dm-sans)",
                outline: "none",
                paddingBottom: "6px",
                opacity: phase === "otp" ? 0.5 : 1,
                boxSizing: "border-box",
              }}
            />
            {emailError && (
              <p style={{ color: "#ff6b6b", fontSize: "12px", marginTop: "4px", fontFamily: "var(--font-dm-sans)" }}>
                {emailError}
              </p>
            )}

            <AnimatePresence>
              {phase === "otp" && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.25, delay: 0.15 }}
                >
                  <button
                    onClick={() => { setPhase("email"); setOtp(Array(6).fill("")); setError(""); }}
                    style={{
                      background: "none",
                      border: "none",
                      color: "rgba(255,255,255,0.6)",
                      fontSize: "12px",
                      fontFamily: "var(--font-dm-sans)",
                      cursor: "pointer",
                      marginTop: "10px",
                      padding: 0,
                      textDecoration: "underline",
                    }}
                  >
                    Edit email
                  </button>

                  <div style={{ display: "flex", gap: "6px", marginTop: "20px", justifyContent: "center" }}>
                    {otp.map((digit, i) => (
                      <input
                        key={i}
                        ref={(el) => { otpRefs.current[i] = el; }}
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={1}
                        value={digit}
                        onChange={(e) => handleOtpChange(i, e.target.value)}
                        onKeyDown={(e) => handleOtpKeyDown(i, e)}
                        style={{
                          width: "35px",
                          height: "44px",
                          textAlign: "center",
                          background: "transparent",
                          border: "1px solid rgba(255,255,255,0.18)",
                          borderRadius: "8px",
                          color: "#ffffff",
                          fontSize: "18px",
                          fontFamily: "var(--font-dm-sans)",
                          outline: "none",
                        }}
                      />
                    ))}
                  </div>

                  <div style={{ textAlign: "center", marginTop: "12px" }}>
                    {canResend ? (
                      <button
                        onClick={handleResend}
                        style={{
                          background: "none",
                          border: "none",
                          color: "rgba(255,255,255,0.8)",
                          fontSize: "13px",
                          fontFamily: "var(--font-dm-sans)",
                          cursor: "pointer",
                          textDecoration: "underline",
                        }}
                      >
                        Resend OTP
                      </button>
                    ) : (
                      <span style={{ color: "rgba(255,255,255,0.45)", fontSize: "13px", fontFamily: "var(--font-dm-sans)" }}>
                        Resend in {countdown}s
                      </span>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {error && (
              <p style={{ color: "#ff6b6b", fontSize: "12px", marginTop: "8px", textAlign: "center", fontFamily: "var(--font-dm-sans)" }}>
                {error}
              </p>
            )}
          </div>

          <button
            onClick={phase === "email" ? handleSendOtp : handleVerifyOtp}
            disabled={loading || (phase === "otp" && !otpComplete)}
            className="glass"
            style={{
              position: "absolute",
              bottom: "-32px",
              left: "50%",
              transform: "translateX(-50%)",
              width: "64px",
              height: "64px",
              borderRadius: "50%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: (phase === "otp" && !otpComplete) || loading ? "not-allowed" : "pointer",
              opacity: (phase === "otp" && !otpComplete) || loading ? 0.4 : 1,
              transition: "opacity 0.2s",
            }}
          >
            {loading ? (
              <svg width="22" height="22" viewBox="0 0 22 22" fill="none" style={{ animation: "spin 0.8s linear infinite" }}>
                <circle cx="11" cy="11" r="9" stroke="rgba(255,255,255,0.3)" strokeWidth="2" />
                <path d="M11 2a9 9 0 0 1 9 9" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
              </svg>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src="/arrow-right.png" alt="Continue" width={24} height={24} />
            )}
          </button>
        </motion.div>
      </div>
      <DemoLoginHint
        onPick={(e) => {
          setEmail(e);
          setPhase("email");
          setOtp(Array(6).fill(""));
          setError("");
        }}
      />
    </div>
  );
}
