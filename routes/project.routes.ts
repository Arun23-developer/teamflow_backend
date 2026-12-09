import express, { type NextFunction, type Request, type Response } from 'express';
import mongoose from 'mongoose';
import Project from '../models/Project.js';
import User from '../models/User.js';
import Task, {
  TASK_PRIORITIES,
  TASK_STATUSES,
  type TaskPriority,
  type TaskStatus,
} from '../models/Task.js';
import ActivityLog, { ACTIVITY_ACTIONS, type ActivityAction } from '../models/ActivityLog.js';
import { requireAuth } from '../middleware/auth.js';
import { requireProjectMember, requireProjectOwner } from '../middleware/projectAuth.js';
import taskRoutes from './task.routes.js';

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

// 6. Project activity feed (members only, paginated)
router.get(
  '/:projectId/activity',
  requireProjectMember,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.project) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found' } });
        return;
      }

      const { action, taskId, page = '1', limit = '20' } = req.query;
      const filter: {
        projectId: mongoose.Types.ObjectId;
        action?: ActivityAction;
        taskId?: string;
      } = { projectId: req.project._id };

      if (typeof action === 'string' && action.trim()) {
        const trimmed = action.trim();
        if (!(ACTIVITY_ACTIONS as readonly string[]).includes(trimmed)) {
          res.status(400).json({ error: { code: 'INVALID_ACTION', message: 'Invalid activity action filter' } });
          return;
        }
        filter.action = trimmed as ActivityAction;
      }

      if (typeof taskId === 'string' && taskId.trim()) {
        if (!mongoose.isValidObjectId(taskId)) {
          res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid task ID' } });
          return;
        }
        filter.taskId = taskId;
      }

      const pageStr = typeof page === 'string' ? page : '1';
      const limitStr = typeof limit === 'string' ? limit : '20';
      const pageNum = Math.max(1, parseInt(pageStr, 10) || 1);
      const limitNum = Math.min(100, Math.max(1, parseInt(limitStr, 10) || 20));
      const skip = (pageNum - 1) * limitNum;

      const [activities, total] = await Promise.all([
        ActivityLog.find(filter)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limitNum)
          .populate('actorId', 'name email')
          .populate('taskId', 'title status'),
        ActivityLog.countDocuments(filter),
      ]);

      res.json({
        activities,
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

interface DashboardTotalsRow {
  totalTasks: number;
  completedTasks: number;
  overdueTasks: number;
  unassignedTasks: number;
}

interface DashboardGroupRow {
  _id: string | null;
  count: number;
}

interface DashboardAssigneeRow {
  _id: mongoose.Types.ObjectId | null;
  total: number;
  completed: number;
  overdue: number;
}

interface DashboardFacetResult {
  totals: DashboardTotalsRow[];
  byStatus: DashboardGroupRow[];
  byPriority: DashboardGroupRow[];
  byAssignee: DashboardAssigneeRow[];
}

// 7. Project dashboard (whole-project aggregation via $facet, independent of pagination)
router.get(
  '/:projectId/dashboard',
  requireProjectMember,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.project) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found' } });
        return;
      }

      const projectId = req.project._id;
      const now = new Date();

      const [facetResults, recentActivity] = await Promise.all([
        Task.aggregate<DashboardFacetResult>([
          { $match: { projectId } },
          {
            $facet: {
              totals: [
                {
                  $group: {
                    _id: null,
                    totalTasks: { $sum: 1 },
                    completedTasks: {
                      $sum: { $cond: [{ $eq: ['$status', 'Done'] }, 1, 0] },
                    },
                    overdueTasks: {
                      $sum: {
                        $cond: [
                          {
                            $and: [
                              { $ne: ['$dueDate', null] },
                              { $lt: ['$dueDate', now] },
                              { $ne: ['$status', 'Done'] },
                            ],
                          },
                          1,
                          0,
                        ],
                      },
                    },
                    unassignedTasks: {
                      $sum: { $cond: [{ $eq: ['$assigneeId', null] }, 1, 0] },
                    },
                  },
                },
              ],
              byStatus: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
              byPriority: [{ $group: { _id: '$priority', count: { $sum: 1 } } }],
              byAssignee: [
                {
                  $group: {
                    _id: '$assigneeId',
                    total: { $sum: 1 },
                    completed: {
                      $sum: { $cond: [{ $eq: ['$status', 'Done'] }, 1, 0] },
                    },
                    overdue: {
                      $sum: {
                        $cond: [
                          {
                            $and: [
                              { $ne: ['$dueDate', null] },
                              { $lt: ['$dueDate', now] },
                              { $ne: ['$status', 'Done'] },
                            ],
                          },
                          1,
                          0,
                        ],
                      },
                    },
                  },
                },
              ],
            },
          },
        ]),
        ActivityLog.find({ projectId })
          .sort({ createdAt: -1 })
          .limit(10)
          .populate('actorId', 'name email'),
        req.project.populate('members.userId', 'name email'),
      ]);

      const facet = facetResults[0] ?? {
        totals: [],
        byStatus: [],
        byPriority: [],
        byAssignee: [],
      };
      const totals = facet.totals[0] ?? {
        totalTasks: 0,
        completedTasks: 0,
        overdueTasks: 0,
        unassignedTasks: 0,
      };

      const byStatus: Record<TaskStatus, number> = {
        Backlog: 0,
        'To Do': 0,
        'In Progress': 0,
        Done: 0,
      };
      for (const row of facet.byStatus) {
        if (row._id && (TASK_STATUSES as readonly string[]).includes(row._id)) {
          byStatus[row._id as TaskStatus] = row.count;
        }
      }

      const byPriority: Record<TaskPriority, number> = {
        Low: 0,
        Medium: 0,
        High: 0,
        Critical: 0,
      };
      for (const row of facet.byPriority) {
        if (row._id && (TASK_PRIORITIES as readonly string[]).includes(row._id)) {
          byPriority[row._id as TaskPriority] = row.count;
        }
      }

      const memberLookup = new Map<string, { name: string; email: string }>();
      for (const member of req.project.members) {
        const userRef = member.userId as unknown;
        if (
          typeof userRef === 'object' &&
          userRef !== null &&
          '_id' in userRef &&
          'name' in userRef &&
          'email' in userRef
        ) {
          const populated = userRef as { _id: mongoose.Types.ObjectId; name: string; email: string };
          memberLookup.set(populated._id.toString(), { name: populated.name, email: populated.email });
        }
      }

      const byAssignee = facet.byAssignee.map((row) => {
        if (!row._id) {
          return {
            userId: null,
            name: 'Unassigned',
            email: null,
            total: row.total,
            completed: row.completed,
            overdue: row.overdue,
          };
        }
        const idStr = row._id.toString();
        const info = memberLookup.get(idStr);
        return {
          userId: idStr,
          name: info?.name ?? 'Former Member',
          email: info?.email ?? null,
          total: row.total,
          completed: row.completed,
          overdue: row.overdue,
        };
      });

      const completionRate =
        totals.totalTasks > 0
          ? Math.round((totals.completedTasks / totals.totalTasks) * 1000) / 10
          : 0;

      res.json({
        project: {
          id: projectId,
          name: req.project.name,
          memberCount: req.project.members.length,
        },
        stats: {
          totalTasks: totals.totalTasks,
          completedTasks: totals.completedTasks,
          overdueTasks: totals.overdueTasks,
          unassignedTasks: totals.unassignedTasks,
          completionRate,
          byStatus,
          byPriority,
          byAssignee,
        },
        recentActivity,
      });
    } catch (err) {
      next(err);
    }
  }
);

router.use('/:projectId/tasks', taskRoutes);
export default router;