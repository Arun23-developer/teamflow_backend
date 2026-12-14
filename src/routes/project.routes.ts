import express, { type NextFunction, type Request, type Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import Project, { type ProjectDocument } from '../models/Project.js';
import User from '../models/User.js';
import Task from '../models/Task.js';
import Comment from '../models/Comment.js';
import ActivityLog from '../models/ActivityLog.js';
import { requireAuth } from '../middleware/auth.js';
import { requireProjectMember, requireProjectOwner } from '../middleware/projectAuth.js';
import taskRoutes from './task.routes.js';
import dashboardRoutes from './dashboard.routes.js';

const router = express.Router();

const createProjectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Project name is required (max 100 chars)')
    .max(100, 'Project name is required (max 100 chars)'),
  description: z
    .string()
    .trim()
    .max(1000, 'Description max 1000 chars')
    .optional()
    .default(''),
});

const updateProjectSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Project name cannot be empty')
      .max(100, 'Project name max 100 chars')
      .optional(),
    description: z.string().trim().max(1000, 'Description max 1000 chars').optional(),
  })
  .refine((data) => data.name !== undefined || data.description !== undefined, {
    message: 'At least one project field must be provided',
  });

const addMemberSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'Valid email is required')
    .max(254, 'Email max 254 characters')
    .email('Valid email is required')
    .transform((v) => v.toLowerCase()),
});

interface PopulatedMemberUser {
  _id: mongoose.Types.ObjectId;
  name: string;
  email: string;
}

function formatProjectMembers(project: ProjectDocument) {
  return project.members.map((member) => {
    const userRef = member.userId as unknown;
    if (
      typeof userRef === 'object' &&
      userRef !== null &&
      '_id' in userRef &&
      'name' in userRef &&
      'email' in userRef
    ) {
      const populated = userRef as PopulatedMemberUser;
      return {
        id: populated._id.toString(),
        role: member.role,
        name: populated.name,
        email: populated.email,
      };
    }
    return {
      id: userRef ? String(userRef) : '',
      role: member.role,
      name: 'Unknown user',
      email: '',
    };
  });
}

// All project routes require an authenticated user
router.use(requireAuth);

// 1. Create a project (creator becomes owner)
router.post('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const normalizedInput = {
      name: body.name,
      description: body.description === null ? '' : body.description,
    };
    const parsed = createProjectSchema.safeParse(normalizedInput);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Project name is required (max 100 chars)',
        },
      });
      return;
    }

    const project = await Project.create({
      name: parsed.data.name,
      description: parsed.data.description,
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
    res.json({
      project: req.project,
      role: req.projectRole,
      members: formatProjectMembers(req.project),
    });
  } catch (err) {
    next(err);
  }
});

// 4. Update project settings (owner only)
router.patch(
  '/:projectId',
  requireProjectMember,
  requireProjectOwner,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.project) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found' } });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const normalizedInput = {
        name: body.name,
        description: body.description === null ? '' : body.description,
      };
      const parsed = updateProjectSchema.safeParse(normalizedInput);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid project settings',
          },
        });
        return;
      }

      const updates: { name?: string; description?: string } = {};
      if (parsed.data.name !== undefined) {
        updates.name = parsed.data.name;
      }
      if (parsed.data.description !== undefined) {
        updates.description = parsed.data.description;
      }

      const updated = await Project.findByIdAndUpdate(
        req.project._id,
        { $set: updates },
        { returnDocument: 'after', runValidators: true }
      ).populate('members.userId', 'name email');

      if (!updated) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found' } });
        return;
      }

      res.json({ project: updated });
    } catch (err) {
      next(err);
    }
  }
);

// 5. Delete project (owner only, atomic transaction)
router.delete(
  '/:projectId',
  requireProjectMember,
  requireProjectOwner,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!req.project) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found' } });
      return;
    }

    const session = await mongoose.startSession();
    try {
      const projectId = req.project._id;
      let notFound = false;

      await session.withTransaction(async () => {
        const delRes = await Project.deleteOne({ _id: projectId }, { session });
        if (delRes.deletedCount === 0) {
          notFound = true;
          return;
        }
        await Comment.deleteMany({ projectId }, { session });
        await ActivityLog.deleteMany({ projectId }, { session });
        await Task.deleteMany({ projectId }, { session });
      });

      if (notFound) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found' } });
        return;
      }

      res.status(200).json({ message: 'Project deleted' });
    } catch (err) {
      next(err);
    } finally {
      await session.endSession();
    }
  }
);

