import express, { type Request, type Response } from 'express';

const router = express.Router();

router.get('/test', (_req: Request, res: Response) => {
  res.json({ message: 'Auth routes ready' });
});

export default router;
