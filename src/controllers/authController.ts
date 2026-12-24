import { Request, Response } from 'express';
import { prisma } from '../db/prisma';
import { env, isGoogleCalendarConfigured } from '../config/env';
import {
  hashPassword,
  comparePassword,
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
  signOAuthState,
  verifyOAuthState,
} from '../utils/auth';
import { encryptSecret, sha256Hex } from '../utils/crypto';
import { generateAuthUrl, getOAuth2Client } from '../utils/googleCalendar';
import { AuthenticatedRequest } from '../middleware/authMiddleware';
import { logAuditEvent } from '../utils/auditLogger';
import { logger } from '../utils/logger';

const REFRESH_COOKIE_NAME = 'pulsecare_rt';

function setRefreshCookie(res: Response, token: string, expiresAt: Date) {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax',
    path: '/auth',
    expires: expiresAt,
  });
}

function clearRefreshCookie(res: Response) {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax',
    path: '/auth',
  });
}

async function issueSessionTokens(
  res: Response,
  user: { id: string; email: string; role: string },
  userAgent: string | undefined,
  existingFamilyId?: string
) {
  const accessToken = generateAccessToken({
    userId: user.id,
    email: user.email,
    role: user.role as 'patient' | 'doctor' | 'admin',
  });
  const refresh = generateRefreshToken(user.id, existingFamilyId);
  await prisma.refreshToken.create({
    data: {
      user_id: user.id,
      family_id: refresh.familyId,
      token_hash: sha256Hex(refresh.token),
      user_agent: userAgent?.slice(0, 250) || null,
      expires_at: refresh.expiresAt,
    },
  });
  setRefreshCookie(res, refresh.token, refresh.expiresAt);
  return { accessToken, refreshToken: refresh.token };
}

export async function register(req: Request, res: Response) {
  const { name, email, password, timezone } = req.body;
  const normalizedEmail = email.trim().toLowerCase();

  const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (existing) {
    return res.status(409).json({ error: 'An account with this email already exists' });
  }

  const password_hash = await hashPassword(password);

  // Public registration is strictly locked to 'patient'.
  const user = await prisma.user.create({
    data: {
      name: name.trim(),
      email: normalizedEmail,
      password_hash,
      role: 'patient',
      timezone: timezone || env.CLINIC_TIMEZONE,
    },
  });

  const { accessToken } = await issueSessionTokens(res, user, req.headers['user-agent']);

  await logAuditEvent(
    'patient',
    user.email,
    'USER_REGISTERED',
    `New patient account registered: ${user.email}`,
    { actorId: user.id, ipAddress: req.ip }
  );

  return res.status(201).json({
    message: 'Account created successfully',
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      timezone: user.timezone || env.CLINIC_TIMEZONE,
    },
    accessToken,
  });
}

export async function login(req: Request, res: Response) {
  const { email, password } = req.body;
  const normalizedEmail = email.trim().toLowerCase();

  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    include: { doctor_profile: { select: { is_active: true, specialisation: true } } },
  });

  if (!user || user.deleted_at) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const match = await comparePassword(password, user.password_hash);
  if (!match) {
    await logAuditEvent(
      user.role,
      user.email,
      'LOGIN_FAILED',
      `Failed login attempt for ${user.email}`,
      { actorId: user.id, ipAddress: req.ip }
    );
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  if (user.role === 'doctor' && user.doctor_profile && !user.doctor_profile.is_active) {
    return res.status(403).json({
      error: 'This doctor account has been deactivated. Please contact clinic administration.',
    });
  }

  const { accessToken } = await issueSessionTokens(res, user, req.headers['user-agent']);

  return res.json({
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      timezone: user.timezone || env.CLINIC_TIMEZONE,
      specialisation: user.doctor_profile?.specialisation,
    },
    accessToken,
  });
}

/**
 * Frictionless instant demo session switcher.
 * Strictly disabled (404) whenever DEMO_MODE is false.
 */
export async function demoLogin(req: Request, res: Response) {
  if (!env.DEMO_MODE) {
    return res.status(404).json({ error: 'Demo login is disabled in this environment' });
  }

  const { role } = req.body as { role: 'patient' | 'doctor' | 'admin' };
  const preferredEmails: Record<string, string> = {
    patient: 'patient@clinic.com',
    doctor: 'doctor@clinic.com',
    admin: 'admin@clinic.com',
  };

  let user = await prisma.user.findFirst({
    where: {
      email: preferredEmails[role],
      role,
      deleted_at: null,
    },
    include: { doctor_profile: { select: { is_active: true, specialisation: true } } },
  });

  if (!user) {
    user = await prisma.user.findFirst({
      where: { role, deleted_at: null },
      include: { doctor_profile: { select: { is_active: true, specialisation: true } } },
      orderBy: { created_at: 'asc' },
    });
  }

  if (!user) {
    return res.status(404).json({
      error: `No seeded ${role} account found. Run npm run db:seed first.`,
    });
  }

  const { accessToken } = await issueSessionTokens(res, user, req.headers['user-agent']);

  return res.json({
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      timezone: user.timezone || env.CLINIC_TIMEZONE,
      specialisation: user.doctor_profile?.specialisation,
    },
    accessToken,
  });
}

