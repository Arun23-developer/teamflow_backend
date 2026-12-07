import express, { type NextFunction, type Request, type Response } from 'express';
import mongoose, { type PipelineStage } from 'mongoose';
import Task, {
  TASK_PRIORITIES,
  TASK_STATUSES,
  type ITask,
  type TaskDocument,
  type TaskPriority,
  type TaskStatus,
} from '../models/Task.js';
import type { ProjectDocument } from '../models/Project.js';
import ActivityLog, { type ActivityAction } from '../models/ActivityLog.js';
import { requireAuth } from '../middleware/auth.js';
import { requireProjectMember } from '../middleware/projectAuth.js';

const router = express.Router({ mergeParams: true });

router.use(requireAuth, requireProjectMember);

function isProjectMember(project: ProjectDocument, userId: string): boolean {
  return project.members.some((m) => m.userId.toString() === userId);
}

function isTaskStatus(value: unknown): value is TaskStatus {
  return typeof value === 'string' && (TASK_STATUSES as readonly string[]).includes(value);
}

function isTaskPriority(value: unknown): value is TaskPriority {
  return typeof value === 'string' && (TASK_PRIORITIES as readonly string[]).includes(value);
}

interface TaskFilter {
  projectId: mongoose.Types.ObjectId;
  title?: { $regex: string; $options: string };
  status?: { $in?: TaskStatus[]; $ne?: TaskStatus };
  priority?: { $in: TaskPriority[] };
  assigneeId?: mongoose.Types.ObjectId | null;
  dueDate?: { $lt: Date; $ne: null };
}

interface CreateTaskBody {
  title?: unknown;
  description?: unknown;
  status?: unknown;
  priority?: unknown;
  assigneeId?: unknown;
  dueDate?: unknown;
}

interface UpdateTaskBody extends CreateTaskBody {
  version?: unknown;
}

// 1. LIST TASKS (search, combined filters, UTC overdue, sorting, pagination)
router.get('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.project) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found' } });
      return;
    }

    const {
      search,
      status,
      priority,
      assignee,
      overdue,
      sortBy = 'createdAt',
      sortOrder = 'desc',
      page = '1',
      limit = '10',
    } = req.query;

    const filter: TaskFilter = { projectId: req.project._id };

    if (typeof search === 'string' && search.trim()) {
      const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.title = { $regex: escaped, $options: 'i' };
    }

    if (typeof status === 'string' && status.trim()) {
      const rawStatuses = status.split(',').map((s) => s.trim());
      if (rawStatuses.some((s) => !isTaskStatus(s))) {
        res.status(400).json({ error: { code: 'INVALID_STATUS', message: 'Invalid status filter' } });
        return;
      }
      filter.status = { $in: rawStatuses.filter(isTaskStatus) };
    }

    if (typeof priority === 'string' && priority.trim()) {
      const rawPriorities = priority.split(',').map((p) => p.trim());
      if (rawPriorities.some((p) => !isTaskPriority(p))) {
        res.status(400).json({ error: { code: 'INVALID_PRIORITY', message: 'Invalid priority filter' } });
        return;
      }
      filter.priority = { $in: rawPriorities.filter(isTaskPriority) };
    }

    if (typeof assignee === 'string' && assignee.trim()) {
      if (assignee === 'unassigned') {
        filter.assigneeId = null;
      } else if (!mongoose.isValidObjectId(assignee)) {
        res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid assignee ID' } });
        return;
      } else {
        filter.assigneeId = new mongoose.Types.ObjectId(assignee);
      }
    }

    // Overdue = dueDate has passed in UTC AND status is not Done
    if (overdue === 'true') {
      filter.dueDate = { $lt: new Date(), $ne: null };
      filter.status = filter.status
        ? { ...filter.status, $ne: 'Done' }
        : { $ne: 'Done' };
    }

    const pageStr = typeof page === 'string' ? page : '1';
    const limitStr = typeof limit === 'string' ? limit : '10';
    const pageNum = Math.max(1, parseInt(pageStr, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limitStr, 10) || 10));
    const skip = (pageNum - 1) * limitNum;
    const dir: 1 | -1 = sortOrder === 'asc' ? 1 : -1;

    let tasks: unknown[];
    let total: number;

    if (sortBy === 'priority') {
      // Custom rank so Critical > High > Medium > Low (not alphabetical)
      const pipeline: PipelineStage[] = [
        { $match: filter },
        {
          $addFields: {
            priorityRank: {
              $switch: {
                branches: [
                  { case: { $eq: ['$priority', 'Critical'] }, then: 4 },
                  { case: { $eq: ['$priority', 'High'] }, then: 3 },
                  { case: { $eq: ['$priority', 'Medium'] }, then: 2 },
                  { case: { $eq: ['$priority', 'Low'] }, then: 1 },
                ],
                default: 0,
              },
            },
          },
        },
        { $sort: { priorityRank: dir, createdAt: -1 } },
        { $skip: skip },
        { $limit: limitNum },
      ];

      const [aggTasks, count] = await Promise.all([
        Task.aggregate(pipeline),
        Task.countDocuments(filter),
      ]);
      tasks = await Task.populate(aggTasks, [
        { path: 'assigneeId', select: 'name email' },
        { path: 'createdBy', select: 'name email' },
      ]);
      total = count;
    } else {
      const allowedSortFields = ['createdAt', 'dueDate'] as const;
      const sortField =
        typeof sortBy === 'string' && (allowedSortFields as readonly string[]).includes(sortBy)
          ? sortBy
          : 'createdAt';

      const [found, count] = await Promise.all([
        Task.find(filter)
          .sort({ [sortField]: dir })
          .skip(skip)
          .limit(limitNum)
          .populate('assigneeId', 'name email')
          .populate('createdBy', 'name email'),
        Task.countDocuments(filter),
      ]);
      tasks = found;
      total = count;
    }

    res.json({
      tasks,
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

// 2. GET SINGLE TASK
router.get('/:taskId', async (req: Request<{ taskId: string }>, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.project) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found' } });
      return;
    }

    if (!mongoose.isValidObjectId(req.params.taskId)) {
      res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid task ID' } });
      return;
    }

    const task = await Task.findOne({ _id: req.params.taskId, projectId: req.project._id })
      .populate('assigneeId', 'name email')
      .populate('createdBy', 'name email');

    if (!task) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Task not found' } });
      return;
    }
    res.json({ task });
  } catch (err) {
    next(err);
  }
});

