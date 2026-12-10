import express, { type CookieOptions, type NextFunction, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import User from '../models/User.js';
import { requireAuth } from '../middleware/auth.js';

const router = express.Router();

const TOKEN_COOKIE_NAME = 'token';
const TOKEN_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  skip: () => process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts, please try again later' } },
});

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80, 'Name max 80 characters'),
  email: z.string().trim().email('Valid email is required').transform((v) => v.toLowerCase()),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128, 'Password max 128 characters'),
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required').transform((v) => v.toLowerCase()),
  password: z.string().min(1, 'Password is required'),
});

function getCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: TOKEN_MAX_AGE_MS,
  };
}

function signAuthToken(userId: string, tokenVersion: number): string {
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) {
    throw new Error('JWT_SECRET is missing in environment');
  }
  return jwt.sign({ userId, tokenVersion }, jwtSecret, { expiresIn: '7d' });
}

router.get('/test', (_req: Request, res: Response) => {
  res.json({ message: 'Auth routes ready' });
});

router.post('/register', authLimiter, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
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

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await User.create({ name, email, passwordHash });
    const userId = user._id.toString();
    const token = signAuthToken(userId, user.tokenVersion);

    res.cookie(TOKEN_COOKIE_NAME, token, getCookieOptions());
    res.status(201).json({
      user: { id: userId, name: user.name, email: user.email },
      token,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/login', authLimiter, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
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
    const user = await User.findOne({ email }).select('+passwordHash');
    if (!user) {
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

    res.cookie(TOKEN_COOKIE_NAME, token, getCookieOptions());
    res.status(200).json({
      user: { id: userId, name: user.name, email: user.email },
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
    res.clearCookie(TOKEN_COOKIE_NAME, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
    });
    res.status(200).json({ message: 'Logged out' });
  } catch (err) {
    next(err);
  }
});

export default router;