export async function refresh(req: Request, res: Response) {
  const rawToken = req.cookies?.[REFRESH_COOKIE_NAME] || req.body?.refreshToken;
  if (!rawToken || typeof rawToken !== 'string') {
    return res.status(401).json({ error: 'Refresh token required' });
  }

  let payload;
  try {
    payload = verifyRefreshToken(rawToken);
  } catch {
    clearRefreshCookie(res);
    return res.status(401).json({ error: 'Invalid or expired refresh token' });
  }

  const tokenHash = sha256Hex(rawToken);
  const stored = await prisma.refreshToken.findUnique({ where: { token_hash: tokenHash } });

  if (!stored) {
    clearRefreshCookie(res);
    return res.status(401).json({ error: 'Refresh token not recognized' });
  }

  // Reuse detection: if an already-revoked token is presented, revoke the entire token family.
  if (stored.revoked_at) {
    await prisma.refreshToken.updateMany({
      where: { family_id: stored.family_id, revoked_at: null },
      data: { revoked_at: new Date() },
    });
    clearRefreshCookie(res);
    await logAuditEvent(
      'system',
      'AuthService',
      'REFRESH_TOKEN_REUSE_DETECTED',
      `Revoked token family ${stored.family_id} for user ${stored.user_id}`,
      { actorId: stored.user_id, ipAddress: req.ip }
    );
    return res.status(401).json({ error: 'Session invalidated due to token reuse' });
  }

  if (stored.expires_at < new Date()) {
    clearRefreshCookie(res);
    return res.status(401).json({ error: 'Refresh token expired' });
  }

  const user = await prisma.user.findUnique({
    where: { id: payload.userId },
    include: { doctor_profile: { select: { is_active: true } } },
  });

  if (!user || user.deleted_at) {
    clearRefreshCookie(res);
    return res.status(401).json({ error: 'Account no longer active' });
  }

  if (user.role === 'doctor' && user.doctor_profile && !user.doctor_profile.is_active) {
    clearRefreshCookie(res);
    return res.status(403).json({ error: 'Doctor account deactivated' });
  }

  // Rotate token: revoke old token and issue new token within the same family
  await prisma.refreshToken.update({
    where: { id: stored.id },
    data: { revoked_at: new Date() },
  });

  const { accessToken } = await issueSessionTokens(
    res,
    user,
    req.headers['user-agent'],
    stored.family_id
  );

  return res.json({
    accessToken,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      timezone: user.timezone || env.CLINIC_TIMEZONE,
    },
  });
}

export async function logout(req: Request, res: Response) {
  const rawToken = req.cookies?.[REFRESH_COOKIE_NAME] || req.body?.refreshToken;
  if (rawToken && typeof rawToken === 'string') {
    await prisma.refreshToken.updateMany({
      where: { token_hash: sha256Hex(rawToken), revoked_at: null },
      data: { revoked_at: new Date() },
    });
  }
  clearRefreshCookie(res);
  return res.json({ message: 'Logged out successfully' });
}

export async function me(req: AuthenticatedRequest, res: Response) {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.userId },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      timezone: true,
      created_at: true,
      doctor_profile: {
        select: {
          specialisation: true,
          slot_duration_min: true,
          working_hours: true,
          timezone: true,
          break_start: true,
          break_end: true,
          is_active: true,
        },
      },
      calendar_tokens: { select: { id: true } },
    },
  });

  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  return res.json({
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      timezone: user.timezone || env.CLINIC_TIMEZONE,
      doctor_profile: user.doctor_profile,
      calendar_connected: user.calendar_tokens.length > 0,
    },
  });
}

export async function googleAuthStart(req: AuthenticatedRequest, res: Response) {
  if (!isGoogleCalendarConfigured) {
    return res.status(501).json({
      error:
        'Google Calendar sync is disabled in this environment. You can download .ics invites instead.',
    });
  }
  const state = signOAuthState(req.user!.userId);
  const url = generateAuthUrl(state);
  return res.json({ url });
}

export async function googleAuthCallback(req: Request, res: Response) {
  if (!isGoogleCalendarConfigured) {
    return res.status(501).send('Google Calendar integration is not enabled.');
  }
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';

  if (!code || !state) {
    return res.status(400).send('Missing OAuth code or state parameter.');
  }

  try {
    const { userId } = verifyOAuthState(state);
    const oauth2Client = getOAuth2Client();
    const { tokens } = await oauth2Client.getToken(code);

    if (!tokens.access_token) {
      return res.status(400).send('Google did not return an access token.');
    }

    await prisma.calendarToken.upsert({
      where: { user_id: userId },
      create: {
        user_id: userId,
        access_token: encryptSecret(tokens.access_token),
        refresh_token: tokens.refresh_token ? encryptSecret(tokens.refresh_token) : null,
        expiry: tokens.expiry_date ? BigInt(tokens.expiry_date) : null,
      },
      update: {
        access_token: encryptSecret(tokens.access_token),
        ...(tokens.refresh_token ? { refresh_token: encryptSecret(tokens.refresh_token) } : {}),
        expiry: tokens.expiry_date ? BigInt(tokens.expiry_date) : null,
      },
    });

    return res.redirect('/?calendar=connected');
  } catch (err) {
    logger.error({ err }, 'Google OAuth callback failed');
    return res.status(400).send('Google Calendar connection failed. Please try again.');
  }
}
