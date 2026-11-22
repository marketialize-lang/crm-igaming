export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden>
      <rect width="40" height="40" rx="12" fill="#16161A" stroke="#2A2A31" />
      <path d="M11 26c3-9 7-13 9-13s1 5 5 5 4-4 4-4c0 7-5 13-11 13-4 0-6-1-7-1z" fill="var(--accent,#FF6A00)" />
      <circle cx="16" cy="25" r="2.2" fill="#0B0B0D" />
    </svg>
  );
}
