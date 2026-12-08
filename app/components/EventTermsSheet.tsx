"use client";

import { AnimatePresence, motion } from "framer-motion";
import { TERMS_AND_CONDITIONS } from "@/lib/terms";

interface Props {
  open: boolean;
  onClose: () => void;
  /** The event's own terms (events.terms). Empty = the global terms in lib/terms.ts. */
  eventTerms?: string | null;
}

/**
 * "Event terms" bottom sheet (design: shTerms). Opened from the event page and from the
 * "I agree to the event terms" line at checkout.
 */
export default function EventTermsSheet({ open, onClose, eventTerms }: Props) {
  const custom = eventTerms?.trim();

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(5,4,6,.62)",
            backdropFilter: "blur(6px)",
            WebkitBackdropFilter: "blur(6px)",
            // Above the sticky bars, ProfileSidebar (50/51) and the auth sheet (60)
            zIndex: 70,
            display: "flex",
            alignItems: "flex-end",
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Event terms"
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", damping: 30, stiffness: 300 }}
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "100%",
              maxHeight: "85dvh",
              background: "#141217",
              borderTop: "1px solid rgba(255,255,255,.14)",
              borderRadius: "12px 12px 0 0",
              display: "flex",
              flexDirection: "column",
              fontFamily: "var(--font-dm-sans)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "center", padding: "10px 0 0" }}>
              <div style={{ width: "36px", height: "4px", borderRadius: "2px", background: "rgba(255,255,255,.28)" }} />
            </div>
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "12px", padding: "14px 20px 12px" }}>
              <h2 style={{ margin: 0, fontSize: "32px", fontWeight: 800, lineHeight: 0.9, letterSpacing: "-.02em", textTransform: "uppercase", color: "#F2F0F3" }}>
                Event terms
              </h2>
              <button
                onClick={onClose}
                aria-label="Close"
                style={{ width: "44px", height: "44px", margin: "-10px -10px 0 0", border: 0, background: "transparent", color: "#A29FA8", fontSize: "22px", cursor: "pointer" }}
              >
                &times;
              </button>
            </div>
            <div
              className="hmo-terms"
              style={{
                overflowY: "auto",
                padding: "0 20px",
                paddingBottom: "max(24px, env(safe-area-inset-bottom))",
                borderTop: "1px solid rgba(255,255,255,.12)",
                fontSize: "14px",
                lineHeight: 1.6,
                color: "#C8C5CD",
              }}
            >
              {custom ? (
                // Admin-entered text: rendered as plain paragraphs (no HTML) until the
                // formatted terms editor lands.
                custom.split(/\n\s*\n/).map((para, i) => (
                  <p key={i} style={{ margin: "14px 0", whiteSpace: "pre-line" }}>{para}</p>
                ))
              ) : (
                // Global terms: a constant from our own code (lib/terms.ts), not user input.
                <div dangerouslySetInnerHTML={{ __html: TERMS_AND_CONDITIONS }} />
              )}
            </div>
            <style>{`
              .hmo-terms p { margin: 14px 0; }
              .hmo-terms strong { color: #F2F0F3; font-weight: 600; }
              .hmo-terms hr { border: 0; border-top: 1px solid rgba(255,255,255,.12); margin: 18px 0; }
              .hmo-terms a { color: #F2F0F3; }
            `}</style>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
