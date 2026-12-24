import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { isTestEnv, env } from '../config/env';

const skipInTest = () => isTestEnv;

export const globalRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  skip: skipInTest,
  message: { error: 'Too many requests, please try again later.' },
});

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  skip: skipInTest,
  keyGenerator: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const ip = ipKeyGenerator(req.ip || 'unknown');
    return `${ip}:${email}`;
  },
  message: { error: 'Too many authentication attempts. Please wait 15 minutes and try again.' },
});

export const superAdminRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  skip: skipInTest,
  message: { error: 'Too many Super Admin verification attempts. Locked for 15 minutes.' },
});

export const aiDemoRateLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  max: env.DEMO_MODE ? 15 : 100,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => isTestEnv || !env.GEMINI_API_KEY,
  message: { error: 'Daily AI summary quota reached for this demo session.' },
});
