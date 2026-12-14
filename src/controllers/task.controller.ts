import type { NextFunction, Request, Response } from 'express';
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
import Comment from '../models/Comment.js';
import { parsePaginationQuery } from '../utils/pagination.js';

interface TaskFilter {
  projectId: mongoose.Types.ObjectId;
  title?: { $regex: string; $options: string };
  status?: { $in?: TaskStatus[]; $ne?: TaskStatus };
  priority?: { $in: TaskPriority[] };
  assigneeId?: mongoose.Types.ObjectId | null;
  dueDate?: { $lt: Date; $ne: null };
  $and?: Array<Record<string, unknown>>;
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

interface TaskActivityEntry {
  projectId: mongoose.Types.ObjectId;
  actorId: string;
  action: ActivityAction;
  taskId: mongoose.Types.ObjectId;
  taskTitleSnapshot: string;
  previousValue: string | null;
  newValue: string | null;
}

const VALID_SORT_FIELDS = ['createdAt', 'priority', 'dueDate'] as const;
const VALID_SORT_ORDERS = ['asc', 'desc'] as const;

function isProjectMember(project: ProjectDocument, userId: string): boolean {
  return project.members.some((m) => m.userId.toString() === userId);
}

function isTaskStatus(value: unknown): value is TaskStatus {
  return typeof value === 'string' && (TASK_STATUSES as readonly string[]).includes(value);
}

function isTaskPriority(value: unknown): value is TaskPriority {
  return typeof value === 'string' && (TASK_PRIORITIES as readonly string[]).includes(value);
}

/** Validate that YYYY-MM-DD represents a real calendar date without JS Date overflow (e.g. Feb 31). */
function isValidCalendarYmd(year: number, month: number, day: number): boolean {
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/** Parse and validate an optional ISO/date string or Date; returns undefined when invalid. */
function parseDueDate(value: unknown): Date | null | undefined {
  if (value === null || value === '') {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value;
  }
  if (typeof value !== 'string') {
    return undefined;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    const day = Number(ymdMatch[3]);
    if (!isValidCalendarYmd(year, month, day)) {
      return undefined;
    }
    return new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999));
  }

