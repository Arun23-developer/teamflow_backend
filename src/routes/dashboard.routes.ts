import { Router, type NextFunction, type Request, type Response } from 'express';
import mongoose from 'mongoose';
import Task, {
  TASK_PRIORITIES,
  TASK_STATUSES,
  type TaskPriority,
  type TaskStatus,
} from '../models/Task.js';
import ActivityLog, { ACTIVITY_ACTIONS, type ActivityAction } from '../models/ActivityLog.js';
import { requireAuth } from '../middleware/auth.js';
import { requireProjectMember } from '../middleware/projectAuth.js';

const router = Router({ mergeParams: true });

router.use(requireAuth, requireProjectMember);

interface DashboardTotalsRow {
  totalTasks: number;
  completedTasks: number;
  overdueTasks: number;
  unassignedTasks: number;
  assignedToMeCount: number;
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

// 1. GET /api/projects/:projectId/activity
router.get('/activity', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.project) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found' } });
      return;
    }

    const { action, taskId, page = '1', limit = '25' } = req.query;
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
    const limitStr = typeof limit === 'string' ? limit : '25';
    const pageNum = Math.max(1, parseInt(pageStr, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limitStr, 10) || 25));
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
});

// 2. GET /api/projects/:projectId/dashboard (whole-project stats via $facet)
router.get('/dashboard', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.user || !req.project) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
      return;
    }

    const projectId = req.project._id;
    const currentUserId = new mongoose.Types.ObjectId(req.user.id);
    const nowUtc = new Date();

    const [facetResults, recentActivity, assignedToMeTasks] = await Promise.all([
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
                            { $eq: [{ $type: '$dueDate' }, 'date'] },
                            { $lt: ['$dueDate', nowUtc] },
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
                  assignedToMeCount: {
                    $sum: { $cond: [{ $eq: ['$assigneeId', currentUserId] }, 1, 0] },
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
                            { $eq: [{ $type: '$dueDate' }, 'date'] },
                            { $lt: ['$dueDate', nowUtc] },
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
        .populate('actorId', 'name email')
        .populate('taskId', 'title status'),
      Task.find({ projectId, assigneeId: currentUserId })
        .sort({ dueDate: 1, createdAt: -1 })
        .select('title status priority dueDate version'),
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
      assignedToMeCount: 0,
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

    res.setHeader('Cache-Control', 'no-store');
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
        assignedToMeCount: totals.assignedToMeCount,
        completionRate,
        byStatus,
        byPriority,
        byAssignee,
      },
      assignedToMeTasks,
      recentActivity,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