// 3. CREATE TASK (with transaction + TASK_CREATED activity log)
router.post('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const session = await mongoose.startSession();
  try {
    if (!req.user || !req.project) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
      return;
    }

    const {
      title,
      description = '',
      status = 'Backlog',
      priority = 'Medium',
      assigneeId = null,
      dueDate = null,
    } = (req.body ?? {}) as CreateTaskBody;

    if (typeof title !== 'string' || !title.trim() || title.trim().length > 150) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Title is required (max 150 chars)' } });
      return;
    }
    if (typeof description !== 'string' || description.length > 5000) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Description max 5000 chars' } });
      return;
    }
    if (!isTaskStatus(status)) {
      res.status(400).json({ error: { code: 'INVALID_STATUS', message: 'Invalid task status' } });
      return;
    }
    if (!isTaskPriority(priority)) {
      res.status(400).json({ error: { code: 'INVALID_PRIORITY', message: 'Invalid task priority' } });
      return;
    }

    let validAssigneeId: string | null = null;
    if (assigneeId !== null && assigneeId !== '') {
      if (req.projectRole !== 'owner') {
        res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Only the project owner can assign tasks' } });
        return;
      }
      if (
        typeof assigneeId !== 'string' ||
        !mongoose.isValidObjectId(assigneeId) ||
        !isProjectMember(req.project, assigneeId)
      ) {
        res.status(400).json({ error: { code: 'INVALID_ASSIGNEE', message: 'Assignee must be a current project member' } });
        return;
      }
      validAssigneeId = assigneeId;
    }

    let parsedDueDate: Date | null = null;
    if (dueDate !== null && dueDate !== '') {
      if (typeof dueDate !== 'string' && typeof dueDate !== 'number' && !(dueDate instanceof Date)) {
        res.status(400).json({ error: { code: 'INVALID_DATE', message: 'Invalid dueDate format' } });
        return;
      }
      parsedDueDate = new Date(dueDate);
      if (Number.isNaN(parsedDueDate.getTime())) {
        res.status(400).json({ error: { code: 'INVALID_DATE', message: 'Invalid dueDate format' } });
        return;
      }
    }

    const projectId = req.project._id;
    const actorId = req.user.id;
    let createdTask: TaskDocument | undefined;

    await session.withTransaction(async () => {
      const [task] = await Task.create(
        [
          {
            projectId,
            title: title.trim(),
            description: description.trim(),
            status,
            priority,
            assigneeId: validAssigneeId,
            dueDate: parsedDueDate,
            createdBy: actorId,
          },
        ],
        { session }
      );

      await ActivityLog.create(
        [
          {
            projectId,
            actorId,
            action: 'TASK_CREATED',
            taskId: task._id,
            taskTitleSnapshot: task.title,
            newValue: { status: task.status, priority: task.priority },
          },
        ],
        { session }
      );

      createdTask = task;
    });

    if (!createdTask) {
      throw new Error('Failed to create task');
    }

    await createdTask.populate([
      { path: 'assigneeId', select: 'name email' },
      { path: 'createdBy', select: 'name email' },
    ]);

    res.status(201).json({ task: createdTask });
  } catch (err) {
    next(err);
  } finally {
    await session.endSession();
  }
});

