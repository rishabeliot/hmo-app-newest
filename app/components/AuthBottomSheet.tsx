"use client";

import { useRef, useState, useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { track, identify } from "@/lib/analytics";

export interface AuthBottomSheetProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (isNewUser: boolean, email: string) => void;
  /**
   * Open straight at the details step for an account that is already logged in but has no
   * name / WhatsApp number (e.g. the page was reloaded mid-signup). Pre-fills what exists.
   */
  completeProfile?: { name?: string | null } | null;
}

type Phase = "email" | "otp" | "profile";

function isValidEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export default function AuthBottomSheet({ open, onClose, onSuccess, completeProfile }: AuthBottomSheetProps) {
  const [phase, setPhase] = useState<Phase>("email");
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState("");
  const [otp, setOtp] = useState<string[]>(Array(6).fill(""));
  const [countdown, setCountdown] = useState(30);
  const [canResend, setCanResend] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const otpRefs = useRef<(HTMLInputElement | null)[]>([]);
  const verifyingRef = useRef(false);

  // Profile phase state
  const [profileName, setProfileName] = useState("");
  const [profilePhone, setProfilePhone] = useState("");
  const [profileDob, setProfileDob] = useState("");
  const [profileError, setProfileError] = useState("");
  /** Existing account that is only missing details (e.g. no WhatsApp number). */
  const [returningUser, setReturningUser] = useState(false);

  // Reset state when sheet opens
  useEffect(() => {
    if (open) {
      setPhase("email");
      setEmail("");
      setEmailError("");
      setOtp(Array(6).fill(""));
      setError("");
      setLoading(false);
      setProfileName("");
      setProfilePhone("");
      setProfileDob("");
      setProfileError("");
      setReturningUser(false);
      if (completeProfile) {
        setPhase("profile");
        setReturningUser(true);
        setProfileName(completeProfile.name ?? "");
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Once the email is verified, the details step can't be dismissed: the account must have a
  // name and WhatsApp number before it can do anything else.
  const dismissible = phase !== "profile";
  const requestClose = () => {
    if (dismissible) onClose();
  };

  // 30-second countdown when OTP phase starts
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
    track("login_email_submitted");
    try {
      const res = await fetch("/api/auth/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) {
        const data = await res.json();
        track("login_failed", { reason: res.status === 429 ? "rate_limited" : "send_failed" });
        setError(data?.error ?? "Failed to send OTP");
        return;
      }
      setPhase("otp");
      setTimeout(() => otpRefs.current[0]?.focus(), 350);
    } catch {
      track("login_failed", { reason: "network", email });
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleResend() {
    if (!canResend) return;
    setOtp(Array(6).fill(""));
    setError("");
    await handleSendOtp();
  }

  // Takes the digits explicitly: callers fire right after setOtp(), before React
  // has re-rendered, so reading `otp` state here would see the previous value.
  async function handleVerifyOtp(digits: string[] = otp) {
    const code = digits.join("");
    if (code.length < 6 || verifyingRef.current) return;
    verifyingRef.current = true;
    setLoading(true);
    setError("");
    track("otp_submitted");
    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, otp: code }),
      });
      const data = await res.json();
      if (!res.ok) {
        track("login_failed", { reason: "invalid_otp" });
        setError(data?.error ?? "Invalid OTP");
        return;
      }
      track("login_completed", { is_new_user: data.is_new_user });
      fetch("/api/auth/me").then((r) => r.json()).then((u) => { if (u?.email) identify(u.email); }).catch(() => {});
      if (data.needs_profile ?? data.is_new_user) {
        setReturningUser(!data.is_new_user);
        if (data.name) setProfileName(data.name);
        setPhase("profile");
      } else {
        onSuccess(false, email);
      }
    } catch {
      track("login_failed", { reason: "network", email });
      setError("Network error. Please try again.");
    } finally {
      verifyingRef.current = false;
      setLoading(false);
    }
  }

  async function handleCompleteProfile() {
    // Validate name has a space (first + last)
    if (!profileName.trim() || !profileName.trim().includes(" ")) {
      setProfileError("Please enter your full name (first and last)");
      return;
    }
    // Validate phone: 5-15 digits
    const digits = profilePhone.replace(/\D/g, "");
    if (digits.length < 5 || digits.length > 15) {
      setProfileError("Please enter a valid phone number");
      return;
    }
    setProfileError("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/complete-profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: profileName.trim(),
          phone_number: "+91" + digits,
          ...(profileDob ? { date_of_birth: profileDob } : {}),
          email,
        }),
      });
      if (!res.ok) {
        const data = await res.json();
        setProfileError(data?.error ?? "Failed to save profile");
        return;
      }
      track("profile_completed", { email });
      onSuccess(false, email);
    } catch {
      setProfileError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  function handleOtpChange(index: number, value: string) {
    const digits = value.replace(/\D/g, "");
    // Several digits at once (iOS/Android one-time-code autofill): spread them across the boxes
    if (digits.length > 1) {
      const next = [...otp];
      for (let i = 0; i < digits.length && index + i < 6; i++) next[index + i] = digits[i];
      setOtp(next);
      otpRefs.current[Math.min(index + digits.length, 5)]?.focus();
      if (next.every((d) => d !== "")) handleVerifyOtp(next);
      return;
    }
    const digit = digits.slice(-1);
    const next = [...otp];
    next[index] = digit;
    setOtp(next);
    if (digit && index < 5) {
      otpRefs.current[index + 1]?.focus();
    }
    // Auto-submit as soon as all 6 boxes are filled, whichever box was typed last
    if (digit && next.every((d) => d !== "")) {
      handleVerifyOtp(next);
    }
  }

  function handleOtpKeyDown(index: number, e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      if (otp.every((d) => d !== "")) {
        handleVerifyOtp();
      } else {
        setError("Enter all 6 digits");
      }
      return;
    }
    if (e.key === "Backspace" && !otp[index] && index > 0) {
      otpRefs.current[index - 1]?.focus();
    }
  }

  function handleOtpPaste(e: React.ClipboardEvent<HTMLInputElement>) {
    e.preventDefault();
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (pasted.length === 0) return;
    const next = [...otp];
    for (let i = 0; i < pasted.length; i++) {
      next[i] = pasted[i];
    }
    setOtp(next);
    const focusIdx = Math.min(pasted.length, 5);
    otpRefs.current[focusIdx]?.focus();
    if (next.every((d) => d !== "")) {
      handleVerifyOtp(next);
    }
  }

  const INPUT_STYLE: React.CSSProperties = {
    width: "100%",
    height: "52px",
    background: "transparent",
    border: "1px solid rgba(255,255,255,.15)",
    borderRadius: "2px",
    color: "#F2F0F3",
    fontSize: "16px", // under 16px makes iOS Safari zoom in on focus
    fontFamily: "var(--font-dm-sans)",
    outline: "none",
    padding: "0 16px",
    boxSizing: "border-box",
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.7)",
            // Above ProfileSidebar (50/51), which opens this sheet from its Login button
            zIndex: 60,
            display: "flex",
            alignItems: "flex-end",
          }}
          onClick={requestClose}
        >
          <motion.div
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", damping: 30, stiffness: 300 }}
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "100%",
              background: "#0A090C",
              borderRadius: "12px 12px 0 0",
              border: "1px solid rgba(255,255,255,.1)",
              borderBottom: "none",
              paddingBottom: "max(24px, env(safe-area-inset-bottom))",
            }}
          >
            {/* Drag handle */}
            <div style={{ display: "flex", justifyContent: "center", padding: "12px 0 4px" }}>
              <div style={{ width: "36px", height: "4px", borderRadius: "2px", background: "rgba(255,255,255,0.2)" }} />
            </div>

            <div style={{ padding: "8px 20px 0" }}>
              {phase === "email" ? (
                /* ── Email phase ── */
                <>
                  <h2
                    style={{
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "32px",
                      fontWeight: 800,
                      color: "#F2F0F3",
                      margin: "0 0 8px",
                      lineHeight: 1,
                      textTransform: "uppercase",
                    }}
                  >
                    Confirm your email
                  </h2>
                  <p
                    style={{
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "14px",
                      fontWeight: 400,
                      color: "rgba(255,255,255,0.5)",
                      margin: "0 0 28px",
                    }}
                  >
                    {"We'll send a 6-digit code. Your cart stays as it is."}
                  </p>

                  {/* EMAIL label */}
                  <p
                    style={{
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "11px",
                      fontWeight: 400,
                      color: "#A29FA8",
                      letterSpacing: "0.14em",
                      textTransform: "uppercase",
                      margin: "0 0 8px",
                    }}
                  >
                    Email
                  </p>

                  {/* Email input */}
                  <input
                    type="email"
                    autoComplete="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    placeholder="name@email.com"
                    value={email}
                    onChange={(e) => { setEmail(e.target.value); setEmailError(""); }}
                    onKeyDown={(e) => e.key === "Enter" && handleSendOtp()}
                    style={INPUT_STYLE}
                  />
                  {emailError && (
                    <p style={{ color: "#ff6b6b", fontSize: "12px", marginTop: "6px", fontFamily: "var(--font-dm-sans)" }}>
                      {emailError}
                    </p>
                  )}
                  {error && (
                    <p style={{ color: "#ff6b6b", fontSize: "12px", marginTop: "6px", fontFamily: "var(--font-dm-sans)" }}>
                      {error}
                    </p>
                  )}

                  {/* Send code button */}
                  <button
                    onClick={handleSendOtp}
                    disabled={loading}
                    style={{
                      width: "100%",
                      height: "52px",
                      marginTop: "16px",
                      borderRadius: "2px",
                      border: "1px solid rgba(255,255,255,.15)",
                      background: "transparent",
                      color: "#F2F0F3",
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "15px",
                      fontWeight: 500,
                      cursor: loading ? "not-allowed" : "pointer",
                      opacity: loading ? 0.5 : 1,
                    }}
                  >
                    {loading ? "Sending..." : "Send code"}
                  </button>
                </>
              ) : phase === "otp" ? (
                /* ── OTP phase ── */
                <>
                  <h2
                    style={{
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "32px",
                      fontWeight: 800,
                      color: "#F2F0F3",
                      margin: "0 0 8px",
                      lineHeight: 1,
                      textTransform: "uppercase",
                    }}
                  >
                    Enter the code
                  </h2>
                  <p
                    style={{
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "14px",
                      fontWeight: 400,
                      color: "rgba(255,255,255,0.5)",
                      margin: "0 0 28px",
                    }}
                  >
                    Sent to {email} &middot; Your cart is saved
                  </p>

                  {/* OTP boxes */}
                  <div style={{ display: "flex", gap: "8px" }}>
                    {otp.map((digit, i) => (
                      <input
                        key={i}
                        ref={(el) => { otpRefs.current[i] = el; }}
                        type="text"
                        inputMode="numeric"
                        autoComplete={i === 0 ? "one-time-code" : "off"}
                        maxLength={1}
                        value={digit}
                        onChange={(e) => handleOtpChange(i, e.target.value)}
                        onKeyDown={(e) => handleOtpKeyDown(i, e)}
                        onPaste={i === 0 ? handleOtpPaste : undefined}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          height: "52px",
                          textAlign: "center",
                          background: "transparent",
                          border: `1px solid ${digit ? "rgba(255,255,255,.4)" : "rgba(255,255,255,.15)"}`,
                          borderRadius: "2px",
                          color: "#F2F0F3",
                          fontSize: "20px",
                          fontFamily: "var(--font-dm-sans)",
                          fontWeight: 600,
                          outline: "none",
                          caretColor: "#F2F0F3",
                        }}
                      />
                    ))}
                  </div>

                  {error && (
                    <p style={{ color: "#ff6b6b", fontSize: "12px", marginTop: "8px", fontFamily: "var(--font-dm-sans)" }}>
                      {error}
                    </p>
                  )}

                  {/* Verify button (also fires automatically once all 6 digits are in) */}
                  {(() => {
                    const complete = otp.every((d) => d !== "");
                    const disabled = loading || !complete;
                    return (
                      <button
                        onClick={() => handleVerifyOtp()}
                        disabled={disabled}
                        style={{
                          width: "100%",
                          height: "52px",
                          marginTop: "16px",
                          borderRadius: "2px",
                          border: "1px solid rgba(255,255,255,.15)",
                          background: "transparent",
                          color: "#F2F0F3",
                          fontFamily: "var(--font-dm-sans)",
                          fontSize: "15px",
                          fontWeight: 500,
                          cursor: disabled ? "not-allowed" : "pointer",
                          opacity: disabled ? 0.5 : 1,
                        }}
                      >
                        {loading ? "Verifying..." : "Verify"}
                      </button>
                    );
                  })()}

                  {/* Bottom row: resend / change email */}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginTop: "16px",
                    }}
                  >
                    <span
                      style={{
                        fontFamily: "var(--font-dm-sans)",
                        fontSize: "13px",
                        fontWeight: 400,
                        color: "rgba(255,255,255,0.35)",
                      }}
                    >
                      {loading ? "Verifying..." : canResend ? (
                        <button
                          onClick={handleResend}
                          style={{
                            background: "none",
                            border: "none",
                            color: "rgba(255,255,255,0.5)",
                            fontSize: "13px",
                            fontFamily: "var(--font-dm-sans)",
                            cursor: "pointer",
                            padding: 0,
                            textDecoration: "underline",
                          }}
                        >
                          Resend code
                        </button>
                      ) : `Resend in ${countdown}s`}
                    </span>
                    <button
                      onClick={() => {
                        setPhase("email");
                        setOtp(Array(6).fill(""));
                        setError("");
                      }}
                      style={{
                        background: "none",
                        border: "none",
                        color: "#F2F0F3",
                        fontSize: "13px",
                        fontFamily: "var(--font-dm-sans)",
                        fontWeight: 400,
                        cursor: "pointer",
                        padding: 0,
                        textDecoration: "underline",
                      }}
                    >
                      Change email
                    </button>
                  </div>
                </>
              ) : (
                /* ── Profile completion phase ── */
                <>
                  <h2
                    style={{
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "32px",
                      fontWeight: 800,
                      color: "#F2F0F3",
                      margin: "0 0 8px",
                      lineHeight: 1,
                      textTransform: "uppercase",
                    }}
                  >
                    {returningUser ? "One more thing" : "New here?"}
                  </h2>
                  <p
                    style={{
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "14px",
                      fontWeight: 400,
                      color: "rgba(255,255,255,0.5)",
                      margin: "0 0 28px",
                    }}
                  >
                    {returningUser ? "Add your WhatsApp number so we can send your ticket there." : "Just a few details for your booking."}
                  </p>

                  {/* Full name */}
                  <p
                    style={{
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "11px",
                      fontWeight: 400,
                      color: "#A29FA8",
                      letterSpacing: "0.14em",
                      textTransform: "uppercase",
                      margin: "0 0 8px",
                    }}
                  >
                    Full name
                  </p>
                  <input
                    type="text"
                    autoComplete="name"
                    placeholder="First and last name"
                    value={profileName}
                    onChange={(e) => { setProfileName(e.target.value); setProfileError(""); }}
                    style={INPUT_STYLE}
                  />

                  {/* WhatsApp number */}
                  <p
                    style={{
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "11px",
                      fontWeight: 400,
                      color: "#A29FA8",
                      letterSpacing: "0.14em",
                      textTransform: "uppercase",
                      margin: "16px 0 8px",
                    }}
                  >
                    WhatsApp number
                  </p>
                  <div style={{ display: "flex", gap: "8px" }}>
                    <div
                      style={{
                        height: "52px",
                        padding: "0 12px",
                        display: "flex",
                        alignItems: "center",
                        border: "1px solid rgba(255,255,255,.15)",
                        borderRadius: "2px",
                        color: "#A29FA8",
                        fontSize: "15px",
                        fontFamily: "var(--font-dm-sans)",
                        flexShrink: 0,
                      }}
                    >
                      +91
                    </div>
                    <input
                      type="tel"
                      inputMode="numeric"
                      autoComplete="tel"
                      placeholder="Phone number"
                      value={profilePhone}
                      onChange={(e) => { setProfilePhone(e.target.value.replace(/\D/g, "").slice(0, 10)); setProfileError(""); }}
                      style={{ ...INPUT_STYLE, flex: 1 }}
                    />
                  </div>

                  {/* Date of birth (optional) */}
                  <p
                    style={{
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "11px",
                      fontWeight: 400,
                      color: "#A29FA8",
                      letterSpacing: "0.14em",
                      textTransform: "uppercase",
                      margin: "16px 0 8px",
                    }}
                  >
                    Date of birth (optional)
                  </p>
                  <input
                    type="date"
                    value={profileDob}
                    onChange={(e) => setProfileDob(e.target.value)}
                    style={{ ...INPUT_STYLE, colorScheme: "dark" }}
                  />

                  {profileError && (
                    <p style={{ color: "#ff6b6b", fontSize: "12px", marginTop: "8px", fontFamily: "var(--font-dm-sans)" }}>
                      {profileError}
                    </p>
                  )}

                  {/* Submit button */}
                  <button
                    onClick={handleCompleteProfile}
                    disabled={loading}
                    style={{
                      width: "100%",
                      height: "52px",
                      marginTop: "16px",
                      borderRadius: "2px",
                      border: "1px solid rgba(255,255,255,.15)",
                      background: "transparent",
                      color: "#F2F0F3",
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "15px",
                      fontWeight: 500,
                      cursor: loading ? "not-allowed" : "pointer",
                      opacity: loading ? 0.5 : 1,
                    }}
                  >
                    {loading ? "Saving..." : "Let's go"}
                  </button>
                </>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
