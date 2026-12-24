import { Router } from 'express';
import {
  register,
  login,
  demoLogin,
  refresh,
  logout,
  me,
  googleAuthStart,
  googleAuthCallback,
} from '../controllers/authController';
import { authenticate } from '../middleware/authMiddleware';
import { authRateLimiter } from '../middleware/rateLimit';
import { validateBody } from '../middleware/validate';
import {
  DemoLoginSchema,
  RegisterSchema,
  LoginSchema,
  RefreshTokenSchema,
} from '../utils/validationSchemas';

const router = Router();

router.post('/register', authRateLimiter, validateBody(RegisterSchema), register);
router.post('/login', authRateLimiter, validateBody(LoginSchema), login);
router.post('/demo-login', validateBody(DemoLoginSchema), demoLogin);
router.post('/refresh', validateBody(RefreshTokenSchema), refresh);
router.post('/logout', logout);
router.get('/me', authenticate, me);

router.get('/google/start', authenticate, googleAuthStart);
router.get('/google/callback', googleAuthCallback);

export default router;
