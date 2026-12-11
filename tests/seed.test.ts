import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ActivityLog from '../src/models/ActivityLog.js';
import Comment from '../src/models/Comment.js';
import Project from '../src/models/Project.js';
import Task, { TASK_STATUSES } from '../src/models/Task.js';
import User from '../src/models/User.js';
import {
  DEMO_ACCOUNTS,
  DEMO_PASSWORD,
  PROJECT_1_TASKS,
  PROJECT_2_TASKS,
  formatDemoCredentialsReport,
  seedDatabase,
} from '../src/scripts/seed.js';

describe('Seed Script & Demo Credentials', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('seeds at least 4 users, 2 projects with distinct memberships, 30 tasks across all statuses, comments, and chronological activity logs', async () => {
    const deleteCalls: string[] = [];
    let insertedUsers: Array<Record<string, unknown>> = [];
    let insertedProjects: Array<Record<string, unknown>> = [];
    const insertedTasks: Array<Record<string, unknown>> = [];
    let insertedComments: Array<Record<string, unknown>> = [];
    let insertedActivities: Array<Record<string, unknown>> = [];

    const emptyDelete = (label: string) =>
      vi.fn().mockImplementation(() => {
        deleteCalls.push(label);
        return Promise.resolve({ deletedCount: 0 });
      });

    vi.spyOn(Comment, 'deleteMany').mockImplementation(emptyDelete('Comment') as never);
    vi.spyOn(ActivityLog, 'deleteMany').mockImplementation(emptyDelete('ActivityLog') as never);
    vi.spyOn(Task, 'deleteMany').mockImplementation(emptyDelete('Task') as never);
    vi.spyOn(Project, 'deleteMany').mockImplementation(emptyDelete('Project') as never);
    vi.spyOn(User, 'deleteMany').mockImplementation(emptyDelete('User') as never);

    vi.spyOn(User, 'insertMany').mockImplementation(((docs: Array<Record<string, unknown>>) => {
      insertedUsers = docs.map((doc) => ({
        _id: new mongoose.Types.ObjectId(),
        ...doc,
      }));
      return Promise.resolve(insertedUsers);
    }) as never);

    vi.spyOn(Project, 'insertMany').mockImplementation(((docs: Array<Record<string, unknown>>) => {
      insertedProjects = docs.map((doc) => ({
        _id: new mongoose.Types.ObjectId(),
        ...doc,
      }));
      return Promise.resolve(insertedProjects);
    }) as never);

    vi.spyOn(Task, 'insertMany').mockImplementation(((docs: Array<Record<string, unknown>>) => {
      const created = docs.map((doc) => ({
        _id: new mongoose.Types.ObjectId(),
        ...doc,
      }));
      insertedTasks.push(...created);
      return Promise.resolve(created);
    }) as never);

    vi.spyOn(Comment, 'insertMany').mockImplementation(((docs: Array<Record<string, unknown>>) => {
      insertedComments = docs.map((doc) => ({
        _id: new mongoose.Types.ObjectId(),
        ...doc,
      }));
      return Promise.resolve(insertedComments);
    }) as never);

    vi.spyOn(ActivityLog, 'insertMany').mockImplementation(((docs: Array<Record<string, unknown>>) => {
      insertedActivities = docs.map((doc) => ({
        _id: new mongoose.Types.ObjectId(),
        ...doc,
      }));
      return Promise.resolve(insertedActivities);
    }) as never);

    const fixedNow = new Date('2026-12-01T12:00:00.000Z');
    const summary = await seedDatabase(fixedNow);

    // 1. Cleared existing collections for idempotency
    expect(deleteCalls.sort()).toEqual(['ActivityLog', 'Comment', 'Project', 'Task', 'User']);

    // 2. At least 4 users seeded with valid bcrypt hashes matching DEMO_PASSWORD
    expect(insertedUsers.length).toBeGreaterThanOrEqual(4);
    expect(summary.users).toBe(DEMO_ACCOUNTS.length);
    const firstHash = String(insertedUsers[0].passwordHash);
    expect(await bcrypt.compare(DEMO_PASSWORD, firstHash)).toBe(true);

    // 3. Two projects with different memberships (David in P1 only, Eva in P2 only)
    expect(insertedProjects).toHaveLength(2);
    expect(summary.projects).toBe(2);

    const [alice, bob, , david, eva] = insertedUsers;
    const [p1, p2] = insertedProjects;
    const p1MemberIds = new Set(
      (p1.members as Array<{ userId: mongoose.Types.ObjectId; role: string }>).map((m) =>
        m.userId.toString()
      )
    );
    const p2MemberIds = new Set(
      (p2.members as Array<{ userId: mongoose.Types.ObjectId; role: string }>).map((m) =>
        m.userId.toString()
      )
    );

    expect(String(p1.ownerId)).toBe(String(alice._id));
    expect(String(p2.ownerId)).toBe(String(bob._id));
    expect(p1MemberIds.has(String(david._id))).toBe(true);
    expect(p1MemberIds.has(String(eva._id))).toBe(false);
    expect(p2MemberIds.has(String(eva._id))).toBe(true);
    expect(p2MemberIds.has(String(david._id))).toBe(false);

    // 4. 30 tasks across all 4 TASK_STATUSES, valid project memberships for all assignees
    expect(PROJECT_1_TASKS.length + PROJECT_2_TASKS.length).toBe(30);
    expect(insertedTasks).toHaveLength(30);
    expect(summary.tasks).toBe(30);

    const statusCounts = new Map<string, number>();
    let overdueCount = 0;
    let unassignedCount = 0;
    for (const task of insertedTasks) {
      const status = String(task.status);
      statusCounts.set(status, (statusCounts.get(status) ?? 0) + 1);
      if (task.dueDate instanceof Date && task.dueDate < fixedNow && status !== 'Done') {
        overdueCount += 1;
      }
      if (task.assigneeId === null) {
        unassignedCount += 1;
      } else {
        const projectMembers =
          String(task.projectId) === String(p1._id) ? p1MemberIds : p2MemberIds;
        expect(projectMembers.has(String(task.assigneeId))).toBe(true);
      }
    }

    for (const status of TASK_STATUSES) {
      expect(statusCounts.get(status) ?? 0).toBeGreaterThanOrEqual(4);
    }
    expect(overdueCount).toBeGreaterThan(0);
    expect(unassignedCount).toBeGreaterThan(0);

    // 5. Comments and strictly chronological activity logs
    expect(insertedComments.length).toBeGreaterThanOrEqual(4);
    const memberAddedCount = insertedActivities.filter((a) => a.action === 'MEMBER_ADDED').length;
    const taskCreatedCount = insertedActivities.filter((a) => a.action === 'TASK_CREATED').length;
    const statusChangedCount = insertedActivities.filter((a) => a.action === 'STATUS_CHANGED').length;
    const assigneeChangedCount = insertedActivities.filter((a) => a.action === 'ASSIGNEE_CHANGED').length;

    expect(memberAddedCount).toBe(6);
    expect(taskCreatedCount).toBe(30);
    expect(statusChangedCount).toBe(
      insertedTasks.filter((t) => String(t.status) !== 'Backlog').length
    );
    expect(assigneeChangedCount).toBe(2);

    for (let i = 1; i < insertedActivities.length; i++) {
      const prevTime = (insertedActivities[i - 1].createdAt as Date).getTime();
      const currTime = (insertedActivities[i].createdAt as Date).getTime();
      expect(currTime).toBeGreaterThan(prevTime);
    }

    // 6. Demo credentials report lists all 5 users and password cleanly
    const report = formatDemoCredentialsReport(summary);
    for (const account of DEMO_ACCOUNTS) {
      expect(report).toContain(account.email);
      expect(report).toContain(account.password);
    }
  });
});
