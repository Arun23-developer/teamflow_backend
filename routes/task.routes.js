const express = require('express');
const mongoose = require('mongoose');
const Task = require('../models/Task');
const { TASK_STATUSES, TASK_PRIORITIES } = require('../models/Task');
const ActivityLog = require('../models/ActivityLog');
const { requireAuth } = require('../middleware/auth');
const { requireProjectMember } = require('../middleware/projectAuth');

const router = express.Router({ mergeParams: true });

router.use(requireAuth, requireProjectMember);

function isProjectMember(project, userId) {
  return project.members.some((m) => m.userId.toString() === userId.toString());
}

// 1. LIST TASKS (search, combined filters, UTC overdue, sorting, pagination)
router.get('/', async (req, res, next) => {
  try {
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

    const filter = { projectId: req.project._id };

    if (typeof search === 'string' && search.trim()) {
      const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.title = { $regex: escaped, $options: 'i' };
    }

    if (typeof status === 'string' && status.trim()) {
      const statuses = status.split(',').map((s) => s.trim());
      if (statuses.some((s) => !TASK_STATUSES.includes(s))) {
        return res.status(400).json({ error: { code: 'INVALID_STATUS', message: 'Invalid status filter' } });
      }
      filter.status = { $in: statuses };
    }

    if (typeof priority === 'string' && priority.trim()) {
      const priorities = priority.split(',').map((p) => p.trim());
      if (priorities.some((p) => !TASK_PRIORITIES.includes(p))) {
        return res.status(400).json({ error: { code: 'INVALID_PRIORITY', message: 'Invalid priority filter' } });
      }
      filter.priority = { $in: priorities };
    }

    if (typeof assignee === 'string' && assignee.trim()) {
      if (assignee === 'unassigned') {
        filter.assigneeId = null;
      } else if (!mongoose.isValidObjectId(assignee)) {
        return res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid assignee ID' } });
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

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 10));
    const skip = (pageNum - 1) * limitNum;
    const dir = sortOrder === 'asc' ? 1 : -1;

    let tasks;
    let total;

    if (sortBy === 'priority') {
      // Custom rank so Critical > High > Medium > Low (not alphabetical)
      const pipeline = [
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
      const allowedSortFields = ['createdAt', 'dueDate'];
      const sortField = allowedSortFields.includes(sortBy) ? sortBy : 'createdAt';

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
router.get('/:taskId', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.taskId)) {
      return res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid task ID' } });
    }

    const task = await Task.findOne({ _id: req.params.taskId, projectId: req.project._id })
      .populate('assigneeId', 'name email')
      .populate('createdBy', 'name email');

    if (!task) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Task not found' } });
    }
    res.json({ task });
  } catch (err) {
    next(err);
  }
});