// 4. UPDATE TASK (RBAC + optimistic concurrency 409 + transaction + ActivityLog)
router.patch('/:taskId', async (req: Request<{ taskId: string }>, res: Response, next: NextFunction): Promise<void> => {
  const session = await mongoose.startSession();
  try {
    if (!req.user || !req.project) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
      return;
    }

    if (!mongoose.isValidObjectId(req.params.taskId)) {
      res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid task ID' } });
      return;
    }

    const { version, title, description, status, priority, assigneeId, dueDate } = (req.body ?? {}) as UpdateTaskBody;

    if (typeof version !== 'number' || !Number.isInteger(version)) {
      res.status(400).json({ error: { code: 'VERSION_REQUIRED', message: 'Task version number is required' } });
      return;
    }

    const existing = await Task.findOne({ _id: req.params.taskId, projectId: req.project._id });
    if (!existing) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Task not found' } });
      return;
    }

    // Immediate stale check
    if (existing.version !== version) {
      res.status(409).json({
        error: { code: 'CONFLICT', message: 'Task was updated by another user. Please reload the latest version.' },
      });
      return;
    }

    const isOwner = req.projectRole === 'owner';
    const isCreator = existing.createdBy.toString() === req.user.id;
    const isEditingCoreFields =
      title !== undefined || description !== undefined || priority !== undefined || dueDate !== undefined;

    if (isEditingCoreFields && !isOwner && !isCreator) {
      res.status(403).json({
        error: { code: 'FORBIDDEN', message: 'Members can only edit tasks they created' },
      });
      return;
    }

    if (assigneeId !== undefined && !isOwner) {
      res.status(403).json({
        error: { code: 'FORBIDDEN', message: 'Only the project owner can assign or reassign tasks' },
      });
      return;
    }

    const updates: Partial<Pick<ITask, 'title' | 'description' | 'status' | 'priority' | 'dueDate'>> & {
      assigneeId?: string | null;
    } = {};

    if (title !== undefined) {
      if (typeof title !== 'string' || !title.trim() || title.trim().length > 150) {
        res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Title is required (max 150 chars)' } });
        return;
      }
      updates.title = title.trim();
    }
    if (description !== undefined) {
      if (typeof description !== 'string' || description.length > 5000) {
        res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Description max 5000 chars' } });
        return;
      }
      updates.description = description.trim();
    }
    if (status !== undefined) {
      if (!isTaskStatus(status)) {
        res.status(400).json({ error: { code: 'INVALID_STATUS', message: 'Invalid task status' } });
        return;
      }
      updates.status = status;
    }
    if (priority !== undefined) {
      if (!isTaskPriority(priority)) {
        res.status(400).json({ error: { code: 'INVALID_PRIORITY', message: 'Invalid task priority' } });
        return;
      }
      updates.priority = priority;
    }
    if (assigneeId !== undefined) {
      if (assigneeId === null || assigneeId === '') {
        updates.assigneeId = null;
      } else if (
        typeof assigneeId !== 'string' ||
        !mongoose.isValidObjectId(assigneeId) ||
        !isProjectMember(req.project, assigneeId)
      ) {
        res.status(400).json({ error: { code: 'INVALID_ASSIGNEE', message: 'Assignee must be a current project member' } });
        return;
      } else {
        updates.assigneeId = assigneeId;
      }
    }
    if (dueDate !== undefined) {
      if (dueDate === null || dueDate === '') {
        updates.dueDate = null;
      } else {
        if (typeof dueDate !== 'string' && typeof dueDate !== 'number' && !(dueDate instanceof Date)) {
          res.status(400).json({ error: { code: 'INVALID_DATE', message: 'Invalid dueDate format' } });
          return;
        }
        const parsed = new Date(dueDate);
        if (Number.isNaN(parsed.getTime())) {
          res.status(400).json({ error: { code: 'INVALID_DATE', message: 'Invalid dueDate format' } });
          return;
        }
        updates.dueDate = parsed;
      }
    }

    const projectId = req.project._id;
    const actorId = req.user.id;
    let updatedTask: TaskDocument | null = null;
    let conflict = false;

    await session.withTransaction(async () => {
      updatedTask = await Task.findOneAndUpdate(
        { _id: existing._id, projectId, version },
        { $set: updates, $inc: { version: 1 } },
        { returnDocument: 'after', session }
      );

      if (!updatedTask) {
        conflict = true;
        return;
      }

      const logs: Array<{
        projectId: mongoose.Types.ObjectId;
        actorId: string;
        action: ActivityAction;
        taskId: mongoose.Types.ObjectId;
        taskTitleSnapshot: string;
        previousValue: string | null;
        newValue: string | null;
      }> = [];

      if (updates.status && updates.status !== existing.status) {
        logs.push({
          projectId,
          actorId,
          action: 'STATUS_CHANGED',
          taskId: updatedTask._id,
          taskTitleSnapshot: updatedTask.title,
          previousValue: existing.status,
          newValue: updates.status,
        });
      }

      const prevAssignee = existing.assigneeId ? existing.assigneeId.toString() : null;
      const nextAssignee =
        updates.assigneeId !== undefined
          ? updates.assigneeId
            ? updates.assigneeId.toString()
            : null
          : prevAssignee;

      if (updates.assigneeId !== undefined && nextAssignee !== prevAssignee) {
        logs.push({
          projectId,
          actorId,
          action: 'ASSIGNEE_CHANGED',
          taskId: updatedTask._id,
          taskTitleSnapshot: updatedTask.title,
          previousValue: prevAssignee,
          newValue: nextAssignee,
        });
      }

      if (logs.length > 0) {
        await ActivityLog.create(logs, { session });
      }
    });

    if (conflict || !updatedTask) {
      res.status(409).json({
        error: { code: 'CONFLICT', message: 'Task was updated by another user. Please reload the latest version.' },
      });
      return;
    }

    const populatedTask: TaskDocument = updatedTask;
    await populatedTask.populate([
      { path: 'assigneeId', select: 'name email' },
      { path: 'createdBy', select: 'name email' },
    ]);

    res.json({ task: populatedTask });
  } catch (err) {
    next(err);
  } finally {
    await session.endSession();
  }
});

