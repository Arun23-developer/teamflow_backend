import express, { type NextFunction, type Request, type Response } from 'express';
import mongoose from 'mongoose';
import Task, { type TaskDocument } from '../models/Task.js';
import Project, { type ProjectDocument, type ProjectRole } from '../models/Project.js';
import Comment from '../models/Comment.js';
import { requireAuth } from '../middleware/auth.js';

const router = express.Router();

router.use(requireAuth);

type TaskAccessResult =
  | { ok: true; task: TaskDocument; project: ProjectDocument; role: ProjectRole }
  | { ok: false; status: number; code: string; message: string };

async function resolveTaskAccess(taskId: unknown, userId: string): Promise<TaskAccessResult> {
  if (typeof taskId !== 'string' || !mongoose.isValidObjectId(taskId)) {
    return { ok: false, status: 400, code: 'INVALID_ID', message: 'Invalid task ID' };
  }

  const task = await Task.findById(taskId);
  if (!task) {
    return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Task not found' };
  }

  const project = await Project.findById(task.projectId);
  if (!project) {
    return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Project not found' };
  }

  const membership = project.members.find((m) => m.userId.toString() === userId);
  if (!membership) {
    return { ok: false, status: 403, code: 'FORBIDDEN', message: 'You are not a member of this project' };
  }

  return { ok: true, task, project, role: membership.role };
}

// 1. List comments for a task (with optional pagination)
router.get('/:taskId/comments', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
      return;
    }

    const access = await resolveTaskAccess(req.params.taskId, req.user.id);
    if (!access.ok) {
      res.status(access.status).json({ error: { code: access.code, message: access.message } });
      return;
    }

    const pageStr = typeof req.query.page === 'string' ? req.query.page : '1';
    const limitStr = typeof req.query.limit === 'string' ? req.query.limit : '50';
    const pageNum = Math.max(1, parseInt(pageStr, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limitStr, 10) || 50));
    const skip = (pageNum - 1) * limitNum;

    const filter = { taskId: access.task._id };
    const [comments, total] = await Promise.all([
      Comment.find(filter)
        .sort({ createdAt: 1 })
        .skip(skip)
        .limit(limitNum)
        .populate('authorId', 'name email'),
      Comment.countDocuments(filter),
    ]);

    res.json({
      comments,
      pagination: {
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(total / limitNum),
      },
    });
  } catch (err) {
    next(err);
  }
});

// 2. Add a comment to a task
router.post('/:taskId/comments', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
      return;
    }

    const access = await resolveTaskAccess(req.params.taskId, req.user.id);
    if (!access.ok) {
      res.status(access.status).json({ error: { code: access.code, message: access.message } });
      return;
    }

    const payload = (req.body ?? {}) as { body?: unknown; content?: unknown };
    const rawBody = payload.body !== undefined ? payload.body : payload.content;
    if (typeof rawBody !== 'string' || !rawBody.trim() || rawBody.trim().length > 2000) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Comment body is required (max 2000 chars)' },
      });
      return;
    }

    const comment = await Comment.create({
      taskId: access.task._id,
      projectId: access.project._id,
      authorId: req.user.id,
      body: rawBody.trim(),
    });

    await comment.populate('authorId', 'name email');
    res.status(201).json({ comment });
  } catch (err) {
    next(err);
  }
});

// 3. Delete comment (author can delete own; project owner can delete any)
router.delete(
  '/:taskId/comments/:commentId',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
        return;
      }

      const access = await resolveTaskAccess(req.params.taskId, req.user.id);
      if (!access.ok) {
        res.status(access.status).json({ error: { code: access.code, message: access.message } });
        return;
      }

      const { commentId } = req.params;
      if (typeof commentId !== 'string' || !mongoose.isValidObjectId(commentId)) {
        res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid comment ID' } });
        return;
      }

      const comment = await Comment.findOne({ _id: commentId, taskId: access.task._id });
      if (!comment) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Comment not found' } });
        return;
      }

      const isOwner = access.role === 'owner';
      const isAuthor = comment.authorId.toString() === req.user.id;
      if (!isOwner && !isAuthor) {
        res.status(403).json({
          error: { code: 'FORBIDDEN', message: 'You can only delete your own comments' },
        });
        return;
      }

      await Comment.deleteOne({ _id: comment._id });
      res.status(200).json({ message: 'Comment deleted' });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
