import { Router, type NextFunction, type Request, type Response } from 'express';
import mongoose from 'mongoose';
import Task, {
  TASK_PRIORITIES,
  TASK_STATUSES,
  type TaskPriority,
  type TaskStatus,
} from '../models/Task.js';
import ActivityLog, { ACTIVITY_ACTIONS, type ActivityAction } from '../models/ActivityLog.js';
import { ensureAuth } from '../middleware/auth.js';
import { requireProjectMember } from '../middleware/projectAuth.js';
import { parsePaginationQuery } from '../utils/pagination.js';

const router = Router({ mergeParams: true });

router.use(ensureAuth, requireProjectMember);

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

    const { action, taskId, page, limit } = req.query;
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

    const parsedPagination = parsePaginationQuery(page, limit, 25, 100);
    if (!parsedPagination.ok) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: parsedPagination.message },
      });
      return;
    }
    const { page: pageNum, limit: limitNum, skip } = parsedPagination;

    const [activities, total] = await Promise.all([
      ActivityLog.find(filter)
        .sort({ createdAt: -1, _id: -1 })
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

    const [facetResults, recentActivity, rawAssignedToMeTasks] = await Promise.all([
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
        .sort({ createdAt: -1, _id: -1 })
        .limit(10)
        .populate('actorId', 'name email')
        .populate('taskId', 'title status'),
      Task.find({ projectId, assigneeId: currentUserId })
        .sort({ dueDate: 1, createdAt: -1 })
        .limit(50)
        .select('title status priority dueDate version'),
      req.project.populate('members.userId', 'name email'),
    ]);

    // Sort dated tasks ascending with undated (null dueDate) tasks placed last.
    const assignedToMeTasks = [...rawAssignedToMeTasks].sort((a, b) => {
      const aHasDue = a.dueDate instanceof Date;
      const bHasDue = b.dueDate instanceof Date;
      if (aHasDue !== bHasDue) {
        return aHasDue ? -1 : 1;
      }
      if (aHasDue && bHasDue) {
        const diff = (a.dueDate as Date).getTime() - (b.dueDate as Date).getTime();
        if (diff !== 0) return diff;
      }
      return 0;
    });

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

    const assigneeStatsById = new Map<
      string,
      { userId: string; name: string; email: string | null; total: number; completed: number; overdue: number }
    >();
    for (const [memberId, info] of memberLookup.entries()) {
      assigneeStatsById.set(memberId, {
        userId: memberId,
        name: info.name,
        email: info.email,
        total: 0,
        completed: 0,
        overdue: 0,
      });
    }

    let unassignedStats: {
      userId: null;
      name: string;
      email: null;
      total: number;
      completed: number;
      overdue: number;
    } | null = null;

    for (const row of facet.byAssignee) {
      if (!row._id) {
        unassignedStats = {
          userId: null,
          name: 'Unassigned',
          email: null,
          total: row.total,
          completed: row.completed,
          overdue: row.overdue,
        };
        continue;
      }
      const idStr = row._id.toString();
      const info = memberLookup.get(idStr);
      assigneeStatsById.set(idStr, {
        userId: idStr,
        name: info?.name ?? 'Former Member',
        email: info?.email ?? null,
        total: row.total,
        completed: row.completed,
        overdue: row.overdue,
      });
    }

    const byAssignee: Array<{
      userId: string | null;
      name: string;
      email: string | null;
      total: number;
      completed: number;
      overdue: number;
    }> = Array.from(assigneeStatsById.values()).sort((a, b) => a.name.localeCompare(b.name));
    if (unassignedStats) {
      byAssignee.push(unassignedStats);
    }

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