// 6. List project members with profile info (members only)
router.get(
  '/:projectId/members',
  requireProjectMember,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.project) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found' } });
        return;
      }

      await req.project.populate('members.userId', 'name email');
      res.json({ members: formatProjectMembers(req.project) });
    } catch (err) {
      next(err);
    }
  }
);

// 7. Add member by email (owner only)
router.post(
  '/:projectId/members',
  requireProjectMember,
  requireProjectOwner,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!req.user || !req.project) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
      return;
    }

    const parsed = addMemberSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Valid email is required',
        },
      });
      return;
    }

    const session = await mongoose.startSession();
    try {
      const targetUser = await User.findOne({ email: parsed.data.email });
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
      let duplicate = false;

      await session.withTransaction(async () => {
        const updateRes = await Project.updateOne(
          { _id: projectId, 'members.userId': { $ne: targetUser._id } },
          { $push: { members: { userId: targetUser._id, role: 'member' } } },
          { session }
        );

        if (updateRes.modifiedCount === 0) {
          duplicate = true;
          return;
        }

        await ActivityLog.create(
          [
            {
              projectId,
              actorId,
              action: 'MEMBER_ADDED',
              newValue: {
                userId: targetUser._id.toString(),
                email: targetUser.email,
                name: targetUser.name,
              },
            },
          ],
          { session }
        );
      });

      if (duplicate) {
        res.status(409).json({ error: { code: 'DUPLICATE_MEMBER', message: 'User is already a project member' } });
        return;
      }

      const updated = await Project.findById(projectId).populate('members.userId', 'name email');
      res.status(200).json({
        project: updated,
        members: updated ? formatProjectMembers(updated) : [],
      });
    } catch (err) {
      next(err);
    } finally {
      await session.endSession();
    }
  }
);

// 8. Remove member (owner only, atomic transaction)
router.delete(
  '/:projectId/members/:memberId',
  requireProjectMember,
  requireProjectOwner,
  async (req: Request<{ projectId: string; memberId: string }>, res: Response, next: NextFunction): Promise<void> => {
    if (!req.user || !req.project) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
      return;
    }

    const { memberId } = req.params;
    if (!mongoose.isValidObjectId(memberId)) {
      res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid member ID' } });
      return;
    }

    const existingMember = req.project.members.find((m) => m.userId.toString() === memberId);
    if (req.project.ownerId.toString() === memberId || existingMember?.role === 'owner') {
      res.status(400).json({ error: { code: 'CANNOT_REMOVE_OWNER', message: 'Project owner cannot be removed' } });
      return;
    }

    if (!existingMember) {
      res.status(404).json({ error: { code: 'MEMBER_NOT_FOUND', message: 'User is not a member of this project' } });
      return;
    }

    const session = await mongoose.startSession();
    try {
      const removedUser = await User.findById(memberId).select('name email');
      const projectId = req.project._id;
      const actorId = req.user.id;
      let notFound = false;

      await session.withTransaction(async () => {
        // 1) Remove member atomically (guarding against concurrent double-remove)
        const pullRes = await Project.updateOne(
          { _id: projectId, 'members.userId': memberId },
          { $pull: { members: { userId: memberId } } },
          { session }
        );

        if (pullRes.modifiedCount === 0) {
          notFound = true;
          return;
        }

        const affectedTasks = await Task.find({ projectId, assigneeId: memberId }, '_id title', {
          session,
        });

        // 2) Clear their task assignments inside this project and bump version to invalidate stale edits
        if (affectedTasks.length > 0) {
          await Task.updateMany(
            { projectId, assigneeId: memberId },
            { $set: { assigneeId: null }, $inc: { version: 1 } },
            { session }
          );
        }

        // 3) Record ASSIGNEE_CHANGED + MEMBER_REMOVED activity entries atomically
        const logs: Array<Record<string, unknown>> = affectedTasks.map((task) => ({
          projectId,
          actorId,
          action: 'ASSIGNEE_CHANGED',
          taskId: task._id,
          taskTitleSnapshot: task.title,
          previousValue: memberId,
          newValue: null,
        }));

        logs.push({
          projectId,
          actorId,
          action: 'MEMBER_REMOVED',
          previousValue: {
            userId: memberId,
            name: removedUser?.name || 'Unknown',
            email: removedUser?.email || '',
          },
        });

        await ActivityLog.create(logs, { session, ordered: true });
      });

      if (notFound) {
        res.status(404).json({ error: { code: 'MEMBER_NOT_FOUND', message: 'User is not a member of this project' } });
        return;
      }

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
