import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { JwtPayload, RefreshJwtPayload } from '../types';

export const ACCESS_TOKEN_TTL = '15m';
export const REFRESH_TOKEN_TTL_DAYS = 7;
export const SUPERADMIN_TOKEN_TTL = '15m';

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function comparePassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function generateAccessToken(payload: Omit<JwtPayload, 'scope' | 'jti'>): string {
  return jwt.sign({ ...payload, scope: 'access', jti: crypto.randomUUID() }, env.JWT_SECRET, {
    expiresIn: ACCESS_TOKEN_TTL,
    algorithm: 'HS256',
  });
}

export function generateSuperAdminToken(admin: { userId: string; email: string }): string {
  return jwt.sign(
    {
      userId: admin.userId,
      email: admin.email,
      role: 'admin',
      scope: 'superadmin',
      jti: crypto.randomUUID(),
    } satisfies JwtPayload,
    env.JWT_SECRET,
    { expiresIn: SUPERADMIN_TOKEN_TTL, algorithm: 'HS256' }
  );
}

export function generateRefreshToken(
  userId: string,
  familyId?: string
): {
  token: string;
  familyId: string;
  jti: string;
  expiresAt: Date;
} {
  const fId = familyId || crypto.randomUUID();
  const jti = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  const token = jwt.sign(
    { userId, familyId: fId, jti, tokenType: 'refresh' } satisfies RefreshJwtPayload,
    env.JWT_REFRESH_SECRET,
    { expiresIn: `${REFRESH_TOKEN_TTL_DAYS}d`, algorithm: 'HS256' }
  );
  return { token, familyId: fId, jti, expiresAt };
}

export function verifyAccessToken(token: string): JwtPayload {
  const decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] }) as JwtPayload;
  return decoded;
}

export function verifyRefreshToken(token: string): RefreshJwtPayload {
  const decoded = jwt.verify(token, env.JWT_REFRESH_SECRET, {
    algorithms: ['HS256'],
  }) as RefreshJwtPayload;
  if (decoded.tokenType !== 'refresh') {
    throw new Error('Invalid token type');
  }
  return decoded;
}

export function signOAuthState(userId: string): string {
  return jwt.sign({ userId, purpose: 'gcal_oauth', nonce: crypto.randomUUID() }, env.JWT_SECRET, {
    expiresIn: '10m',
    algorithm: 'HS256',
  });
}

export function verifyOAuthState(state: string): { userId: string } {
  const decoded = jwt.verify(state, env.JWT_SECRET, { algorithms: ['HS256'] }) as {
    userId: string;
    purpose: string;
  };
  if (decoded.purpose !== 'gcal_oauth' || !decoded.userId) {
    throw new Error('Invalid OAuth state');
  }
  return { userId: decoded.userId };
}
