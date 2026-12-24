import { Request, Response, NextFunction } from 'express';
import { google } from 'googleapis';
import { env } from '../config/env';
import { timingSafeEqualStr } from '../utils/crypto';
import { logger } from '../utils/logger';

const oidcClient = new google.auth.OAuth2();

/**
 * Protects internal cron / scheduler endpoints.
 * Accepts either:
 * 1) Timing-safe `x-cron-secret` header matching CRON_SECRET, OR
 * 2) Verified Google Cloud Scheduler OIDC ID token matching CLOUD_SCHEDULER_AUDIENCE.
 */
export async function verifyCronAuth(req: Request, res: Response, next: NextFunction) {
  const cronSecret = req.headers['x-cron-secret'];
  if (typeof cronSecret === 'string' && timingSafeEqualStr(cronSecret, env.CRON_SECRET)) {
    return next();
  }

  if (env.CLOUD_SCHEDULER_AUDIENCE) {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const idToken = authHeader.slice(7).trim();
      try {
        await oidcClient.verifyIdToken({
          idToken,
          audience: env.CLOUD_SCHEDULER_AUDIENCE,
        });
        return next();
      } catch (err) {
        logger.warn({ err }, 'Invalid Cloud Scheduler OIDC token');
      }
    }
  }

  return res.status(401).json({ error: 'Unauthorized: valid cron credentials required' });
}
