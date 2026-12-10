import express, { type NextFunction, type Request, type Response } from 'express';
import mongoose from 'mongoose';
import Project from '../models/Project.js';
import User from '../models/User.js';
import Task from '../models/Task.js';
import ActivityLog from '../models/ActivityLog.js';
import { requireAuth } from '../middleware/auth.js';
import { requireProjectMember, requireProjectOwner } from '../middleware/projectAuth.js';
import taskRoutes from './task.routes.js';
import dashboardRoutes from './dashboard.routes.js';

const router = express.Router();

// All project routes require an authenticated user
router.use(requireAuth);

// 1. Create a project (creator becomes owner)
router.post('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
      return;
    }

    const { name, description } = (req.body ?? {}) as { name?: unknown; description?: unknown };
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Project name is required (max 100 chars)' } });
      return;
    }

    const project = await Project.create({
      name: name.trim(),
      description: typeof description === 'string' ? description.trim() : '',
      ownerId: req.user.id,
      members: [{ userId: req.user.id, role: 'owner' }],
    });

    res.status(201).json({ project });
  } catch (err) {
    next(err);
  }
});

// 2. List projects where current user is a member
router.get('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
      return;
    }

    const projects = await Project.find({ 'members.userId': req.user.id })
      .sort({ updatedAt: -1 })
      .populate('ownerId', 'name email');

    res.json({ projects });
  } catch (err) {
    next(err);
  }
});

// 3. View single project details (members only)
router.get('/:projectId', requireProjectMember, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.project) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found' } });
      return;
    }

    await req.project.populate('members.userId', 'name email');
    res.json({ project: req.project, role: req.projectRole });
  } catch (err) {
    next(err);
  }
});

// 4. Add member by email (owner only)
router.post(
  '/:projectId/members',
  requireProjectMember,
  requireProjectOwner,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const session = await mongoose.startSession();
    try {
      if (!req.user || !req.project) {
        res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
        return;
      }

      const { email } = (req.body ?? {}) as { email?: unknown };
      if (typeof email !== 'string' || !email.trim()) {
        res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Valid email is required' } });
        return;
      }

      const targetUser = await User.findOne({ email: email.trim().toLowerCase() });
      if (!targetUser) {
        res.status(404).json({ error: { code: 'USER_NOT_FOUND', message: 'No registered user found with that email' } });
        return;
      }

      const alreadyMember = req.project.members.some(
        (m) => m.userId.toString() === targetUser._id.toString()
      );
      if (alreadyMember) {
        res.status(409).json({ error: { code: 'DUPLICATE_MEMBER', message: 'User is already a project member' } });
        return;
      }

      const projectId = req.project._id;
      const actorId = req.user.id;

      await session.withTransaction(async () => {
        await Project.updateOne(
          { _id: projectId },
          { $push: { members: { userId: targetUser._id, role: 'member' } } },
          { session }
        );

        await ActivityLog.create(
          [
            {
              projectId,
              actorId,
              action: 'MEMBER_ADDED',
              newValue: { userId: targetUser._id, email: targetUser.email, name: targetUser.name },
            },
          ],
          { session }
        );
      });

      const updated = await Project.findById(projectId).populate('members.userId', 'name email');
      res.status(200).json({ project: updated });
    } catch (err) {
      next(err);
    } finally {
      await session.endSession();
    }
  }
);

// 5. Remove member (owner only, atomic transaction)
router.delete(
  '/:projectId/members/:memberId',
  requireProjectMember,
  requireProjectOwner,
  async (req: Request<{ projectId: string; memberId: string }>, res: Response, next: NextFunction): Promise<void> => {
    const session = await mongoose.startSession();
    try {
      if (!req.user || !req.project) {
        res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
        return;
      }

      const { memberId } = req.params;
      if (!mongoose.isValidObjectId(memberId)) {
        res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid member ID' } });
        return;
      }

      if (req.project.ownerId.toString() === memberId) {
        res.status(400).json({ error: { code: 'CANNOT_REMOVE_OWNER', message: 'Project owner cannot be removed' } });
        return;
      }

      const isMember = req.project.members.some((m) => m.userId.toString() === memberId);
      if (!isMember) {
        res.status(404).json({ error: { code: 'MEMBER_NOT_FOUND', message: 'User is not a member of this project' } });
        return;
      }

      const removedUser = await User.findById(memberId).select('name email');
      const projectId = req.project._id;
      const actorId = req.user.id;

      await session.withTransaction(async () => {
        // 1) Remove member from project
        await Project.updateOne(
          { _id: projectId },
          { $pull: { members: { userId: memberId } } },
          { session }
        );

        // 2) Clear their task assignments inside this project
        await Task.updateMany(
          { projectId, assigneeId: memberId },
          { $set: { assigneeId: null } },
          { session }
        );

        // 3) Record MEMBER_REMOVED activity entry
        await ActivityLog.create(
          [
            {
              projectId,
              actorId,
              action: 'MEMBER_REMOVED',
              previousValue: {
                userId: memberId,
                name: removedUser?.name || 'Unknown',
                email: removedUser?.email || '',
              },
            },
          ],
          { session }
        );
      });

      res.status(200).json({ message: 'Member removed and task assignments cleared' });
    } catch (err) {
      next(err);
    } finally {
      await session.endSession();
    }
  }
);

router.use('/:projectId', dashboardRoutes);
router.use('/:projectId/tasks', taskRoutes);

export default router;
