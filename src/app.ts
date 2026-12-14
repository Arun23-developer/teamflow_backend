import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import swaggerUi from 'swagger-ui-express';

import { openApiSpec } from './docs/openapi.js';
import authRoutes from './routes/auth.routes.js';
import projectRoutes from './routes/project.routes.js';
import commentRoutes from './routes/comment.routes.js';

/** Parse TRUST_PROXY safely so 'true', 'false', and numeric hop counts do not throw in Express. */
export function parseTrustProxy(rawValue: string | undefined): boolean | number | string {
  const trimmed = rawValue?.trim();
  if (!trimmed) {
    return 'loopback';
  }
  const lower = trimmed.toLowerCase();
  if (lower === 'true') {
    return true;
  }
  if (lower === 'false') {
    return false;
  }
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed);
  }
  return trimmed;
}

export const app = express();

app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));
app.use(helmet());
app.use(
  cors({
    origin: process.env.CLIENT_URL || 'http://localhost:3000',
    credentials: true,
  })
);
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

app.get('/', (_req: Request, res: Response) => {
  res.json({
    message: 'TeamFlow API is running',
    health: '/api/health',
    docs: '/api/docs',
    openApiSpec: '/api/docs.json',
  });
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ message: 'TeamFlow API is running' });
});

app.get('/api/docs.json', (_req: Request, res: Response) => {
  res.json(openApiSpec);
});

const docsRouter = express.Router();
docsRouter.use((req: Request, res: Response, next: NextFunction) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    next('router');
    return;
  }
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'"
  );
  next();
});
docsRouter.use(swaggerUi.serve);
docsRouter.get(
  '/',
  swaggerUi.setup(openApiSpec, {
    customSiteTitle: 'TeamFlow API Documentation',
    swaggerOptions: {
      persistAuthorization: true,
      withCredentials: true,
    },
  })
);
app.use('/api/docs', docsRouter);

app.use('/api/auth', authRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/tasks', commentRoutes);

app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
    res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Malformed JSON request body' } });
    return;
  }
  if (
    typeof err === 'object' &&
    err !== null &&
    (('type' in err && (err as { type?: unknown }).type === 'entity.too.large') ||
      ('status' in err && (err as { status?: unknown }).status === 413))
  ) {
    res.status(413).json({
      error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body exceeds 1MB limit' },
    });
    return;
  }
  if (err instanceof Error && err.name === 'CastError') {
    res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid resource ID' } });
    return;
  }
  if (err instanceof Error && err.name === 'ValidationError') {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: err.message } });
    return;
  }
  if (typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === 11000) {
    res.status(409).json({ error: { code: 'DUPLICATE_KEY', message: 'Resource already exists' } });
    return;
  }
  console.error(err);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } });
});

export default app;
