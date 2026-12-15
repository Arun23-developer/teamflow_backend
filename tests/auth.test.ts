import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import request from 'supertest';

interface StoredUser {
  _id: mongoose.Types.ObjectId;
  name: string;
  email: string;
  passwordHash: string;
  tokenVersion: number;
  createdAt: Date;
}

const usersById = new Map<string, StoredUser>();

function toHydratedLikeUser(record: StoredUser) {
  return {
    _id: record._id,
    name: record.name,
    email: record.email,
    passwordHash: record.passwordHash,
    tokenVersion: record.tokenVersion,
    createdAt: record.createdAt,
  };
}

function makeQueryResult(record: StoredUser | null) {
  const result = record ? toHydratedLikeUser(record) : null;
  const thenable = {
    select: () => Promise.resolve(result),
    then: (
      onFulfilled?: ((value: typeof result) => unknown) | null,
      onRejected?: ((reason: unknown) => unknown) | null
    ) => Promise.resolve(result).then(onFulfilled, onRejected),
  };
  return thenable;
}

vi.mock('../src/models/User.js', () => {
  const UserModel = {
    findOne(query: { email?: string }) {
      const targetEmail = typeof query.email === 'string' ? query.email.toLowerCase() : '';
      const found = Array.from(usersById.values()).find((u) => u.email === targetEmail) ?? null;
      return makeQueryResult(found);
    },
    findById(id: string) {
      const found = usersById.get(String(id)) ?? null;
      return makeQueryResult(found);
    },
    async create(data: { name: string; email: string; passwordHash: string }) {
      const email = data.email.toLowerCase();
      const duplicate = Array.from(usersById.values()).find((u) => u.email === email);
      if (duplicate) {
        const err = new Error('Duplicate email') as Error & { code?: number };
        err.code = 11000;
        throw err;
      }
      const record: StoredUser = {
        _id: new mongoose.Types.ObjectId(),
        name: data.name,
        email,
        passwordHash: data.passwordHash,
        tokenVersion: 0,
        createdAt: new Date(),
      };
      usersById.set(record._id.toString(), record);
      return toHydratedLikeUser(record);
    },
    async updateOne(filter: { _id: string }, update: { $inc?: { tokenVersion?: number } }) {
      const record = usersById.get(String(filter._id));
      if (record && update.$inc?.tokenVersion) {
        record.tokenVersion += update.$inc.tokenVersion;
      }
      return { acknowledged: true, modifiedCount: record ? 1 : 0 };
    },
  };

  return {
    User: UserModel,
    default: UserModel,
  };
});

import { app, parseTrustProxy } from '../src/app.js';
import { resetAuthRateLimiters } from '../src/routes/auth.routes.js';