// 5. DELETE TASK (Owner or creator only, atomic transaction + readable ActivityLog)
router.delete('/:taskId', async (req: Request<{ taskId: string }>, res: Response, next: NextFunction): Promise<void> => {
  const session = await mongoose.startSession();
  try {
    if (!req.user || !req.project) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
      return;
    }

    if (!mongoose.isValidObjectId(req.params.taskId)) {
      res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid task ID' } });
      return;
    }

    const existing = await Task.findOne({ _id: req.params.taskId, projectId: req.project._id });
    if (!existing) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Task not found' } });
      return;
    }

    const isOwner = req.projectRole === 'owner';
    const isCreator = existing.createdBy.toString() === req.user.id;
    if (!isOwner && !isCreator) {
      res.status(403).json({
        error: { code: 'FORBIDDEN', message: 'Members can only delete tasks they created' },
      });
      return;
    }

    const projectId = req.project._id;
    const actorId = req.user.id;

    await session.withTransaction(async () => {
      await Task.deleteOne({ _id: existing._id, projectId }, { session });

      await ActivityLog.create(
        [
          {
            projectId,
            actorId,
            action: 'TASK_DELETED',
            taskId: existing._id,
            taskTitleSnapshot: existing.title,
            previousValue: { status: existing.status, priority: existing.priority },
          },
        ],
        { session }
      );
    });

    res.status(200).json({ message: 'Task deleted' });
  } catch (err) {
    next(err);
  } finally {
    await session.endSession();
  }
});

export default router;
