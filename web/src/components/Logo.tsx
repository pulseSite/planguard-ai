/** PlanGuard AI mark (same drawing as src/assets/logo.svg and server/src/api/logo.ts). */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="pgShieldMark" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#34C9C3" /><stop offset="1" stopColor="#3B6FE0" />
        </linearGradient>
      </defs>
      <path d="M32 3 L56 12 V30 C56 45 46 55.5 32 61 C18 55.5 8 45 8 30 V12 Z" fill="url(#pgShieldMark)" />
      <path d="M32 9.5 L50.5 16.5 V30.5 C50.5 42 43 50.5 32 55 C21 50.5 13.5 42 13.5 30.5 V16.5 Z" fill="#0B1220" opacity="0.92" />
      <path d="M20 24 L31 19 L44 25 L42 39 L27 43 L19 35 Z" fill="none" stroke="#5B8CFF" strokeWidth="2.6" strokeLinejoin="round" strokeDasharray="4.2 2.6" />
      <circle cx="31" cy="31" r="7.5" fill="none" stroke="#34C9C3" strokeWidth="2.6" />
      <path d="M36.5 36.5 L41.5 41.5" stroke="#34C9C3" strokeWidth="3" strokeLinecap="round" />
      <circle cx="31" cy="31" r="2.2" fill="#F2B544" />
    </svg>
  );
}