describe('Backend Authentication & Security Suite', () => {
  beforeAll(() => {
    process.env.JWT_SECRET = 'test-only-jwt-secret-at-least-32-characters-long';
  });

  beforeEach(async () => {
    usersById.clear();
    await resetAuthRateLimiters();
  });

  it('registers with bcrypt hashing, httpOnly cookie, and normalized public user shape', async () => {
    const res = await request(app).post('/api/auth/register').send({
      name: '  Alice Chen  ',
      email: ' Alice@TeamFlow.dev ',
      password: 'Password123!',
    });

    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.body.user).toMatchObject({
      name: 'Alice Chen',
      email: 'alice@teamflow.dev',
    });
    expect(res.body.user.id).toBeTruthy();
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.user.tokenVersion).toBeUndefined();
    expect(res.body.token).toBeTruthy();

    const setCookie = res.headers['set-cookie']?.[0] ?? '';
    expect(setCookie).toContain('token=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain('Max-Age=');

    const stored = usersById.get(res.body.user.id);
    expect(stored).toBeDefined();
    expect(stored!.passwordHash).not.toBe('Password123!');
    expect(stored!.passwordHash.startsWith('$2')).toBe(true);
    expect(await bcrypt.compare('Password123!', stored!.passwordHash)).toBe(true);

    const decoded = jwt.verify(res.body.token, process.env.JWT_SECRET!) as jwt.JwtPayload;
    expect(decoded.userId).toBe(res.body.user.id);
    expect(decoded.tokenVersion).toBe(0);
    expect(typeof decoded.exp).toBe('number');
    expect(typeof decoded.jti).toBe('string');
  });

  it('rejects duplicate email case-insensitively and validates registration inputs server-side', async () => {
    await request(app).post('/api/auth/register').send({
      name: 'Alice Chen',
      email: 'alice@teamflow.dev',
      password: 'Password123!',
    });

    const dup = await request(app).post('/api/auth/register').send({
      name: 'Alice Two',
      email: 'ALICE@teamflow.dev',
      password: 'Password123!',
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DUPLICATE_EMAIL');

    const badPayloads = [
      { name: 'A', email: 'a@test.com', password: 'Password123!' },
      { name: 'Valid Name', email: 'not-an-email', password: 'Password123!' },
      { name: 'Valid Name', email: 'a@test.com', password: 'short' },
      { name: 'Valid Name', email: 'a@test.com', password: '        ' },
      { name: 'Valid Name', email: 'a@test.com', password: 'lettersonly' },
      { name: 'Valid Name', email: 'a@test.com', password: '12345678' },
      { name: 'Valid Name', email: 'a@test.com', password: 'Password1' },
      { name: 'Valid Name', email: 'a@test.com', password: 'Password!' },
      { name: 'Valid Name', email: 'a@test.com', password: '1234567!' },
      { name: 'Valid Name', email: 'a@test.com', password: 'Password 1' },
      { name: 'Valid Name', email: { $gt: '' }, password: 'Password123!' },
    ];

    for (const payload of badPayloads) {
      const res = await request(app).post('/api/auth/register').send(payload);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }

    const strongReg = await request(app).post('/api/auth/register').send({
      name: 'Valid Name',
      email: 'complex@test.com',
      password: 'Pass12!@',
    });
    expect(strongReg.status).toBe(201);
  });

  it('protects /api/auth/me, /api/auth/logout, and /api/projects from unauthenticated/invalid/expired tokens', async () => {
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect((await request(app).post('/api/auth/logout')).status).toBe(401);
    expect((await request(app).get('/api/projects')).status).toBe(401);
    expect((await request(app).post('/api/projects').send({ name: 'Test' })).status).toBe(401);

    const reg = await request(app).post('/api/auth/register').send({
      name: 'Alice Chen',
      email: 'alice@teamflow.dev',
      password: 'Password123!',
    });

    const expiredToken = jwt.sign(
      { userId: reg.body.user.id, tokenVersion: 0 },
      process.env.JWT_SECRET!,
      { algorithm: 'HS256', expiresIn: -10 }
    );

    const expiredRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.error.code).toBe('INVALID_TOKEN');

    const tamperedRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer not.a.valid.jwt');
    expect(tamperedRes.status).toBe(401);
    expect(tamperedRes.body.error.code).toBe('INVALID_TOKEN');
  });

  it('supports login, current-user profile, and logout preventing reuse of cookie and Bearer tokens', async () => {
    await request(app).post('/api/auth/register').send({
      name: 'Bob Rivera',
      email: 'bob@teamflow.dev',
      password: 'Password123!',
    });

    const badLogin = await request(app).post('/api/auth/login').send({
      email: 'bob@teamflow.dev',
      password: 'WrongPassword!',
    });
    expect(badLogin.status).toBe(401);
    expect(badLogin.body.error.code).toBe('INVALID_CREDENTIALS');

    const agent = request.agent(app);
    const loginRes = await agent.post('/api/auth/login').send({
      email: ' BOB@teamflow.dev ',
      password: 'Password123!',
    });
    expect(loginRes.status).toBe(200);
    const oldToken = loginRes.body.token as string;
    const oldCookie = loginRes.headers['set-cookie']?.[0] ?? '';

    const meBefore = await agent.get('/api/auth/me');
    expect(meBefore.status).toBe(200);
    expect(meBefore.body.user).toMatchObject({
      id: loginRes.body.user.id,
      name: 'Bob Rivera',
      email: 'bob@teamflow.dev',
    });

    const logoutRes = await agent.post('/api/auth/logout');
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers['set-cookie']?.[0]).toContain('token=;');

    // Agent cookie jar is cleared
    expect((await agent.get('/api/auth/me')).status).toBe(401);

    // Replaying the captured raw cookie OR Bearer token is also rejected
    const replayCookie = await request(app).get('/api/auth/me').set('Cookie', oldCookie);
    expect(replayCookie.status).toBe(401);
    expect(replayCookie.body.error.code).toBe('SESSION_REVOKED');

    const replayBearer = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${oldToken}`);
    expect(replayBearer.status).toBe(401);
    expect(replayBearer.body.error.code).toBe('SESSION_REVOKED');

    // Logging in again issues a fresh valid token while oldToken stays revoked
    const relogin = await request(app).post('/api/auth/login').send({
      email: 'bob@teamflow.dev',
      password: 'Password123!',
    });
    expect(relogin.status).toBe(200);
    expect(
      (await request(app).get('/api/auth/me').set('Authorization', `Bearer ${relogin.body.token}`))
        .status
    ).toBe(200);
    expect(
      (await request(app).get('/api/auth/me').set('Authorization', `Bearer ${oldToken}`)).status
    ).toBe(401);
  });

  it('enforces login rate limiting after repeated failed attempts while skipping successful logins', async () => {
    await request(app).post('/api/auth/register').send({
      name: 'Rate Limit User',
      email: 'limit@teamflow.dev',
      password: 'Password123!',
    });

    // Successful logins must not exhaust the failed-attempt quota
    for (let i = 0; i < 6; i += 1) {
      const ok = await request(app).post('/api/auth/login').send({
        email: 'limit@teamflow.dev',
        password: 'Password123!',
      });
      expect(ok.status).toBe(200);
    }

    // 5 failed attempts return 401
    for (let i = 0; i < 5; i += 1) {
      const fail = await request(app).post('/api/auth/login').send({
        email: 'limit@teamflow.dev',
        password: 'WrongPassword!',
      });
      expect(fail.status).toBe(401);
    }

    // 6th attempt is blocked with 429 even if credentials are valid
    const blocked = await request(app).post('/api/auth/login').send({
      email: 'limit@teamflow.dev',
      password: 'Password123!',
    });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
  });

  it('handles TRUST_PROXY coercion, case-insensitive bearer headers, 413 payloads, and removed /api/auth/test stub', async () => {
    expect(parseTrustProxy(undefined)).toBe('loopback');
    expect(parseTrustProxy('true')).toBe(true);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('1')).toBe(1);
    expect(() => app.set('trust proxy', parseTrustProxy('true'))).not.toThrow();
    expect(() => app.set('trust proxy', parseTrustProxy('1'))).not.toThrow();
    app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));

    const testStub = await request(app).get('/api/auth/test');
    expect(testStub.status).toBe(404);

    const reg = await request(app).post('/api/auth/register').send({
      name: 'Bearer Case User',
      email: 'bearercase@teamflow.dev',
      password: 'Password123!',
    });
    expect(reg.status).toBe(201);

    const lowerBearer = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `bearer ${reg.body.token}`);
    expect(lowerBearer.status).toBe(200);
    expect(lowerBearer.body.user.email).toBe('bearercase@teamflow.dev');

    const oversizedBody = 'x'.repeat(1024 * 1024 + 512);
    const largeRes = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ email: 'bearercase@teamflow.dev', password: oversizedBody }));
    expect(largeRes.status).toBe(413);
    expect(largeRes.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});
