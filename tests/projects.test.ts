import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';

interface StoredUser {
  _id: mongoose.Types.ObjectId;
  name: string;
  email: string;
  passwordHash: string;
  tokenVersion: number;
  createdAt: Date;
}

interface StoredProjectMember {
  userId: mongoose.Types.ObjectId;
  role: 'owner' | 'member';
  joinedAt: Date;
}

interface StoredProject {
  _id: mongoose.Types.ObjectId;
  name: string;
  description: string;
  ownerId: mongoose.Types.ObjectId;
  members: StoredProjectMember[];
  createdAt: Date;
  updatedAt: Date;
}

interface StoredTask {
  _id: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  title: string;
  description: string;
  status: string;
  priority: string;
  assigneeId: mongoose.Types.ObjectId | null;
  dueDate: Date | null;
  createdBy: mongoose.Types.ObjectId;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredComment {
  _id: mongoose.Types.ObjectId;
  taskId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  authorId: mongoose.Types.ObjectId;
  body: string;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredActivity {
  _id: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  actorId: mongoose.Types.ObjectId;
  action: string;
  taskId: mongoose.Types.ObjectId | null;
  taskTitleSnapshot: string | null;
  previousValue: unknown;
  newValue: unknown;
  createdAt: Date;
}

const stores = {
  users: new Map<string, StoredUser>(),
  projects: new Map<string, StoredProject>(),
  tasks: new Map<string, StoredTask>(),
  comments: new Map<string, StoredComment>(),
  activities: new Map<string, StoredActivity>(),
};

function idEq(a: unknown, b: unknown): boolean {
  if (a === null || b === null || a === undefined || b === undefined) return a === b;
  return String(a) === String(b);
}

function userPublic(userId: unknown) {
  const user = stores.users.get(String(userId));
  return user ? { _id: user._id, name: user.name, email: user.email } : userId;
}

function hydrateProject(doc: StoredProject) {
  const obj: Record<string, unknown> = {
    _id: doc._id,
    name: doc.name,
    description: doc.description,
    ownerId: doc.ownerId,
    members: doc.members.map((m) => ({ ...m })),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    populate: async (pathOrSpecs: string | Array<{ path: string }>) => {
      const paths = Array.isArray(pathOrSpecs)
        ? pathOrSpecs.map((p) => p.path)
        : [pathOrSpecs];
      for (const path of paths) {
        if (path === 'ownerId') {
          obj.ownerId = userPublic(doc.ownerId);
        } else if (path === 'members.userId') {
          obj.members = doc.members.map((m) => ({
            userId: userPublic(m.userId),
            role: m.role,
            joinedAt: m.joinedAt,
          }));
        }
      }
      return obj;
    },
  };
  return obj;
}

function hydrateTask(doc: StoredTask) {
  const obj: Record<string, unknown> = {
    _id: doc._id,
    projectId: doc.projectId,
    title: doc.title,
    description: doc.description,
    status: doc.status,
    priority: doc.priority,
    assigneeId: doc.assigneeId,
    dueDate: doc.dueDate,
    createdBy: doc.createdBy,
    version: doc.version,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    populate: async (specs: string | Array<{ path: string }>) => {
      const paths = Array.isArray(specs) ? specs.map((s) => s.path) : [specs];
      for (const path of paths) {
        if (path === 'assigneeId' && doc.assigneeId) {
          obj.assigneeId = userPublic(doc.assigneeId);
        } else if (path === 'createdBy') {
          obj.createdBy = userPublic(doc.createdBy);
        }
      }
      return obj;
    },
  };
  return obj;
}

function hydrateComment(doc: StoredComment) {
  const obj: Record<string, unknown> = {
    _id: doc._id,
    taskId: doc.taskId,
    projectId: doc.projectId,
    authorId: doc.authorId,
    body: doc.body,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    populate: async (pathOrSpecs: string | Array<{ path: string }>) => {
      const paths = Array.isArray(pathOrSpecs)
        ? pathOrSpecs.map((s) => s.path)
        : [pathOrSpecs];
      for (const path of paths) {
        if (path === 'authorId') {
          obj.authorId = userPublic(doc.authorId);
        }
      }
      return obj;
    },
  };
  return obj;
}

function hydrateActivity(doc: StoredActivity) {
  const task = doc.taskId ? stores.tasks.get(doc.taskId.toString()) : null;
  return {
    _id: doc._id,
    projectId: doc.projectId,
    actorId: userPublic(doc.actorId),
    action: doc.action,
    taskId: task ? { _id: task._id, title: task.title, status: task.status } : null,
    taskTitleSnapshot: doc.taskTitleSnapshot,
    previousValue: doc.previousValue,
    newValue: doc.newValue,
    createdAt: doc.createdAt,
  };
}

function makeChain<T>(compute: () => T) {
  let pendingPopulate: string[] = [];
  let skipCount = 0;
  let limitCount: number | null = null;
  let sortSpec: Record<string, 1 | -1> | null = null;
  const chain: Record<string, unknown> = {
    sort: (spec?: Record<string, 1 | -1>) => {
      if (spec) sortSpec = spec;
      return chain;
    },
    skip: (n: number) => {
      skipCount = n;
      return chain;
    },
    limit: (n: number) => {
      limitCount = n;
      return chain;
    },
    select: () => chain,
    session: () => chain,
    populate(path: string | Array<{ path: string }>) {
      if (Array.isArray(path)) {
        pendingPopulate.push(...path.map((p) => p.path));
      } else {
        pendingPopulate.push(path);
      }
      return chain;
    },
    then: (onFulfilled?: (val: T) => unknown, onRejected?: (err: unknown) => unknown) => {
      return Promise.resolve().then(async () => {
        let res = compute();
        if (Array.isArray(res)) {
          if (sortSpec) {
            const entries = Object.entries(sortSpec);
            res = [...res].sort((a, b) => {
              for (const [field, dir] of entries) {
                const av = (a as Record<string, unknown>)[field];
                const bv = (b as Record<string, unknown>)[field];
                if (av == null && bv == null) continue;
                if (av == null) return 1;
                if (bv == null) return -1;
                const an = av instanceof Date ? av.getTime() : Number(av);
                const bn = bv instanceof Date ? bv.getTime() : Number(bv);
                if (an !== bn) return (an - bn) * dir;
              }
              return 0;
            }) as T;
          }
          if (skipCount > 0 || limitCount !== null) {
            res = res.slice(skipCount, limitCount !== null ? skipCount + limitCount : undefined) as T;
          }
          for (const item of res as unknown[]) {
            if (item && typeof item === 'object' && 'populate' in item && pendingPopulate.length > 0) {
              await (item as { populate: (p: Array<{ path: string }>) => Promise<unknown> }).populate(
                pendingPopulate.map((p) => ({ path: p }))
              );
            }
          }
        } else if (res && typeof res === 'object' && 'populate' in res && pendingPopulate.length > 0) {
          await (res as { populate: (p: Array<{ path: string }>) => Promise<unknown> }).populate(
            pendingPopulate.map((p) => ({ path: p }))
          );
        }
        return res;
      }).then(onFulfilled, onRejected);
    },
  };
  return chain;
}

vi.mock('../src/models/User.js', () => {
  const UserModel = {
    findOne(query: { email?: string }) {
      const targetEmail = typeof query.email === 'string' ? query.email.toLowerCase() : '';
      const found = Array.from(stores.users.values()).find((u) => u.email === targetEmail) ?? null;
      return makeChain(() => (found ? { ...found } : null));
    },
    findById(id: string) {
      const found = stores.users.get(String(id)) ?? null;
      return makeChain(() => (found ? { ...found } : null));
    },
    async create(data: { name: string; email: string; passwordHash: string }) {
      const record: StoredUser = {
        _id: new mongoose.Types.ObjectId(),
        name: data.name,
        email: data.email.toLowerCase(),
        passwordHash: data.passwordHash,
        tokenVersion: 0,
        createdAt: new Date(),
      };
      stores.users.set(record._id.toString(), record);
      return { ...record };
    },
    async updateOne(filter: { _id: string }, update: { $inc?: { tokenVersion?: number } }) {
      const record = stores.users.get(String(filter._id));
      if (record && update.$inc?.tokenVersion) {
        record.tokenVersion += update.$inc.tokenVersion;
      }
      return { acknowledged: true };
    },
  };
  return { User: UserModel, default: UserModel };
});

vi.mock('../src/models/Project.js', () => {
  const ProjectModel = {
    async create(data: {
      name: string;
      description?: string;
      ownerId: string;
      members: Array<{ userId: string; role: 'owner' | 'member' }>;
    }) {
      const now = new Date();
      const record: StoredProject = {
        _id: new mongoose.Types.ObjectId(),
        name: data.name,
        description: data.description ?? '',
        ownerId: new mongoose.Types.ObjectId(data.ownerId),
        members: data.members.map((m) => ({
          userId: new mongoose.Types.ObjectId(m.userId),
          role: m.role,
          joinedAt: now,
        })),
        createdAt: now,
        updatedAt: now,
      };
      stores.projects.set(record._id.toString(), record);
      return hydrateProject(record);
    },
    find(query: Record<string, unknown>) {
      const memberUserId = query['members.userId'];
      return makeChain(() =>
        Array.from(stores.projects.values())
          .filter((p) => !memberUserId || p.members.some((m) => idEq(m.userId, memberUserId)))
          .map(hydrateProject)
      );
    },
    findById(id: string) {
      return makeChain(() => {
        const p = stores.projects.get(String(id));
        return p ? hydrateProject(p) : null;
      });
    },
    findByIdAndUpdate(id: string, update: { $set?: { name?: string; description?: string } }) {
      return makeChain(() => {
        const p = stores.projects.get(String(id));
        if (!p) return null;
        if (update.$set?.name !== undefined) p.name = update.$set.name;
        if (update.$set?.description !== undefined) p.description = update.$set.description;
        p.updatedAt = new Date();
        return hydrateProject(p);
      });
    },
    async updateOne(
      filter: { _id: unknown; 'members.userId'?: unknown },
      update: {
        $push?: { members?: { userId: mongoose.Types.ObjectId; role: 'owner' | 'member' } };
        $pull?: { members?: { userId: string } };
      }
    ) {
      const p = stores.projects.get(String(filter._id));
      if (!p) return { modifiedCount: 0 };
      const memberFilter = filter['members.userId'];
      if (
        memberFilter &&
        typeof memberFilter === 'object' &&
        '$ne' in memberFilter
      ) {
        const excluded = (memberFilter as { $ne?: unknown }).$ne;
        if (p.members.some((m) => idEq(m.userId, excluded))) {
          return { modifiedCount: 0 };
        }
      } else if (memberFilter !== undefined) {
        if (!p.members.some((m) => idEq(m.userId, memberFilter))) {
          return { modifiedCount: 0 };
        }
      }
      if (update.$push?.members) {
        p.members.push({
          userId: new mongoose.Types.ObjectId(update.$push.members.userId),
          role: update.$push.members.role,
          joinedAt: new Date(),
        });
      }
      if (update.$pull?.members) {
        p.members = p.members.filter((m) => !idEq(m.userId, update.$pull!.members!.userId));
      }
      p.updatedAt = new Date();
      return { modifiedCount: 1 };
    },
    async deleteOne(filter: { _id: unknown }) {
      const existed = stores.projects.delete(String(filter._id));
      return { deletedCount: existed ? 1 : 0 };
    },
  };
  return { Project: ProjectModel, default: ProjectModel };
});

function matchesTaskFilter(t: StoredTask, filter: Record<string, unknown>): boolean {
  if (filter.projectId && !idEq(t.projectId, filter.projectId)) return false;
  if ('assigneeId' in filter && !idEq(t.assigneeId, filter.assigneeId)) return false;
  const titleFilter = filter.title as { $regex?: string; $options?: string } | undefined;
  if (titleFilter?.$regex) {
    const regex = new RegExp(titleFilter.$regex, titleFilter.$options ?? '');
    if (!regex.test(t.title)) return false;
  }
  const statusFilter = filter.status;
  if (typeof statusFilter === 'string') {
    if (t.status !== statusFilter) return false;
  } else if (statusFilter && typeof statusFilter === 'object') {
    const sf = statusFilter as { $in?: string[]; $ne?: string };
    if (sf.$in && !sf.$in.includes(t.status)) return false;
    if (sf.$ne && t.status === sf.$ne) return false;
  }
  const priorityFilter = filter.priority as { $in?: string[] } | undefined;
  if (priorityFilter?.$in && !priorityFilter.$in.includes(t.priority)) return false;
  if ('dueDate' in filter) {
    const df = filter.dueDate;
    if (df === null) {
      if (t.dueDate !== null) return false;
    } else if (df && typeof df === 'object') {
      const dueObj = df as { $lt?: Date; $gte?: Date; $ne?: null };
      if (dueObj.$ne === null && t.dueDate === null) return false;
      if (dueObj.$lt && (!(t.dueDate instanceof Date) || t.dueDate >= dueObj.$lt)) return false;
      if (dueObj.$gte && (!(t.dueDate instanceof Date) || t.dueDate < dueObj.$gte)) return false;
    }
  }
  if (Array.isArray(filter.$and)) {
    for (const sub of filter.$and as Array<Record<string, unknown>>) {
      if (!matchesTaskFilter(t, sub)) return false;
    }
  }
  if (Array.isArray(filter.$or)) {
    const anyMatch = (filter.$or as Array<Record<string, unknown>>).some((sub) =>
      matchesTaskFilter(t, sub)
    );
    if (!anyMatch) return false;
  }
  return true;
}

const PRIORITY_RANK: Record<string, number> = {
  Critical: 4,
  High: 3,
  Medium: 2,
  Low: 1,
};

vi.mock('../src/models/Task.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/models/Task.js')>();
  const TaskModel = {
    find(filter: Record<string, unknown>) {
      return makeChain(() =>
        Array.from(stores.tasks.values())
          .filter((t) => matchesTaskFilter(t, filter))
          .map(hydrateTask)
      );
    },
    async countDocuments(filter: Record<string, unknown>) {
      return Array.from(stores.tasks.values()).filter((t) => matchesTaskFilter(t, filter)).length;
    },
    async populate(docs: Array<Record<string, unknown>>, specs: Array<{ path: string }>) {
      for (const d of docs) {
        for (const s of specs) {
          if (s.path === 'assigneeId' && d.assigneeId) {
            d.assigneeId = userPublic(d.assigneeId);
          } else if (s.path === 'createdBy' && d.createdBy) {
            d.createdBy = userPublic(d.createdBy);
          }
        }
      }
      return docs;
    },
    async aggregate(pipeline: Array<Record<string, unknown>>) {
      const matchStage = (pipeline[0]?.$match as Record<string, unknown> | undefined) ?? {};
      const sortStage = pipeline.find((s) => '$sort' in s)?.$sort as
        | { priorityRank?: 1 | -1; dueDateNullRank?: 1; dueDate?: 1 | -1 }
        | undefined;
      if (sortStage) {
        const skipVal = Number(pipeline.find((s) => '$skip' in s)?.$skip ?? 0);
        const limitVal = Number(pipeline.find((s) => '$limit' in s)?.$limit ?? 20);
        const matched = Array.from(stores.tasks.values())
          .filter((t) => matchesTaskFilter(t, matchStage))
          .sort((a, b) => {
            if (sortStage.priorityRank !== undefined) {
              const pDiff =
                ((PRIORITY_RANK[a.priority] ?? 0) - (PRIORITY_RANK[b.priority] ?? 0)) *
                sortStage.priorityRank;
              if (pDiff !== 0) return pDiff;
            }
            if (sortStage.dueDateNullRank !== undefined && sortStage.dueDate !== undefined) {
              const aNullRank = a.dueDate instanceof Date ? 0 : 1;
              const bNullRank = b.dueDate instanceof Date ? 0 : 1;
              if (aNullRank !== bNullRank) return aNullRank - bNullRank;
              if (a.dueDate instanceof Date && b.dueDate instanceof Date) {
                const dDiff = (a.dueDate.getTime() - b.dueDate.getTime()) * sortStage.dueDate;
                if (dDiff !== 0) return dDiff;
              }
            }
            return b.createdAt.getTime() - a.createdAt.getTime();
          })
          .slice(skipVal, skipVal + limitVal)
          .map(hydrateTask);
        return matched;
      }

      const facetStage = pipeline[1]?.$facet as {
        totals?: Array<{
          $group?: {
            assignedToMeCount?: { $sum?: { $cond?: [{ $eq?: [string, unknown] }, number, number] } };
          };
        }>;
      };
      const currentUserId =
        facetStage?.totals?.[0]?.$group?.assignedToMeCount?.$sum?.$cond?.[0]?.$eq?.[1];
      const now = new Date();
      const matching = Array.from(stores.tasks.values()).filter(
        (t) => !matchStage.projectId || idEq(t.projectId, matchStage.projectId)
      );

      if (matching.length === 0) {
        return [{ totals: [], byStatus: [], byPriority: [], byAssignee: [] }];
      }

      const isOverdue = (t: StoredTask) =>
        t.dueDate instanceof Date && t.dueDate < now && t.status !== 'Done';

      const statusCounts = new Map<string, number>();
      const priorityCounts = new Map<string, number>();
      const assigneeMap = new Map<
        string | null,
        { _id: mongoose.Types.ObjectId | null; total: number; completed: number; overdue: number }
      >();

      let completedTasks = 0;
      let overdueTasks = 0;
      let unassignedTasks = 0;
      let assignedToMeCount = 0;

      for (const t of matching) {
        if (t.status === 'Done') completedTasks += 1;
        if (isOverdue(t)) overdueTasks += 1;
        if (!t.assigneeId) unassignedTasks += 1;
        if (currentUserId && idEq(t.assigneeId, currentUserId)) assignedToMeCount += 1;

        statusCounts.set(t.status, (statusCounts.get(t.status) ?? 0) + 1);
        priorityCounts.set(t.priority, (priorityCounts.get(t.priority) ?? 0) + 1);

        const key = t.assigneeId ? t.assigneeId.toString() : null;
        const entry = assigneeMap.get(key) ?? {
          _id: t.assigneeId,
          total: 0,
          completed: 0,
          overdue: 0,
        };
        entry.total += 1;
        if (t.status === 'Done') entry.completed += 1;
        if (isOverdue(t)) entry.overdue += 1;
        assigneeMap.set(key, entry);
      }

      return [
        {
          totals: [
            {
              _id: null,
              totalTasks: matching.length,
              completedTasks,
              overdueTasks,
              unassignedTasks,
              assignedToMeCount,
            },
          ],
          byStatus: Array.from(statusCounts.entries()).map(([_id, count]) => ({ _id, count })),
          byPriority: Array.from(priorityCounts.entries()).map(([_id, count]) => ({ _id, count })),
          byAssignee: Array.from(assigneeMap.values()),
        },
      ];
    },
    findOne(filter: { _id?: string; projectId?: unknown }) {
      return makeChain(() => {
        const t = filter._id ? stores.tasks.get(String(filter._id)) : null;
        if (!t) return null;
        if (filter.projectId && !idEq(t.projectId, filter.projectId)) return null;
        return hydrateTask(t);
      });
    },
    findById(id: string) {
      return makeChain(() => {
        const t = stores.tasks.get(String(id));
        return t ? hydrateTask(t) : null;
      });
    },
    async create(docs: Array<Record<string, unknown>>) {
      const now = new Date();
      const created = docs.map((d) => {
        const record: StoredTask = {
          _id: new mongoose.Types.ObjectId(),
          projectId: new mongoose.Types.ObjectId(String(d.projectId)),
          title: String(d.title),
          description: String(d.description ?? ''),
          status: String(d.status ?? 'Backlog'),
          priority: String(d.priority ?? 'Medium'),
          assigneeId: d.assigneeId ? new mongoose.Types.ObjectId(String(d.assigneeId)) : null,
          dueDate: d.dueDate instanceof Date ? d.dueDate : null,
          createdBy: new mongoose.Types.ObjectId(String(d.createdBy)),
          version: 0,
          createdAt: now,
          updatedAt: now,
        };
        stores.tasks.set(record._id.toString(), record);
        return hydrateTask(record);
      });
      return created;
    },
    async findOneAndUpdate(
      filter: { _id: unknown; projectId: unknown; version: number },
      update: { $set?: Record<string, unknown>; $inc?: { version?: number } }
    ) {
      const t = stores.tasks.get(String(filter._id));
      if (!t || !idEq(t.projectId, filter.projectId) || t.version !== filter.version) {
        return null;
      }
      if (update.$set) {
        if (update.$set.title !== undefined) t.title = String(update.$set.title);
        if (update.$set.description !== undefined) t.description = String(update.$set.description);
        if (update.$set.status !== undefined) t.status = String(update.$set.status);
        if (update.$set.priority !== undefined) t.priority = String(update.$set.priority);
        if (update.$set.assigneeId !== undefined) {
          t.assigneeId = update.$set.assigneeId
            ? new mongoose.Types.ObjectId(String(update.$set.assigneeId))
            : null;
        }
        if (update.$set.dueDate !== undefined) {
          t.dueDate = update.$set.dueDate instanceof Date ? update.$set.dueDate : null;
        }
      }
      if (update.$inc?.version) {
        t.version += update.$inc.version;
      }
      t.updatedAt = new Date();
      return hydrateTask(t);
    },
    async updateMany(
      filter: { projectId: unknown; assigneeId?: unknown },
      update: { $set?: { assigneeId?: null }; $inc?: { version?: number } }
    ) {
      let modifiedCount = 0;
      for (const t of stores.tasks.values()) {
        if (idEq(t.projectId, filter.projectId) && idEq(t.assigneeId, filter.assigneeId)) {
          if (update.$set && 'assigneeId' in update.$set) {
            t.assigneeId = null;
          }
          if (update.$inc?.version) {
            t.version += update.$inc.version;
          }
          modifiedCount += 1;
        }
      }
      return { modifiedCount };
    },
    async deleteOne(filter: { _id: unknown }) {
      const existed = stores.tasks.delete(String(filter._id));
      return { deletedCount: existed ? 1 : 0 };
    },
    async deleteMany(filter: { projectId: unknown }) {
      for (const [key, t] of stores.tasks.entries()) {
        if (idEq(t.projectId, filter.projectId)) stores.tasks.delete(key);
      }
      return { deletedCount: 1 };
    },
  };
  return { ...actual, Task: TaskModel, default: TaskModel };
});