// 3. CREATE TASK (with transaction + TASK_CREATED activity log)
router.post('/', async (req, res, next) => {
  const session = await mongoose.startSession();
  try {
    const { title, description = '', status = 'Backlog', priority = 'Medium', assigneeId = null, dueDate = null } = req.body || {};

    if (typeof title !== 'string' || !title.trim() || title.trim().length > 150) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Title is required (max 150 chars)' } });
    }
    if (typeof description !== 'string' || description.length > 5000) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Description max 5000 chars' } });
    }
    if (!TASK_STATUSES.includes(status)) {
      return res.status(400).json({ error: { code: 'INVALID_STATUS', message: 'Invalid task status' } });
    }
    if (!TASK_PRIORITIES.includes(priority)) {
      return res.status(400).json({ error: { code: 'INVALID_PRIORITY', message: 'Invalid task priority' } });
    }

    if (assigneeId !== null && assigneeId !== '') {
      if (req.projectRole !== 'owner') {
        return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Only the project owner can assign tasks' } });
      }
      if (!mongoose.isValidObjectId(assigneeId) || !isProjectMember(req.project, assigneeId)) {
        return res.status(400).json({ error: { code: 'INVALID_ASSIGNEE', message: 'Assignee must be a current project member' } });
      }
    }

    let parsedDueDate = null;
    if (dueDate) {
      parsedDueDate = new Date(dueDate);
      if (Number.isNaN(parsedDueDate.getTime())) {
        return res.status(400).json({ error: { code: 'INVALID_DATE', message: 'Invalid dueDate format' } });
      }
    }

    let createdTask;
    await session.withTransaction(async () => {
      const [task] = await Task.create(
        [
          {
            projectId: req.project._id,
            title: title.trim(),
            description: description.trim(),
            status,
            priority,
            assigneeId: assigneeId || null,
            dueDate: parsedDueDate,
            createdBy: req.user.id,
          },
        ],
        { session }
      );

      await ActivityLog.create(
        [
          {
            projectId: req.project._id,
            actorId: req.user.id,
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
router.patch('/:taskId', async (req, res, next) => {
  const session = await mongoose.startSession();
  try {
    if (!mongoose.isValidObjectId(req.params.taskId)) {
      return res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid task ID' } });
    }

    const { version, title, description, status, priority, assigneeId, dueDate } = req.body || {};

    if (typeof version !== 'number') {
      return res.status(400).json({ error: { code: 'VERSION_REQUIRED', message: 'Task version number is required' } });
    }

    const existing = await Task.findOne({ _id: req.params.taskId, projectId: req.project._id });
    if (!existing) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Task not found' } });
    }

    // Immediate stale check
    if (existing.version !== version) {
      return res.status(409).json({
        error: { code: 'CONFLICT', message: 'Task was updated by another user. Please reload the latest version.' },
      });
    }

    const isOwner = req.projectRole === 'owner';
    const isCreator = existing.createdBy.toString() === req.user.id;
    const isEditingCoreFields =
      title !== undefined || description !== undefined || priority !== undefined || dueDate !== undefined;

    if (isEditingCoreFields && !isOwner && !isCreator) {
      return res.status(403).json({
        error: { code: 'FORBIDDEN', message: 'Members can only edit tasks they created' },
      });
    }

    if (assigneeId !== undefined && !isOwner) {
      return res.status(403).json({
        error: { code: 'FORBIDDEN', message: 'Only the project owner can assign or reassign tasks' },
      });
    }

    const updates = {};
    if (title !== undefined) {
      if (typeof title !== 'string' || !title.trim() || title.trim().length > 150) {
        return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Title is required (max 150 chars)' } });
      }
      updates.title = title.trim();
    }
    if (description !== undefined) {
      if (typeof description !== 'string' || description.length > 5000) {
        return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Description max 5000 chars' } });
      }
      updates.description = description.trim();
    }
    if (status !== undefined) {
      if (!TASK_STATUSES.includes(status)) {
        return res.status(400).json({ error: { code: 'INVALID_STATUS', message: 'Invalid task status' } });
      }
      updates.status = status;
    }
    if (priority !== undefined) {
      if (!TASK_PRIORITIES.includes(priority)) {
        return res.status(400).json({ error: { code: 'INVALID_PRIORITY', message: 'Invalid task priority' } });
      }
      updates.priority = priority;
    }
    if (assigneeId !== undefined) {
      if (assigneeId === null || assigneeId === '') {
        updates.assigneeId = null;
      } else if (!mongoose.isValidObjectId(assigneeId) || !isProjectMember(req.project, assigneeId)) {
        return res.status(400).json({ error: { code: 'INVALID_ASSIGNEE', message: 'Assignee must be a current project member' } });
      } else {
        updates.assigneeId = assigneeId;
      }
    }
    if (dueDate !== undefined) {
      if (dueDate === null || dueDate === '') {
        updates.dueDate = null;
      } else {
        const parsed = new Date(dueDate);
        if (Number.isNaN(parsed.getTime())) {
          return res.status(400).json({ error: { code: 'INVALID_DATE', message: 'Invalid dueDate format' } });
        }
        updates.dueDate = parsed;
      }
    }

    let updatedTask;
    let conflict = false;

    await session.withTransaction(async () => {
      updatedTask = await Task.findOneAndUpdate(
        { _id: existing._id, projectId: req.project._id, version },
        { $set: updates, $inc: { version: 1 } },
        { new: true, session }
      );

      if (!updatedTask) {
        conflict = true;
        return;
      }

      const logs = [];
      if (updates.status && updates.status !== existing.status) {
        logs.push({
          projectId: req.project._id,
          actorId: req.user.id,
          action: 'STATUS_CHANGED',
          taskId: updatedTask._id,
          taskTitleSnapshot: updatedTask.title,
          previousValue: existing.status,
          newValue: updates.status,
        });
      }

      const prevAssignee = existing.assigneeId ? existing.assigneeId.toString() : null;
      const nextAssignee = updates.assigneeId !== undefined
        ? (updates.assigneeId ? updates.assigneeId.toString() : null)
        : prevAssignee;

      if (updates.assigneeId !== undefined && nextAssignee !== prevAssignee) {
        logs.push({
          projectId: req.project._id,
          actorId: req.user.id,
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

    if (conflict) {
      return res.status(409).json({
        error: { code: 'CONFLICT', message: 'Task was updated by another user. Please reload the latest version.' },
      });
    }

    await updatedTask.populate([
      { path: 'assigneeId', select: 'name email' },
      { path: 'createdBy', select: 'name email' },
    ]);

    res.json({ task: updatedTask });
  } catch (err) {
    next(err);
  } finally {
    await session.endSession();
  }
});

// 5. DELETE TASK (Owner or creator only, atomic transaction + readable ActivityLog)
router.delete('/:taskId', async (req, res, next) => {
  const session = await mongoose.startSession();
  try {
    if (!mongoose.isValidObjectId(req.params.taskId)) {
      return res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid task ID' } });
    }

    const existing = await Task.findOne({ _id: req.params.taskId, projectId: req.project._id });
    if (!existing) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Task not found' } });
    }

    const isOwner = req.projectRole === 'owner';
    const isCreator = existing.createdBy.toString() === req.user.id;
    if (!isOwner && !isCreator) {
      return res.status(403).json({
        error: { code: 'FORBIDDEN', message: 'Members can only delete tasks they created' },
      });
    }

    await session.withTransaction(async () => {
      await Task.deleteOne({ _id: existing._id, projectId: req.project._id }, { session });

      await ActivityLog.create(
        [
          {
            projectId: req.project._id,
            actorId: req.user.id,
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

module.exports = router;