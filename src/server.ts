import mongoose from 'mongoose';
import { app } from './app.js';
import { connectDB } from './db.js';
import { resolveJwtSecret } from './middleware/auth.js';

function parsePort(rawPort: string | undefined): number {
  const trimmed = rawPort?.trim();
  if (!trimmed) {
    return 5000;
  }
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid PORT "${rawPort}": must be an integer between 1 and 65535`);
  }
  const parsed = Number(trimmed);
  if (parsed < 1 || parsed > 65535) {
    throw new Error(`Invalid PORT "${rawPort}": must be an integer between 1 and 65535`);
  }
  return parsed;
}

async function startServer(): Promise<void> {
  try {
    const port = parsePort(process.env.PORT);
    const jwtSecret = resolveJwtSecret();
    if (!jwtSecret) {
      throw new Error('JWT_SECRET is missing in .env');
    }
    if (jwtSecret.length < 32) {
      console.warn('Warning: JWT_SECRET should be at least 32 characters long');
    }

    await connectDB();

    const server = app.listen(port, () => {
      console.log(`TeamFlow API is listening on http://localhost:${port}`);
    });

    const shutdown = async (): Promise<void> => {
      server.close(async () => {
        try {
          await mongoose.disconnect();
        } catch (err) {
          console.error('Error disconnecting MongoDB during shutdown:', err);
        } finally {
          process.exit(0);
        }
      });
      server.closeAllConnections?.();
    };

    process.once('SIGINT', () => void shutdown());
    process.once('SIGTERM', () => void shutdown());
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('Failed to start server:', message);
    process.exit(1);
  }
}

void startServer();
