import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { timingSafeEqual } from 'node:crypto';
import { config } from '../lib/config.ts';

export interface AuthUser { id: string; email?: string }

let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;

/** Verify a Supabase access token (HS256 project secret, or asymmetric keys via JWKS). */
export async function verifyAccessToken(token: string): Promise<AuthUser> {
  let payload: JWTPayload;
  const issuer = config.jwtIssuer();
  const opts = { audience: 'authenticated', ...(issuer ? { issuer } : {}) };
  const jwksUrl = config.jwksUrl();
  const secret = config.jwtSecret();
  if (jwksUrl) {
    jwks ??= createRemoteJWKSet(new URL(jwksUrl));
    ({ payload } = await jwtVerify(token, jwks, opts));
  } else if (secret) {
    ({ payload } = await jwtVerify(token, new TextEncoder().encode(secret), { ...opts, algorithms: ['HS256'] }));
  } else {
    throw new Error('auth not configured');
  }
  if (!payload.sub || !/^[0-9a-f-]{36}$/i.test(payload.sub)) throw new Error('bad subject');
  return { id: payload.sub, email: typeof payload.email === 'string' ? payload.email : undefined };
}

declare module 'fastify' {
  interface FastifyRequest { user?: AuthUser }
}

export async function requireUser(req: FastifyRequest, reply: FastifyReply) {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return reply.code(401).send({ error: 'נדרשת התחברות' });
  try {
    req.user = await verifyAccessToken(h.slice(7));
  } catch {
    return reply.code(401).send({ error: 'אסימון התחברות לא תקף' });
  }
}

/** Scheduler-only endpoints: constant-time comparison against SCHEDULER_TOKEN. */
export async function requireScheduler(req: FastifyRequest, reply: FastifyReply) {
  const expected = config.schedulerToken();
  const got = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
  if (!expected || expected.length < 32) return reply.code(503).send({ error: 'scheduler not configured' });
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return reply.code(401).send({ error: 'unauthorized' });
}

/** Israeli relay endpoints: constant-time comparison against RELAY_TOKEN. */
export async function requireRelay(req: FastifyRequest, reply: FastifyReply) {
  const expected = process.env.RELAY_TOKEN ?? '';
  const got = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
  if (expected.length < 32) return reply.code(503).send({ error: 'relay not configured' });
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return reply.code(401).send({ error: 'unauthorized' });
}
