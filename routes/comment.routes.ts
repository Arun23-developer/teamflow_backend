import express, { type NextFunction, type Request, type Response } from 'express';
import mongoose from 'mongoose';
import Comment from '../models/Comment.js';
import Project, { type ProjectDocument, type ProjectRole } from '../models/Project.js';
import Task, { type TaskDocument } from '../models/Task.js';
import { requireAuth } from '../middleware/auth.js';

const router = express.Router();

router.use(requireAuth);

interface TaskMembershipResult {
  task: TaskDocument;
  project: ProjectDocument;
  role: ProjectRole;
}

async function resolveTaskAndMembership(
  taskId: string,
  userId: string,
  res: Response
): Promise<TaskMembershipResult | null> {
  if (!mongoose.isValidObjectId(taskId)) {
    res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid task ID' } });
    return null;
  }

  const task = await Task.findById(taskId);
  if (!task) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Task not found' } });
    return null;
  }

  const project = await Project.findById(task.projectId);
  if (!project) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found' } });
    return null;
  }

  const membership = project.members.find((m) => m.userId.toString() === userId);
  if (!membership) {
    res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You are not a member of this project' } });
    return null;
  }

  return { task, project, role: membership.role };
}

// 1. LIST COMMENTS ON A TASK
router.get(
  '/:id/comments',
  async (req: Request<{ id: string }>, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
        return;
      }

      const resolved = await resolveTaskAndMembership(req.params.id, req.user.id, res);
      if (!resolved) {
        return;
      }

      const pageStr = typeof req.query.page === 'string' ? req.query.page : '1';
      const limitStr = typeof req.query.limit === 'string' ? req.query.limit : '20';
      const pageNum = Math.max(1, parseInt(pageStr, 10) || 1);
      const limitNum = Math.min(100, Math.max(1, parseInt(limitStr, 10) || 20));
      const skip = (pageNum - 1) * limitNum;

      const filter = { taskId: resolved.task._id };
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
  }
);

// 2. CREATE COMMENT ON A TASK (project members)
router.post(
  '/:id/comments',
  async (req: Request<{ id: string }>, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
        return;
      }

      const resolved = await resolveTaskAndMembership(req.params.id, req.user.id, res);
      if (!resolved) {
        return;
      }

      const body = (req.body ?? {}) as { content?: unknown; body?: unknown };
      const rawContent = body.content !== undefined ? body.content : body.body;

      if (typeof rawContent !== 'string' || !rawContent.trim() || rawContent.trim().length > 2000) {
        res.status(400).json({
          error: { code: 'VALIDATION_ERROR', message: 'Comment content is required (max 2000 chars)' },
        });
        return;
      }

      const comment = await Comment.create({
        taskId: resolved.task._id,
        projectId: resolved.project._id,
        authorId: req.user.id,
        content: rawContent.trim(),
      });

      await comment.populate('authorId', 'name email');
      res.status(201).json({ comment });
    } catch (err) {
      next(err);
    }
  }
);

// 3. DELETE COMMENT (own comment, or project owner deletes any)
router.delete(
  '/:id/comments/:commentId',
  async (
    req: Request<{ id: string; commentId: string }>,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      if (!req.user) {
        res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
        return;
      }

      const { id, commentId } = req.params;
      if (!mongoose.isValidObjectId(commentId)) {
        res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid comment ID' } });
        return;
      }

      const resolved = await resolveTaskAndMembership(id, req.user.id, res);
      if (!resolved) {
        return;
      }

      const comment = await Comment.findOne({ _id: commentId, taskId: resolved.task._id });
      if (!comment) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Comment not found' } });
        return;
      }

      const isOwner = resolved.role === 'owner';
      const isAuthor = comment.authorId.toString() === req.user.id;
      if (!isOwner && !isAuthor) {
        res.status(403).json({
          error: { code: 'FORBIDDEN', message: 'Members can only delete their own comments' },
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
