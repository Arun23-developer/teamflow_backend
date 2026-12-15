import { randomUUID } from 'node:crypto';
import express, { type CookieOptions, type NextFunction, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit, { MemoryStore } from 'express-rate-limit';
import { z } from 'zod';
import User from '../models/User.js';
import { requireAuth, resolveJwtSecret } from '../middleware/auth.js';

const router = express.Router();

const TOKEN_COOKIE_NAME = 'token';
const TOKEN_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const JWT_EXPIRES_IN = '7d';
const BCRYPT_SALT_ROUNDS = 12;

const registerRateLimitStore = new MemoryStore();
const loginRateLimitStore = new MemoryStore();

/** Reset in-memory auth rate limit counters (for isolated test suites). */
export async function resetAuthRateLimiters(): Promise<void> {
  await Promise.all([registerRateLimitStore.resetAll(), loginRateLimitStore.resetAll()]);
}

const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 50,
  store: registerRateLimitStore,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many registration attempts, please try again later' } },
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  skipSuccessfulRequests: true,
  store: loginRateLimitStore,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many failed login attempts, please try again later' } },
});

const PASSWORD_COMPLEXITY_MESSAGE =
  'Password must include at least one letter, one number, and one symbol';

/** Check whether a password contains at least one letter, number, and non-whitespace symbol. */
export function hasRequiredPasswordComplexity(password: string): boolean {
  return /[A-Za-z]/.test(password) && /\d/.test(password) && /[^A-Za-z0-9\s]/.test(password);
}

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80, 'Name max 80 characters'),
  email: z
    .string()
    .trim()
    .min(1, 'Valid email is required')
    .max(254, 'Email max 254 characters')
    .email('Valid email is required')
    .transform((v) => v.toLowerCase()),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password max 128 characters')
    .refine((v) => v.trim().length > 0, 'Password cannot be only whitespace')
    .refine(hasRequiredPasswordComplexity, PASSWORD_COMPLEXITY_MESSAGE),
});

const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'Valid email is required')
    .max(254, 'Email max 254 characters')
    .email('Valid email is required')
    .transform((v) => v.toLowerCase()),
  password: z
    .string()
    .min(1, 'Password is required')
    .max(128, 'Password max 128 characters'),
});

const DUMMY_PASSWORD_HASH_PROMISE = bcrypt.hash(
  'dummy-timing-protection-value',
  BCRYPT_SALT_ROUNDS
);

function getDummyPasswordHash(): Promise<string> {
  return DUMMY_PASSWORD_HASH_PROMISE;
}

function getBaseCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  };
}

function getAuthCookieOptions(): CookieOptions {
  return {
    ...getBaseCookieOptions(),
    maxAge: TOKEN_MAX_AGE_MS,
  };
}

function signAuthToken(userId: string, tokenVersion: number): string {
  const jwtSecret = resolveJwtSecret();
  if (!jwtSecret) {
    throw new Error('JWT_SECRET is missing in environment');
  }
  return jwt.sign({ userId, tokenVersion }, jwtSecret, {
    algorithm: 'HS256',
    expiresIn: JWT_EXPIRES_IN,
    jwtid: randomUUID(),
  });
}

function toPublicUser(user: { _id: { toString(): string }; name: string; email: string; createdAt?: Date }) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    createdAt: user.createdAt,
  };
}

router.use((_req: Request, res: Response, next: NextFunction): void => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

router.post('/register', registerLimiter, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const parsed = registerSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid registration input',
        },
      });
      return;
    }

    const { name, email, password } = parsed.data;
    const existing = await User.findOne({ email });
    if (existing) {
      res.status(409).json({ error: { code: 'DUPLICATE_EMAIL', message: 'Email is already registered' } });
      return;
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);
    const user = await User.create({ name, email, passwordHash });
    const userId = user._id.toString();
    const token = signAuthToken(userId, user.tokenVersion);

    res.cookie(TOKEN_COOKIE_NAME, token, getAuthCookieOptions());
    res.status(201).json({
      user: toPublicUser(user),
      token,
    });
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === 11000) {
      res.status(409).json({ error: { code: 'DUPLICATE_EMAIL', message: 'Email is already registered' } });
      return;
    }
    next(err);
  }
});

router.post('/login', loginLimiter, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const parsed = loginSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid login credentials',
        },
      });
      return;
    }

    const { email, password } = parsed.data;
    const user = await User.findOne({ email }).select('+passwordHash +tokenVersion');
    if (!user) {
      await bcrypt.compare(password, await getDummyPasswordHash());
      res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } });
      return;
    }

    const passwordMatch = await bcrypt.compare(password, user.passwordHash);
    if (!passwordMatch) {
      res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } });
      return;
    }

    const userId = user._id.toString();
    const token = signAuthToken(userId, user.tokenVersion);

    res.cookie(TOKEN_COOKIE_NAME, token, getAuthCookieOptions());
    res.status(200).json({
      user: toPublicUser(user),
      token,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, (req: Request, res: Response): void => {
  if (!req.user) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
    return;
  }
  res.json({ user: req.user });
});

router.post('/logout', requireAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
      return;
    }

    await User.updateOne({ _id: req.user.id }, { $inc: { tokenVersion: 1 } });
    res.clearCookie(TOKEN_COOKIE_NAME, getBaseCookieOptions());
    res.status(200).json({ message: 'Logged out' });
  } catch (err) {
    next(err);
  }
});

export default router;
