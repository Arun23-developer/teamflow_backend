import mongoose from 'mongoose';
import { app } from './app.js';
import { connectDB } from './db.js';

const port = process.env.PORT || 5000;

async function startServer(): Promise<void> {
  try {
    const jwtSecret = process.env.JWT_SECRET?.trim();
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
        await mongoose.disconnect();
        process.exit(0);
      });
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
