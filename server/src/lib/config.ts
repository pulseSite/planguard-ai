// All configuration comes from the environment. Secrets are never logged.
function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

export const config = {
  databaseUrl: () => required('DATABASE_URL'),
  port: () => Number(process.env.PORT ?? 8787),
  /** Supabase JWT verification: either a shared HS256 secret or the project's JWKS URL. */
  jwtSecret: () => process.env.SUPABASE_JWT_SECRET,
  jwksUrl: () => process.env.SUPABASE_JWKS_URL,
  jwtIssuer: () => process.env.SUPABASE_JWT_ISSUER,
  /** Shared secret for the scheduler → POST /api/internal/scan. */
  schedulerToken: () => process.env.SCHEDULER_TOKEN,
  /** Comma-separated origins allowed to call the API (Wix site, app domain). */
  allowedOrigins: () => (process.env.ALLOWED_ORIGINS ?? 'http://localhost:5173').split(',').map((s) => s.trim()).filter(Boolean),
  timezone: 'Asia/Jerusalem',
};
