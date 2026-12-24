import { Router } from 'express';
import {
  register,
  login,
  refresh,
  logout,
  me,
  googleAuthStart,
  googleAuthCallback,
} from '../controllers/authController';
import { authenticate } from '../middleware/authMiddleware';
import { authRateLimiter } from '../middleware/rateLimit';
import { validateBody } from '../middleware/validate';
import { RegisterSchema, LoginSchema, RefreshTokenSchema } from '../utils/validationSchemas';

const router = Router();

router.post('/register', authRateLimiter, validateBody(RegisterSchema), register);
router.post('/login', authRateLimiter, validateBody(LoginSchema), login);
router.post('/refresh', validateBody(RefreshTokenSchema), refresh);
router.post('/logout', logout);
router.get('/me', authenticate, me);

router.get('/google/start', authenticate, googleAuthStart);
router.get('/google/callback', googleAuthCallback);

export default router;
