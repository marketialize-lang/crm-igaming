import type { Config } from "tailwindcss";

export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#0B0B0D",
        panel: "#16161A",
        panel2: "#1E1E24",
        line: "#2A2A31",
        muted: "#8A8F98",
        accent: "var(--accent, #FF6A00)",
        chart: "#5B8CFF",
        up: "var(--up-color, #22C55E)",
        down: "var(--down-color, #EF4444)",
      },
      fontFamily: {
        display: ["var(--font-display)"],
        sans: ["Inter", "Noto Sans SC", "system-ui", "sans-serif"],
      },
      borderRadius: { card: "16px" },
      keyframes: {
        flash: { "0%": { boxShadow: "0 0 0 2px var(--flash, #FF6A00)" }, "100%": { boxShadow: "0 0 0 0 transparent" } },
        fire: { "0%,100%": { boxShadow: "0 0 10px -2px #FF3D00" }, "50%": { boxShadow: "0 0 18px 0px #FF6A00" } },
        slidein: { from: { transform: "translateX(100%)" }, to: { transform: "translateX(0)" } },
        fadein: { from: { opacity: "0", transform: "translateY(-6px)" }, to: { opacity: "1", transform: "none" } },
      },
      animation: {
        flash: "flash 1.6s ease-out",
        fire: "fire 2.4s ease-in-out infinite",
        slidein: "slidein .22s ease-out",
        fadein: "fadein .35s ease-out",
      },
    },
  },
  plugins: [],
} satisfies Config;