vi.mock('../src/models/Comment.js', () => {
  const CommentModel = {
    find(filter: { taskId?: unknown }) {
      return makeChain(() =>
        Array.from(stores.comments.values())
          .filter((c) => !filter.taskId || idEq(c.taskId, filter.taskId))
          .map(hydrateComment)
      );
    },
    async countDocuments(filter: { taskId?: unknown }) {
      return Array.from(stores.comments.values()).filter(
        (c) => !filter.taskId || idEq(c.taskId, filter.taskId)
      ).length;
    },
    async create(data: {
      taskId: unknown;
      projectId: unknown;
      authorId: unknown;
      body: string;
    }) {
      const now = new Date();
      const record: StoredComment = {
        _id: new mongoose.Types.ObjectId(),
        taskId: new mongoose.Types.ObjectId(String(data.taskId)),
        projectId: new mongoose.Types.ObjectId(String(data.projectId)),
        authorId: new mongoose.Types.ObjectId(String(data.authorId)),
        body: data.body,
        createdAt: now,
        updatedAt: now,
      };
      stores.comments.set(record._id.toString(), record);
      return hydrateComment(record);
    },
    findOne(filter: { _id: unknown; taskId: unknown }) {
      return makeChain(() => {
        const c = stores.comments.get(String(filter._id));
        if (!c || !idEq(c.taskId, filter.taskId)) return null;
        return hydrateComment(c);
      });
    },
    async deleteOne(filter: { _id: unknown }) {
      stores.comments.delete(String(filter._id));
      return { deletedCount: 1 };
    },
    async deleteMany(filter: { taskId?: unknown; projectId?: unknown }) {
      for (const [key, c] of stores.comments.entries()) {
        if (
          (filter.taskId && idEq(c.taskId, filter.taskId)) ||
          (filter.projectId && idEq(c.projectId, filter.projectId))
        ) {
          stores.comments.delete(key);
        }
      }
      return { deletedCount: 1 };
    },
  };
  return { Comment: CommentModel, default: CommentModel };
});