  const isoPrefixMatch = /^(\d{4})-(\d{2})-(\d{2})T/.exec(trimmed);
  if (isoPrefixMatch) {
    const year = Number(isoPrefixMatch[1]);
    const month = Number(isoPrefixMatch[2]);
    const day = Number(isoPrefixMatch[3]);
    if (!isValidCalendarYmd(year, month, day)) {
      return undefined;
    }
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

/** Validate and normalize an optional assigneeId against project membership and owner RBAC. */
function resolveAssigneeUpdate(
  assigneeId: unknown,
  project: ProjectDocument,
  projectRole: Request['projectRole'],
  res: Response
): { ok: true; value: mongoose.Types.ObjectId | null } | { ok: false } {
  if (assigneeId === null || assigneeId === '') {
    return { ok: true, value: null };
  }
  if (projectRole !== 'owner') {
    res.status(403).json({
      error: { code: 'FORBIDDEN', message: 'Only the project owner can assign or reassign tasks' },
    });
    return { ok: false };
  }
  if (
    typeof assigneeId !== 'string' ||
    !mongoose.isValidObjectId(assigneeId) ||
    !isProjectMember(project, assigneeId)
  ) {
    res.status(400).json({
      error: { code: 'INVALID_ASSIGNEE', message: 'Assignee must be a current project member' },
    });
    return { ok: false };
  }
  return { ok: true, value: new mongoose.Types.ObjectId(assigneeId) };
}

/** List tasks with search, combined filters, UTC overdue detection, priority/dueDate sorting, and pagination. */
export async function listTasks(req: Request, res: Response, next: NextFunction): Promise<void> {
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
      page,
      limit,
    } = req.query;

    const filter: TaskFilter = { projectId: req.project._id };

    if (typeof search === 'string' && search.trim()) {
      const trimmedSearch = search.trim();
      if (trimmedSearch.length > 200) {
        res.status(400).json({
          error: { code: 'VALIDATION_ERROR', message: 'Search query max 200 characters' },
        });
        return;
      }
      const escaped = trimmedSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
    if (overdue !== undefined && overdue !== '') {
      if (overdue !== 'true' && overdue !== 'false') {
        res.status(400).json({
          error: { code: 'VALIDATION_ERROR', message: 'Overdue filter must be true or false' },
        });
        return;
      }
      const nowUtc = new Date();
      if (overdue === 'true') {
        filter.dueDate = { $lt: nowUtc, $ne: null };
        filter.status = filter.status ? { ...filter.status, $ne: 'Done' } : { $ne: 'Done' };
      } else {
        filter.$and = [
          {
            $or: [{ dueDate: null }, { dueDate: { $gte: nowUtc } }, { status: 'Done' }],
          },
        ];
      }
    }

    const sortByStr = typeof sortBy === 'string' && sortBy.trim() ? sortBy.trim() : 'createdAt';
    if (!(VALID_SORT_FIELDS as readonly string[]).includes(sortByStr)) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Invalid sortBy field' },
      });
      return;
    }

    const sortOrderStr = typeof sortOrder === 'string' && sortOrder.trim() ? sortOrder.trim() : 'desc';
    if (!(VALID_SORT_ORDERS as readonly string[]).includes(sortOrderStr)) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Invalid sortOrder value' },
      });
      return;
    }

    const parsedPagination = parsePaginationQuery(page, limit, 10, 100);
    if (!parsedPagination.ok) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: parsedPagination.message },
      });
      return;
    }

    const { page: pageNum, limit: limitNum, skip } = parsedPagination;
    const dir: 1 | -1 = sortOrderStr === 'asc' ? 1 : -1;

    let tasks: unknown[];
    let total: number;

    if (sortByStr === 'priority') {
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
        { $sort: { priorityRank: dir, createdAt: -1, _id: -1 } },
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
    } else if (sortByStr === 'dueDate') {
      // Push undated (dueDate: null) tasks last regardless of asc/desc ordering.
      const pipeline: PipelineStage[] = [
        { $match: filter },
        {
          $addFields: {
            dueDateNullRank: { $cond: [{ $ne: ['$dueDate', null] }, 0, 1] },
          },
        },
        { $sort: { dueDateNullRank: 1, dueDate: dir, createdAt: -1, _id: -1 } },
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
      const [found, count] = await Promise.all([
        Task.find(filter)
          .sort({ createdAt: dir, _id: dir })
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
}

/** Get a single task scoped to the current project. */
export async function getTask(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.project) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found' } });
      return;
    }

    const { taskId } = req.params;
    if (typeof taskId !== 'string' || !mongoose.isValidObjectId(taskId)) {
      res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid task ID' } });
      return;
    }

    const task = await Task.findOne({ _id: taskId, projectId: req.project._id })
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
}

/** Create a task and record a TASK_CREATED activity log in a transaction. */
export async function createTask(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!req.user || !req.project) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
    return;
  }

  const body = (req.body ?? {}) as CreateTaskBody;
  const {
    title,
    description: rawDescription,
    status = 'Backlog',
    priority = 'Medium',
    assigneeId = null,
    dueDate = null,
  } = body;
  const description = rawDescription === undefined || rawDescription === null ? '' : rawDescription;

  if (typeof title !== 'string' || !title.trim() || title.trim().length > 150) {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Title is required (max 150 chars)' } });
    return;
  }
  if (typeof description !== 'string' || description.trim().length > 5000) {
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

  const assigneeResult = resolveAssigneeUpdate(assigneeId, req.project, req.projectRole, res);
  if (!assigneeResult.ok) {
    return;
  }

  const parsedDueDate = parseDueDate(dueDate);
  if (parsedDueDate === undefined) {
    res.status(400).json({ error: { code: 'INVALID_DATE', message: 'Invalid dueDate format' } });
    return;
  }

  const session = await mongoose.startSession();
  try {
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
            assigneeId: assigneeResult.value,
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
}

/** Update a task with RBAC, optimistic concurrency version check, and activity logging. */
export async function updateTask(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!req.user || !req.project) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
    return;
  }

  const { taskId } = req.params;
  if (typeof taskId !== 'string' || !mongoose.isValidObjectId(taskId)) {
    res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid task ID' } });
    return;
  }

  const { version, title, description: rawDescription, status, priority, assigneeId, dueDate } =
    (req.body ?? {}) as UpdateTaskBody;

  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
    res.status(400).json({
      error: { code: 'VERSION_REQUIRED', message: 'Valid non-negative task version number is required' },
    });
    return;
  }

  const hasAnyUpdate =
    title !== undefined ||
    rawDescription !== undefined ||
    status !== undefined ||
    priority !== undefined ||
    assigneeId !== undefined ||
    dueDate !== undefined;

  if (!hasAnyUpdate) {
    res.status(400).json({
      error: { code: 'VALIDATION_ERROR', message: 'At least one task field must be provided' },
    });
    return;
  }

  const existing = await Task.findOne({ _id: taskId, projectId: req.project._id });
  if (!existing) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Task not found' } });
    return;
  }

  const isOwner = req.projectRole === 'owner';
  const isCreator = existing.createdBy.toString() === req.user.id;
  const isEditingCoreFields =
    title !== undefined || rawDescription !== undefined || priority !== undefined || dueDate !== undefined;

  if (isEditingCoreFields && !isOwner && !isCreator) {
    res.status(403).json({
      error: { code: 'FORBIDDEN', message: 'Members can only edit tasks they created' },
    });
    return;
  }

  const isClearingExistingAssignee =
    (assigneeId === null || assigneeId === '') && existing.assigneeId !== null;
  const isSettingAssignee = assigneeId !== undefined && assigneeId !== null && assigneeId !== '';
  if (!isOwner && (isSettingAssignee || isClearingExistingAssignee)) {
    res.status(403).json({
      error: { code: 'FORBIDDEN', message: 'Only the project owner can assign or reassign tasks' },
    });
    return;
  }

  const updates: Partial<Pick<ITask, 'title' | 'description' | 'status' | 'priority' | 'assigneeId' | 'dueDate'>> = {};

  if (title !== undefined) {
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 150) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Title is required (max 150 chars)' } });
      return;
    }
    updates.title = title.trim();
  }
  if (rawDescription !== undefined) {
    const normalizedDesc = rawDescription === null ? '' : rawDescription;
    if (typeof normalizedDesc !== 'string' || normalizedDesc.trim().length > 5000) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Description max 5000 chars' } });
      return;
    }
    updates.description = normalizedDesc.trim();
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
    const assigneeResult = resolveAssigneeUpdate(assigneeId, req.project, req.projectRole, res);
    if (!assigneeResult.ok) {
      return;
    }
    updates.assigneeId = assigneeResult.value;
  }
  if (dueDate !== undefined) {
    const parsedDueDate = parseDueDate(dueDate);
    if (parsedDueDate === undefined) {
      res.status(400).json({ error: { code: 'INVALID_DATE', message: 'Invalid dueDate format' } });
      return;
    }
    updates.dueDate = parsedDueDate;
  }

  if (existing.version !== version) {
    res.status(409).json({
      error: { code: 'CONFLICT', message: 'Task was updated by another user. Please reload the latest version.' },
    });
    return;
  }

  const session = await mongoose.startSession();
  try {
    const projectId = req.project._id;
    const actorId = req.user.id;
    let updatedTask: TaskDocument | null = null;
    let conflict = false;

    await session.withTransaction(async () => {
      updatedTask = await Task.findOneAndUpdate(
        { _id: existing._id, projectId, version },
        { $set: updates, $inc: { version: 1 } },
        { returnDocument: 'after', runValidators: true, session }
      );

      if (!updatedTask) {
        conflict = true;
        return;
      }

      const logs: TaskActivityEntry[] = [];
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
        await ActivityLog.create(logs, { session, ordered: true });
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
}

/** Delete a task (owner or creator) and cascade-delete comments inside a transaction. */
export async function deleteTask(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!req.user || !req.project) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
    return;
  }

  const { taskId } = req.params;
  if (typeof taskId !== 'string' || !mongoose.isValidObjectId(taskId)) {
    res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid task ID' } });
    return;
  }

  const existing = await Task.findOne({ _id: taskId, projectId: req.project._id });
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

  const session = await mongoose.startSession();
  try {
    const projectId = req.project._id;
    const actorId = req.user.id;
    let notFound = false;

    await session.withTransaction(async () => {
      const delRes = await Task.deleteOne({ _id: existing._id, projectId }, { session });
      if (delRes.deletedCount === 0) {
        notFound = true;
        return;
      }

      await Comment.deleteMany({ taskId: existing._id }, { session });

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

    if (notFound) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Task not found' } });
      return;
    }

    res.status(200).json({ message: 'Task deleted' });
  } catch (err) {
    next(err);
  } finally {
    await session.endSession();
  }
}
