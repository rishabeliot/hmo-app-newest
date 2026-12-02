"use client";

interface Props {
  amount: number; // in paise
}

export default function PaymentLoader({ amount }: Props) {
  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "#0A090C",
        zIndex: 100,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        padding: "0 32px",
      }}
    >
      {/* Label */}
      <p
        style={{
          fontFamily: "var(--font-dm-sans)",
          fontSize: "11px",
          fontWeight: 400,
          color: "#A29FA8",
          letterSpacing: "0.14em",
          textTransform: "uppercase",
          margin: "0 0 16px",
        }}
      >
        PAYMENT &middot; &#x20B9;{amount / 100}
      </p>

      {/* Large text */}
      <h1
        style={{
          fontFamily: "var(--font-dm-sans)",
          fontSize: "56px",
          fontWeight: 700,
          color: "#F2F0F3",
          margin: "0 0 24px",
          lineHeight: 0.88,
          letterSpacing: "-0.025em",
          textTransform: "uppercase",
        }}
      >
        Confirming your payment&hellip;
      </h1>

      {/* Subtitle */}
      <p
        style={{
          fontFamily: "var(--font-dm-sans)",
          fontSize: "15px",
          fontWeight: 400,
          color: "#C8C5CD",
          margin: "0 0 32px",
          lineHeight: 1.6,
        }}
      >
        Please keep this page open. It usually takes a few seconds.
      </p>

      {/* Animated progress bar */}
      <div
        style={{
          width: "100%",
          height: "2px",
          background: "rgba(255,255,255,0.1)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: "40%",
            height: "100%",
            background: "#F2F0F3",
            animation: "paymentSlide 1.5s ease-in-out infinite",
          }}
        />
      </div>

      <style>{`
        @keyframes paymentSlide {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(350%); }
        }
      `}</style>
    </div>
  );
}