vi.mock('../src/models/ActivityLog.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/models/ActivityLog.js')>();
  const ActivityLogModel = {
    find(filter: { projectId?: unknown; action?: string; taskId?: unknown }) {
      return makeChain(() =>
        Array.from(stores.activities.values())
          .filter(
            (a) =>
              (!filter.projectId || idEq(a.projectId, filter.projectId)) &&
              (!filter.action || a.action === filter.action) &&
              (!filter.taskId || idEq(a.taskId, filter.taskId))
          )
          .reverse()
          .map(hydrateActivity)
      );
    },
    async countDocuments(filter: { projectId?: unknown; action?: string; taskId?: unknown }) {
      return Array.from(stores.activities.values()).filter(
        (a) =>
          (!filter.projectId || idEq(a.projectId, filter.projectId)) &&
          (!filter.action || a.action === filter.action) &&
          (!filter.taskId || idEq(a.taskId, filter.taskId))
      ).length;
    },
    async create(docs: Array<Record<string, unknown>>) {
      const now = new Date();
      return docs.map((d) => {
        const record: StoredActivity = {
          _id: new mongoose.Types.ObjectId(),
          projectId: new mongoose.Types.ObjectId(String(d.projectId)),
          actorId: new mongoose.Types.ObjectId(String(d.actorId)),
          action: String(d.action),
          taskId: d.taskId ? new mongoose.Types.ObjectId(String(d.taskId)) : null,
          taskTitleSnapshot: d.taskTitleSnapshot ? String(d.taskTitleSnapshot) : null,
          previousValue: d.previousValue ?? null,
          newValue: d.newValue ?? null,
          createdAt: now,
        };
        stores.activities.set(record._id.toString(), record);
        return record;
      });
    },
    async deleteMany(filter: { projectId: unknown }) {
      for (const [key, a] of stores.activities.entries()) {
        if (idEq(a.projectId, filter.projectId)) stores.activities.delete(key);
      }
      return { deletedCount: 1 };
    },
  };
  return { ...actual, ActivityLog: ActivityLogModel, default: ActivityLogModel };
});

