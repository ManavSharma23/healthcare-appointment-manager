import path from 'node:path';
import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { env, isProduction, isTestEnv } from './config/env';
import { logger } from './utils/logger';
import { AppError } from './utils/errors';
import { requestIdMiddleware, RequestWithId } from './middleware/requestId';
import { globalRateLimiter } from './middleware/rateLimit';
import authRoutes from './routes/authRoutes';
import adminRoutes from './routes/adminRoutes';
import patientRoutes from './routes/patientRoutes';
import doctorRoutes from './routes/doctorRoutes';
import internalRoutes from './routes/internalRoutes';
import superAdminRoutes from './routes/superAdminRoutes';

export const app = express();

app.set('trust proxy', env.TRUST_PROXY);
app.disable('x-powered-by');

app.use(requestIdMiddleware);

if (!isTestEnv) {
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as RequestWithId).requestId || 'unknown',
      autoLogging: {
        ignore: (req) => req.url === '/health' || req.url === '/ready',
      },
    })
  );
}

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

app.use(
  cors((req, callback) => {
    const origin = req.headers.origin;
    const host = req.get('host');
    const sameOriginHttp = host ? `http://${host}` : '';
    const sameOriginHttps = host ? `https://${host}` : '';
    const allowed =
      !origin ||
      origin === sameOriginHttp ||
      origin === sameOriginHttps ||
      env.CORS_ORIGINS.includes(origin);

    if (allowed) {
      return callback(null, {
        origin: true,
        credentials: true,
        methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
      });
    }
    return callback(new AppError('Origin not allowed by CORS policy', 403, 'CORS_DENIED'));
  })
);

app.use(compression());
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());

const publicDir = path.join(process.cwd(), 'public');
app.use((req: Request, res: Response, next) => {
  if (
    req.path === '/' ||
    req.path === '/app' ||
    req.path === '/design' ||
    req.path === '/features' ||
    req.path === '/lab' ||
    req.path === '/architecture' ||
    req.path === '/security' ||
    req.path === '/docs' ||
    req.path.endsWith('.html') ||
    req.path.endsWith('.js') ||
    req.path.endsWith('.css')
  ) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  }
  next();
});
app.use(
  express.static(publicDir, {
    maxAge: 0,
    etag: false,
  })
);

// Static HTML entrypoints (never rate-limited by API globalRateLimiter)
app.get('/app', (_req: Request, res: Response) => {
  return res.sendFile(path.join(publicDir, 'app.html'));
});
app.get('/design', (_req: Request, res: Response) => {
  return res.sendFile(path.join(publicDir, 'design.html'));
});
app.get('/features', (_req: Request, res: Response) => {
  return res.sendFile(path.join(publicDir, 'features.html'));
});
app.get('/lab', (_req: Request, res: Response) => {
  return res.sendFile(path.join(publicDir, 'lab.html'));
});
app.get('/architecture', (_req: Request, res: Response) => {
  return res.sendFile(path.join(publicDir, 'architecture.html'));
});
app.get('/security', (_req: Request, res: Response) => {
  return res.sendFile(path.join(publicDir, 'security.html'));
});

app.use(globalRateLimiter);

// App routes
app.use('/', internalRoutes);
app.use('/auth', authRoutes);
app.use('/admin', adminRoutes);
app.use('/patients', patientRoutes);
app.use('/doctors', doctorRoutes);
app.use('/superadmin', superAdminRoutes);

// 404 handler for unknown API routes
app.use((req: Request, res: Response, next: NextFunction) => {
  if (
    req.path.startsWith('/auth') ||
    req.path.startsWith('/patients') ||
    req.path.startsWith('/doctors') ||
    req.path.startsWith('/admin') ||
    req.path.startsWith('/superadmin') ||
    req.path.startsWith('/internal')
  ) {
    return res.status(404).json({ error: 'Route not found' });
  }
  next();
});

// Interactive OpenAPI docs (enabled in dev/test and DEMO_MODE; disabled in non-demo production)
const docsEnabled = !isProduction || env.DEMO_MODE;
app.get('/docs/openapi.yaml', (_req: Request, res: Response) => {
  if (!docsEnabled) {
    return res.status(404).json({ error: 'API docs disabled in production' });
  }
  res.setHeader('Content-Type', 'application/yaml; charset=utf-8');
  return res.sendFile(path.join(process.cwd(), 'docs', 'openapi.yaml'));
});

app.get('/docs', (_req: Request, res: Response) => {
  if (!docsEnabled) {
    return res.status(404).json({ error: 'API docs disabled in production' });
  }
  return res.sendFile(path.join(publicDir, 'docs.html'));
});

// Global error handler — never leaks stack traces or raw internals in production
app.use((err: unknown, req: RequestWithId, res: Response, _next: NextFunction) => {
  const requestId = req.requestId;

  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      ...(err.details ? { details: err.details } : {}),
      requestId,
    });
  }

  if (err instanceof ZodError) {
    return res.status(400).json({
      error: 'Validation failed',
      details: err.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
      requestId,
    });
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      return res
        .status(409)
        .json({ error: 'Resource already exists', code: 'CONFLICT', requestId });
    }
    if (err.code === 'P2025') {
      return res.status(404).json({ error: 'Resource not found', code: 'NOT_FOUND', requestId });
    }
  }

  if (
    err &&
    typeof err === 'object' &&
    'type' in err &&
    (err as { type?: string }).type === 'entity.parse.failed'
  ) {
    return res.status(400).json({ error: 'Malformed JSON body', requestId });
  }

  logger.error({ err, requestId, path: req.path, method: req.method }, 'Unhandled server error');

  return res.status(500).json({
    error: isProduction
      ? 'An unexpected error occurred'
      : err instanceof Error
        ? err.message
        : 'Internal Server Error',
    requestId,
  });
});