import { app } from '../src/app.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { resetAuthRateLimiters } from '../src/routes/auth.routes.js';

function cloneMap<V extends Record<string, unknown>>(source: Map<string, V>): Map<string, V> {
  const copy = new Map<string, V>();
  for (const [k, v] of source.entries()) {
    const cloned = { ...v } as Record<string, unknown>;
    if (Array.isArray(cloned.members)) {
      cloned.members = (cloned.members as Array<Record<string, unknown>>).map((m) => ({ ...m }));
    }
    copy.set(k, cloned as V);
  }
  return copy;
}

async function registerAgent(name: string, email: string) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/register').send({
    name,
    email,
    password: 'Password123!',
  });
  expect(res.status).toBe(201);
  return { agent, user: res.body.user as { id: string; name: string; email: string } };
}

describe('Projects & Team Permissions RBAC Suite', () => {
  beforeAll(() => {
    process.env.JWT_SECRET = 'test-only-jwt-secret-at-least-32-characters-long';
    vi.spyOn(mongoose, 'startSession').mockImplementation(
      async () =>
        ({
          withTransaction: async (fn: () => Promise<void>) => {
            const snapProjects = cloneMap(stores.projects);
            const snapTasks = cloneMap(stores.tasks);
            const snapComments = cloneMap(stores.comments);
            const snapActivities = cloneMap(stores.activities);
            try {
              await fn();
            } catch (err) {
              stores.projects = snapProjects;
              stores.tasks = snapTasks;
              stores.comments = snapComments;
              stores.activities = snapActivities;
              throw err;
            }
          },
          endSession: async () => undefined,
        }) as unknown as Awaited<ReturnType<typeof mongoose.startSession>>
    );
  });

  beforeEach(async () => {
    stores.users.clear();
    stores.projects.clear();
    stores.tasks.clear();
    stores.comments.clear();
    stores.activities.clear();
    await resetAuthRateLimiters();
  });

  it('creates project with creator as owner, enforces non-member isolation, and owner-only settings', async () => {
    const owner = await registerAgent('Owner', 'owner@teamflow.dev');
    const member = await registerAgent('Member', 'member@teamflow.dev');
    const outsider = await registerAgent('Outsider', 'outsider@teamflow.dev');

    const createRes = await owner.agent.post('/api/projects').send({
      name: 'Platform Core',
      description: 'Core engineering workspace',
    });
    expect(createRes.status).toBe(201);
    const projectId = createRes.body.project._id as string;
    expect(String(createRes.body.project.ownerId)).toBe(owner.user.id);
    expect(createRes.body.project.members).toHaveLength(1);
    expect(createRes.body.project.members[0].role).toBe('owner');

    // Add member
    const addRes = await owner.agent
      .post(`/api/projects/${projectId}/members`)
      .send({ email: 'MEMBER@teamflow.dev' });
    expect(addRes.status).toBe(200);
    expect(addRes.body.members).toHaveLength(2);

    // Non-member cannot access project, members, tasks, or activity
    expect((await outsider.agent.get(`/api/projects/${projectId}`)).status).toBe(403);
    expect((await outsider.agent.get(`/api/projects/${projectId}/members`)).status).toBe(403);
    expect((await outsider.agent.get(`/api/projects/${projectId}/tasks`)).status).toBe(403);
    expect((await outsider.agent.get(`/api/projects/${projectId}/activity`)).status).toBe(403);

    // Member CAN view project, members, tasks, and activity
    expect((await member.agent.get(`/api/projects/${projectId}`)).status).toBe(200);
    const membersRes = await member.agent.get(`/api/projects/${projectId}/members`);
    expect(membersRes.status).toBe(200);
    expect(membersRes.body.members).toHaveLength(2);

    // Member CANNOT manage members or project settings
    expect(
      (
        await member.agent
          .post(`/api/projects/${projectId}/members`)
          .send({ email: 'outsider@teamflow.dev' })
      ).status
    ).toBe(403);
    expect(
      (
        await member.agent
          .patch(`/api/projects/${projectId}`)
          .send({ name: 'Hacked Project' })
      ).status
    ).toBe(403);
    expect((await member.agent.delete(`/api/projects/${projectId}`)).status).toBe(403);

    // Owner CAN update project settings
    const patchRes = await owner.agent
      .patch(`/api/projects/${projectId}`)
      .send({ name: 'Platform Core v2', description: 'Updated scope' });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.project.name).toBe('Platform Core v2');
  });

  it('enforces full Owner vs Member task & comment RBAC rules', async () => {
    const owner = await registerAgent('Owner', 'owner@teamflow.dev');
    const member = await registerAgent('Member', 'member@teamflow.dev');
    const outsider = await registerAgent('Outsider', 'outsider@teamflow.dev');

    const projRes = await owner.agent.post('/api/projects').send({ name: 'RBAC Board' });
    const projectId = projRes.body.project._id as string;

    await owner.agent
      .post(`/api/projects/${projectId}/members`)
      .send({ email: 'member@teamflow.dev' });

    // Owner creates task
    const ownerTaskRes = await owner.agent
      .post(`/api/projects/${projectId}/tasks`)
      .send({ title: 'Owner Task', status: 'Backlog', priority: 'High' });
    expect(ownerTaskRes.status).toBe(201);
    const ownerTask = ownerTaskRes.body.task;

    // Member creates own task (without assignee)
    const memberTaskRes = await member.agent
      .post(`/api/projects/${projectId}/tasks`)
      .send({ title: 'Member Task', status: 'To Do', priority: 'Medium' });
    expect(memberTaskRes.status).toBe(201);
    const memberTask = memberTaskRes.body.task;

    // Member CANNOT create task with an assignee
    const memberAssignCreate = await member.agent
      .post(`/api/projects/${projectId}/tasks`)
      .send({ title: 'Assigned by Member', assigneeId: member.user.id });
    expect(memberAssignCreate.status).toBe(403);

    // Owner CANNOT assign task to a non-member
    const assignNonMember = await owner.agent
      .post(`/api/projects/${projectId}/tasks`)
      .send({ title: 'Bad Assignee', assigneeId: outsider.user.id });
    expect(assignNonMember.status).toBe(400);

    // Member CANNOT edit or delete owner's task
    expect(
      (
        await member.agent
          .patch(`/api/projects/${projectId}/tasks/${ownerTask._id}`)
          .send({ version: 0, title: 'Cannot Edit' })
      ).status
    ).toBe(403);
    expect(
      (await member.agent.delete(`/api/projects/${projectId}/tasks/${ownerTask._id}`)).status
    ).toBe(403);

    // Member CANNOT assign/reassign tasks
    expect(
      (
        await member.agent
          .patch(`/api/projects/${projectId}/tasks/${memberTask._id}`)
          .send({ version: 0, assigneeId: member.user.id })
      ).status
    ).toBe(403);

    // Member CAN change ANY task's status (even owner's task)
    const statusUpdate = await member.agent
      .patch(`/api/projects/${projectId}/tasks/${ownerTask._id}`)
      .send({ version: 0, status: 'In Progress' });
    expect(statusUpdate.status).toBe(200);
    expect(statusUpdate.body.task.status).toBe('In Progress');

    // Member CAN edit and delete tasks they created
    const editOwn = await member.agent
      .patch(`/api/projects/${projectId}/tasks/${memberTask._id}`)
      .send({ version: 0, title: 'Member Task Updated' });
    expect(editOwn.status).toBe(200);
    expect(editOwn.body.task.title).toBe('Member Task Updated');

    const deleteOwn = await member.agent.delete(
      `/api/projects/${projectId}/tasks/${memberTask._id}`
    );
    expect(deleteOwn.status).toBe(200);

    // Member CAN comment on tasks; outsider CANNOT
    expect(
      (
        await member.agent
          .post(`/api/tasks/${ownerTask._id}/comments`)
          .send({ body: 'Member comment' })
      ).status
    ).toBe(201);
    expect(
      (
        await outsider.agent
          .post(`/api/tasks/${ownerTask._id}/comments`)
          .send({ body: 'Outsider comment' })
      ).status
    ).toBe(403);
  });

  it('prevents removing owner and revokes access + clears assignments + preserves history when member is removed', async () => {
    const owner = await registerAgent('Owner', 'owner@teamflow.dev');
    const member = await registerAgent('Member', 'member@teamflow.dev');

    const projRes = await owner.agent.post('/api/projects').send({ name: 'Lifecycle Project' });
    const projectId = projRes.body.project._id as string;

    await owner.agent
      .post(`/api/projects/${projectId}/members`)
      .send({ email: 'member@teamflow.dev' });

    // Owner cannot be removed
    const removeOwner = await owner.agent.delete(
      `/api/projects/${projectId}/members/${owner.user.id}`
    );
    expect(removeOwner.status).toBe(400);
    expect(removeOwner.body.error.code).toBe('CANNOT_REMOVE_OWNER');

    // Owner assigns task to member; member updates status & adds comment
    const taskRes = await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Assigned Work',
      assigneeId: member.user.id,
    });
    const taskId = taskRes.body.task._id as string;

    await member.agent
      .patch(`/api/projects/${projectId}/tasks/${taskId}`)
      .send({ version: 0, status: 'In Progress' });
    await member.agent.post(`/api/tasks/${taskId}/comments`).send({ body: 'Progress notes' });

    // Owner removes member
    const removeMember = await owner.agent.delete(
      `/api/projects/${projectId}/members/${member.user.id}`
    );
    expect(removeMember.status).toBe(200);

    // Access immediately revoked for removed member
    expect((await member.agent.get(`/api/projects/${projectId}`)).status).toBe(403);
    expect((await member.agent.get(`/api/projects/${projectId}/tasks`)).status).toBe(403);
    expect((await member.agent.get(`/api/tasks/${taskId}/comments`)).status).toBe(403);

    // Task assignment cleared
    const taskAfter = await owner.agent.get(`/api/projects/${projectId}/tasks/${taskId}`);
    expect(taskAfter.status).toBe(200);
    expect(taskAfter.body.task.assigneeId).toBeNull();

    // Comments and activity history preserved
    const commentsAfter = await owner.agent.get(`/api/tasks/${taskId}/comments`);
    expect(commentsAfter.status).toBe(200);
    expect(commentsAfter.body.comments).toHaveLength(1);
    expect(commentsAfter.body.comments[0].body).toBe('Progress notes');
    expect(commentsAfter.body.comments[0].authorId.name).toBe('Member');

    const activityAfter = await owner.agent.get(`/api/projects/${projectId}/activity`);
    expect(activityAfter.status).toBe(200);
    const actions = activityAfter.body.activities.map((a: { action: string }) => a.action);
    expect(actions).toContain('TASK_CREATED');
    expect(actions).toContain('STATUS_CHANGED');
    expect(actions).toContain('MEMBER_REMOVED');
  });

  it('computes whole-project dashboard metrics independent of pagination and returns at most 10 recent activities', async () => {
    const owner = await registerAgent('Owner', 'owner@teamflow.dev');
    const member = await registerAgent('Member', 'member@teamflow.dev');
    const outsider = await registerAgent('Outsider', 'outsider@teamflow.dev');

    const projRes = await owner.agent.post('/api/projects').send({ name: 'Dashboard Project' });
    const projectId = projRes.body.project._id as string;

    await owner.agent
      .post(`/api/projects/${projectId}/members`)
      .send({ email: 'member@teamflow.dev' });

    const pastDue = new Date(Date.now() - 86_400_000).toISOString();
    const futureDue = new Date(Date.now() + 86_400_000).toISOString();

    // Create 12 tasks across statuses, assignees, and due dates (produces > 10 activity logs)
    const specs = [
      { title: 'T1', status: 'Backlog', assigneeId: member.user.id, dueDate: pastDue },
      { title: 'T2', status: 'To Do', assigneeId: member.user.id, dueDate: pastDue },
      { title: 'T3', status: 'In Progress', assigneeId: owner.user.id, dueDate: pastDue },
      { title: 'T4', status: 'Done', assigneeId: member.user.id, dueDate: pastDue }, // Done is NOT overdue
      { title: 'T5', status: 'To Do', assigneeId: member.user.id, dueDate: futureDue },
      { title: 'T6', status: 'Backlog', assigneeId: null, dueDate: null },
      { title: 'T7', status: 'To Do', assigneeId: owner.user.id, dueDate: null },
      { title: 'T8', status: 'In Progress', assigneeId: null, dueDate: null },
      { title: 'T9', status: 'Done', assigneeId: owner.user.id, dueDate: null },
      { title: 'T10', status: 'Backlog', assigneeId: null, dueDate: null },
      { title: 'T11', status: 'To Do', assigneeId: null, dueDate: null },
      { title: 'T12', status: 'Done', assigneeId: null, dueDate: null },
    ];

    for (const spec of specs) {
      const res = await owner.agent.post(`/api/projects/${projectId}/tasks`).send(spec);
      expect(res.status).toBe(201);
    }

    // Outsider cannot view dashboard
    expect((await outsider.agent.get(`/api/projects/${projectId}/dashboard`)).status).toBe(403);

    // Fetch paginated/filtered slice of tasks (page 2, limit 2, status='To Do') -> only 2 items
    const pagedTasks = await member.agent.get(
      `/api/projects/${projectId}/tasks?status=To%20Do&page=2&limit=2`
    );
    expect(pagedTasks.status).toBe(200);
    expect(pagedTasks.body.tasks).toHaveLength(2);
    expect(pagedTasks.body.pagination.total).toBe(4);

    // Dashboard still reports whole-project counts for member
    const dashRes = await member.agent.get(`/api/projects/${projectId}/dashboard`);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.stats.totalTasks).toBe(12);
    expect(dashRes.body.stats.byStatus).toEqual({
      Backlog: 3,
      'To Do': 4,
      'In Progress': 2,
      Done: 3,
    });
    expect(dashRes.body.stats.overdueTasks).toBe(3); // T1, T2, T3 (T4 is Done)
    expect(dashRes.body.stats.assignedToMeCount).toBe(4); // T1, T2, T4, T5
    expect(dashRes.body.assignedToMeTasks).toHaveLength(4);
    expect(dashRes.body.recentActivity).toHaveLength(10); // Capped at 10 despite 13 activity logs
  });

  it('handles invalid IDs, missing records, duplicate membership, invalid task enums, and concurrent 409 edit conflicts cleanly', async () => {
    const owner = await registerAgent('Owner', 'owner@teamflow.dev');
    const member = await registerAgent('Member', 'member@teamflow.dev');
    const missingId = new mongoose.Types.ObjectId().toString();

    const projRes = await owner.agent.post('/api/projects').send({ name: 'Integrity Project' });
    const projectId = projRes.body.project._id as string;

    // Invalid IDs -> 400; missing ObjectId -> 404
    expect((await owner.agent.get('/api/projects/not-an-id')).status).toBe(400);
    expect((await owner.agent.get(`/api/projects/${missingId}`)).status).toBe(404);
    expect((await owner.agent.get(`/api/projects/${projectId}/tasks/bad-task-id`)).status).toBe(400);
    expect((await owner.agent.get(`/api/projects/${projectId}/tasks/${missingId}`)).status).toBe(404);
    expect((await owner.agent.get('/api/tasks/bad-task-id/comments')).status).toBe(400);
    expect((await owner.agent.get(`/api/tasks/${missingId}/comments`)).status).toBe(404);
    expect(
      (await owner.agent.delete(`/api/projects/${projectId}/members/bad-member-id`)).status
    ).toBe(400);
    expect(
      (await owner.agent.delete(`/api/projects/${projectId}/members/${missingId}`)).status
    ).toBe(404);

    // Malformed JSON -> 400 INVALID_JSON
    const badJson = await owner.agent
      .post('/api/projects')
      .set('Content-Type', 'application/json')
      .send('{"name": ');
    expect(badJson.status).toBe(400);
    expect(badJson.body.error.code).toBe('INVALID_JSON');

    // Duplicate project membership rejected with 409 without duplicating ActivityLog
    expect(
      (
        await owner.agent
          .post(`/api/projects/${projectId}/members`)
          .send({ email: 'member@teamflow.dev' })
      ).status
    ).toBe(200);
    const dupMember = await owner.agent
      .post(`/api/projects/${projectId}/members`)
      .send({ email: 'member@teamflow.dev' });
    expect(dupMember.status).toBe(409);
    expect(dupMember.body.error.code).toBe('DUPLICATE_MEMBER');

    // Invalid status and priority values rejected cleanly
    expect(
      (
        await owner.agent
          .post(`/api/projects/${projectId}/tasks`)
          .send({ title: 'Bad Status', status: 'In Review' })
      ).status
    ).toBe(400);
    expect(
      (
        await owner.agent
          .post(`/api/projects/${projectId}/tasks`)
          .send({ title: 'Bad Priority', priority: 'Urgent' })
      ).status
    ).toBe(400);

    // Create task and simulate two users editing concurrently
    const taskRes = await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Shared Spec',
      status: 'Backlog',
      priority: 'Medium',
    });
    const taskId = taskRes.body.task._id as string;

    // Invalid status PATCH must fail AND NOT create a STATUS_CHANGED activity entry
    const badPatch = await member.agent
      .patch(`/api/projects/${projectId}/tasks/${taskId}`)
      .send({ version: 0, status: 'BogusStatus' });
    expect(badPatch.status).toBe(400);

    // Owner updates task first (version 0 -> 1)
    const ownerUpdate = await owner.agent
      .patch(`/api/projects/${projectId}/tasks/${taskId}`)
      .send({ version: 0, title: 'Owner Updated Title', status: 'In Progress' });
    expect(ownerUpdate.status).toBe(200);
    expect(ownerUpdate.body.task.version).toBe(1);

    // Member submits stale edit with version 0 -> rejected with 409 CONFLICT
    const staleUpdate = await member.agent
      .patch(`/api/projects/${projectId}/tasks/${taskId}`)
      .send({ version: 0, status: 'Done' });
    expect(staleUpdate.status).toBe(409);
    expect(staleUpdate.body.error.code).toBe('CONFLICT');

    // Verify Owner's update was NOT overwritten and activity log has only TASK_CREATED, MEMBER_ADDED, STATUS_CHANGED
    const latestTask = await owner.agent.get(`/api/projects/${projectId}/tasks/${taskId}`);
    expect(latestTask.body.task.title).toBe('Owner Updated Title');
    expect(latestTask.body.task.status).toBe('In Progress');
    expect(latestTask.body.task.version).toBe(1);

    const activityRes = await owner.agent.get(`/api/projects/${projectId}/activity`);
    expect(activityRes.body.activities).toHaveLength(3);
  });

  it('supports combined search, filters, sorting, and pagination, and rolls back task mutations when activity logging fails', async () => {
    const owner = await registerAgent('Owner', 'owner@teamflow.dev');
    const projRes = await owner.agent.post('/api/projects').send({ name: 'Query & Tx Project' });
    const projectId = projRes.body.project._id as string;

    const pastDue = new Date(Date.now() - 86_400_000).toISOString();
    const t1 = await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Fix Auth Timeout',
      status: 'To Do',
      priority: 'High',
      dueDate: pastDue,
      assigneeId: owner.user.id,
    });
    await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Fix Auth Crash',
      status: 'To Do',
      priority: 'Critical',
      dueDate: pastDue,
      assigneeId: owner.user.id,
    });
    await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Fix Auth Done',
      status: 'Done',
      priority: 'Critical',
      dueDate: pastDue,
    });
    await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Refactor UI',
      status: 'To Do',
      priority: 'Low',
      dueDate: pastDue,
    });

    // Combined search + status + overdue + priority sort + pagination
    const page1 = await owner.agent.get(
      `/api/projects/${projectId}/tasks?search=Fix%20Auth&status=To%20Do&overdue=true&sortBy=priority&sortOrder=desc&page=1&limit=1`
    );
    expect(page1.status).toBe(200);
    expect(page1.body.tasks).toHaveLength(1);
    expect(page1.body.tasks[0].title).toBe('Fix Auth Crash');
    expect(page1.body.pagination).toEqual({
      total: 2,
      page: 1,
      limit: 1,
      totalPages: 2,
    });

    const page2 = await owner.agent.get(
      `/api/projects/${projectId}/tasks?search=Fix%20Auth&status=To%20Do&overdue=true&sortBy=priority&sortOrder=desc&page=2&limit=1`
    );
    expect(page2.status).toBe(200);
    expect(page2.body.tasks).toHaveLength(1);
    expect(page2.body.tasks[0].title).toBe('Fix Auth Timeout');

    // Simulate transactional DB failure while logging STATUS_CHANGED -> Task mutation must roll back
    const taskId = t1.body.task._id as string;
    vi.spyOn(ActivityLog, 'create').mockRejectedValueOnce(new Error('Simulated DB failure'));
    const failedUpdate = await owner.agent
      .patch(`/api/projects/${projectId}/tasks/${taskId}`)
      .send({ version: 0, status: 'Done' });
    expect(failedUpdate.status).toBe(500);

    const taskAfterRollback = await owner.agent.get(`/api/projects/${projectId}/tasks/${taskId}`);
    expect(taskAfterRollback.status).toBe(200);
    expect(taskAfterRollback.body.task.status).toBe('To Do');
    expect(taskAfterRollback.body.task.version).toBe(0);

    const activityAfterRollback = await owner.agent.get(`/api/projects/${projectId}/activity`);
    expect(activityAfterRollback.body.activities).toHaveLength(4);
  });

  it('enforces comment delete RBAC, task delete cascade, member removal version bumps, overdue=false, null dueDate sort, and project delete cascade', async () => {
    const owner = await registerAgent('Owner', 'owner2@teamflow.dev');
    const member = await registerAgent('Member', 'member2@teamflow.dev');
    const teammate = await registerAgent('Teammate', 'teammate2@teamflow.dev');

    const projRes = await owner.agent.post('/api/projects').send({ name: 'Extended Edge Project' });
    const projectId = projRes.body.project._id as string;

    await owner.agent.post(`/api/projects/${projectId}/members`).send({ email: 'member2@teamflow.dev' });
    await owner.agent.post(`/api/projects/${projectId}/members`).send({ email: 'teammate2@teamflow.dev' });

    // Dashboard includes zero-task members cleanly
    const initialDash = await owner.agent.get(`/api/projects/${projectId}/dashboard`);
    expect(initialDash.status).toBe(200);
    expect(initialDash.body.stats.byAssignee).toHaveLength(3);
    expect(initialDash.body.stats.byAssignee.every((a: { total: number }) => a.total === 0)).toBe(true);

    const pastDue = new Date(Date.now() - 86_400_000).toISOString();
    const futureDue = new Date(Date.now() + 86_400_000).toISOString();

    const unassignedTask = await member.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Member Unassigned Task',
      status: 'Backlog',
      dueDate: null,
    });
    expect(unassignedTask.status).toBe(201);

    // Member updating their already-unassigned task with assigneeId: null succeeds
    const memberSelfPatch = await member.agent
      .patch(`/api/projects/${projectId}/tasks/${unassignedTask.body.task._id}`)
      .send({ version: 0, title: 'Updated Unassigned Title', assigneeId: null });
    expect(memberSelfPatch.status).toBe(200);
    expect(memberSelfPatch.body.task.version).toBe(1);

    // Reject impossible calendar date & negative version & empty update
    expect(
      (
        await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
          title: 'Invalid Date',
          dueDate: '2026-02-31',
        })
      ).status
    ).toBe(400);
    expect(
      (
        await owner.agent
          .patch(`/api/projects/${projectId}/tasks/${unassignedTask.body.task._id}`)
          .send({ version: -1, status: 'To Do' })
      ).status
    ).toBe(400);
    expect(
      (
        await owner.agent
          .patch(`/api/projects/${projectId}/tasks/${unassignedTask.body.task._id}`)
          .send({ version: 1 })
      ).status
    ).toBe(400);

    // Create overdue and non-overdue dated tasks
    await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Overdue Task',
      status: 'To Do',
      dueDate: pastDue,
    });
    const assignedTask = await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Future Assigned Task',
      status: 'To Do',
      dueDate: futureDue,
      assigneeId: member.user.id,
    });
    const assignedTaskId = assignedTask.body.task._id as string;

    // Sort dueDate asc puts dated tasks before undated (null) tasks
    const dueAsc = await owner.agent.get(`/api/projects/${projectId}/tasks?sortBy=dueDate&sortOrder=asc`);
    expect(dueAsc.status).toBe(200);
    expect(dueAsc.body.tasks.map((t: { title: string }) => t.title)).toEqual([
      'Overdue Task',
      'Future Assigned Task',
      'Updated Unassigned Title',
    ]);

    // overdue=false excludes past-due active tasks
    const nonOverdue = await owner.agent.get(`/api/projects/${projectId}/tasks?overdue=false`);
    expect(nonOverdue.status).toBe(200);
    expect(nonOverdue.body.tasks.map((t: { title: string }) => t.title)).not.toContain('Overdue Task');

    // Invalid query params return 400
    expect((await owner.agent.get(`/api/projects/${projectId}/tasks?sortBy=bogus`)).status).toBe(400);
    expect((await owner.agent.get(`/api/projects/${projectId}/tasks?overdue=maybe`)).status).toBe(400);
    expect((await owner.agent.get(`/api/projects/${projectId}/tasks?limit=0`)).status).toBe(400);

    // Member cannot unassign an already-assigned task
    const memberUnassign = await member.agent
      .patch(`/api/projects/${projectId}/tasks/${assignedTaskId}`)
      .send({ version: 0, assigneeId: null });
    expect(memberUnassign.status).toBe(403);

    // Removing assigned member increments version + logs ASSIGNEE_CHANGED, and double-remove returns 404
    const removeMemberRes = await owner.agent.delete(
      `/api/projects/${projectId}/members/${member.user.id}`
    );
    expect(removeMemberRes.status).toBe(200);
    const secondRemove = await owner.agent.delete(
      `/api/projects/${projectId}/members/${member.user.id}`
    );
    expect(secondRemove.status).toBe(404);

    // Stale version 0 on unassigned task now conflicts (version incremented to 1)
    const staleAfterRemoval = await owner.agent
      .patch(`/api/projects/${projectId}/tasks/${assignedTaskId}`)
      .send({ version: 0, status: 'Done' });
    expect(staleAfterRemoval.status).toBe(409);

    // Comment delete RBAC: teammate creates comment; non-author/non-owner blocked; author deletes own
    const commentRes = await teammate.agent
      .post(`/api/tasks/${assignedTaskId}/comments`)
      .send({ body: 'Teammate note' });
    expect(commentRes.status).toBe(201);
    const commentId = commentRes.body.comment._id as string;

    const anotherMember = await registerAgent('Other', 'other2@teamflow.dev');
    await owner.agent.post(`/api/projects/${projectId}/members`).send({ email: 'other2@teamflow.dev' });
    expect(
      (await anotherMember.agent.delete(`/api/tasks/${assignedTaskId}/comments/${commentId}`)).status
    ).toBe(403);
    expect(
      (await teammate.agent.delete(`/api/tasks/${assignedTaskId}/comments/${commentId}`)).status
    ).toBe(200);

    // Task deletion cascades comments, nulls taskId in ActivityLog populate, and double-delete returns 404
    await owner.agent.post(`/api/tasks/${assignedTaskId}/comments`).send({ body: 'Cascade me' });
    expect((await owner.agent.delete(`/api/projects/${projectId}/tasks/${assignedTaskId}`)).status).toBe(200);
    expect((await owner.agent.delete(`/api/projects/${projectId}/tasks/${assignedTaskId}`)).status).toBe(404);

    const deletedTaskLogs = await owner.agent.get(
      `/api/projects/${projectId}/activity?action=TASK_DELETED`
    );
    expect(deletedTaskLogs.body.activities).toHaveLength(1);
    expect(deletedTaskLogs.body.activities[0].taskId).toBeNull();
    expect(deletedTaskLogs.body.activities[0].taskTitleSnapshot).toBe('Future Assigned Task');

    // Non-owner cannot delete project; owner delete succeeds and cascades
    expect((await teammate.agent.delete(`/api/projects/${projectId}`)).status).toBe(403);
    expect((await owner.agent.delete(`/api/projects/${projectId}`)).status).toBe(200);
    expect((await owner.agent.get(`/api/projects/${projectId}`)).status).toBe(404);
  });
});
