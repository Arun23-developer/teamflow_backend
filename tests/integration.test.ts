import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../src/app';
import { resetAuthRateLimiters } from '../src/routes/auth.routes';
import { User } from '../src/models/User';
import { Project } from '../src/models/Project';
import { Task } from '../src/models/Task';
import { Comment } from '../src/models/Comment';
import { ActivityLog } from '../src/models/ActivityLog';

function resolveDbIdentity(uri: string): { host: string; dbName: string } {
  if (/^mongodb(\+srv)?:\/\//i.test(uri)) {
    const withoutScheme = uri.replace(/^mongodb(\+srv)?:\/\//i, '');
    const afterAt = withoutScheme.includes('@')
      ? withoutScheme.split('@').slice(1).join('@')
      : withoutScheme;
    const [authority, rest = ''] = afterAt.split('/');
    const dbPart = rest.split('?')[0].trim();
    return { host: authority.toLowerCase(), dbName: dbPart || 'test' };
  }
  const parsed = new URL(uri);
  const cleanPath = parsed.pathname.replace(/^\/+/, '');
  return { host: parsed.host.toLowerCase(), dbName: cleanPath || 'test' };
}

beforeAll(async () => {
  const testUri = process.env.MONGO_URI_TEST;
  if (!testUri) throw new Error('MONGO_URI_TEST must be set for isolated integration tests');
  if (process.env.MONGO_URI) {
    if (testUri === process.env.MONGO_URI) {
      throw new Error('MONGO_URI_TEST must not equal MONGO_URI');
    }
    try {
      const mainId = resolveDbIdentity(process.env.MONGO_URI);
      const testId = resolveDbIdentity(testUri);
      if (mainId.host === testId.host && mainId.dbName === testId.dbName) {
        throw new Error(
          `MONGO_URI_TEST (${testId.dbName}) must point to an isolated database separate from MONGO_URI`
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('MONGO_URI_TEST')) {
        throw err;
      }
    }
  }
  await mongoose.connect(testUri);
});

beforeEach(async () => {
  await resetAuthRateLimiters();
  await Promise.all([
    User.deleteMany({}),
    Project.deleteMany({}),
    Task.deleteMany({}),
    Comment.deleteMany({}),
    ActivityLog.deleteMany({}),
  ]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await mongoose.disconnect();
});

async function registerUser(name: string, email: string) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/register').send({
    name,
    email,
    password: 'Password123!',
  });
  expect(res.status).toBe(201);
  return { agent, user: res.body.user };
}

describe('TeamFlow Integration Tests', () => {
  it('1. Authenticates user and rejects requests after logout', async () => {
    const { agent } = await registerUser('Alice', 'alice@test.com');

    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'alice@test.com',
      password: 'Password123!',
    });
    expect(loginRes.status).toBe(200);
    const bearerToken = loginRes.body.token as string;
    expect(bearerToken).toBeTruthy();

    const meBefore = await agent.get('/api/auth/me');
    expect(meBefore.status).toBe(200);
    expect(
      (await request(app).get('/api/auth/me').set('Authorization', `Bearer ${bearerToken}`)).status
    ).toBe(200);

    // Save raw cookie to test replay after logout
    const rawCookie = meBefore.request.cookies;
    const logoutRes = await agent.post('/api/auth/logout');
    expect(logoutRes.status).toBe(200);

    const meAfter = await agent.get('/api/auth/me');
    expect(meAfter.status).toBe(401);

    // Replay old cookie and old Bearer token explicitly
    expect(rawCookie).toBeTruthy();
    const replayCookie = await request(app).get('/api/auth/me').set('Cookie', rawCookie);
    expect(replayCookie.status).toBe(401);
    expect(replayCookie.body.error.code).toBe('SESSION_REVOKED');

    const replayBearer = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${bearerToken}`);
    expect(replayBearer.status).toBe(401);
    expect(replayBearer.body.error.code).toBe('SESSION_REVOKED');
  });

  it('2. Prevents access to another team project data', async () => {
    const alice = await registerUser('Alice', 'alice@test.com');
    const outsider = await registerUser('Outsider', 'outsider@test.com');

    const projRes = await alice.agent
      .post('/api/projects')
      .send({ name: 'Secret Project', description: 'Private' });
    expect(projRes.status).toBe(201);
    const projectId = projRes.body.project._id as string;

    const taskRes = await alice.agent
      .post(`/api/projects/${projectId}/tasks`)
      .send({ title: 'Private Task' });
    expect(taskRes.status).toBe(201);
    const taskId = taskRes.body.task._id as string;

    expect((await outsider.agent.get(`/api/projects/${projectId}`)).status).toBe(403);
    expect((await outsider.agent.get(`/api/projects/${projectId}/members`)).status).toBe(403);
    expect((await outsider.agent.get(`/api/projects/${projectId}/tasks`)).status).toBe(403);
    expect(
      (await outsider.agent.post(`/api/projects/${projectId}/tasks`).send({ title: 'Intrude' })).status
    ).toBe(403);
    expect((await outsider.agent.get(`/api/projects/${projectId}/dashboard`)).status).toBe(403);
    expect((await outsider.agent.get(`/api/projects/${projectId}/activity`)).status).toBe(403);
    expect((await outsider.agent.get(`/api/tasks/${taskId}/comments`)).status).toBe(403);
    expect(
      (await outsider.agent.post(`/api/tasks/${taskId}/comments`).send({ body: 'Intrude' })).status
    ).toBe(403);
  });

  it('3. Enforces owner vs member permission differences', async () => {
    const owner = await registerUser('Owner', 'owner@test.com');
    const member = await registerUser('Member', 'member@test.com');
    await registerUser('Other User', 'other@test.com');

    const projRes = await owner.agent.post('/api/projects').send({ name: 'RBAC Project' });
    const projectId = projRes.body.project._id;

    await owner.agent
      .post(`/api/projects/${projectId}/members`)
      .send({ email: 'member@test.com' });

    // Owner creates a task
    const ownerTaskRes = await owner.agent
      .post(`/api/projects/${projectId}/tasks`)
      .send({ title: 'Owner Task', status: 'Backlog', priority: 'High' });
    const ownerTask = ownerTaskRes.body.task;

    // Member CANNOT edit owner's task title, delete owner's task, assign tasks, or manage members
    const editTitleRes = await member.agent
      .patch(`/api/projects/${projectId}/tasks/${ownerTask._id}`)
      .send({ version: ownerTask.version, title: 'Hacked Title' });
    expect(editTitleRes.status).toBe(403);

    const deleteOwnerTask = await member.agent.delete(
      `/api/projects/${projectId}/tasks/${ownerTask._id}`
    );
    expect(deleteOwnerTask.status).toBe(403);

    const assignRes = await member.agent
      .patch(`/api/projects/${projectId}/tasks/${ownerTask._id}`)
      .send({ version: ownerTask.version, assigneeId: member.user.id });
    expect(assignRes.status).toBe(403);

    expect(
      (
        await member.agent
          .post(`/api/projects/${projectId}/members`)
          .send({ email: 'other@test.com' })
      ).status
    ).toBe(403);

    expect(
      (await member.agent.delete(`/api/projects/${projectId}/members/${owner.user.id}`)).status
    ).toBe(403);

    // Member CAN change status of any task
    const statusRes = await member.agent
      .patch(`/api/projects/${projectId}/tasks/${ownerTask._id}`)
      .send({ version: ownerTask.version, status: 'In Progress' });
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.task.status).toBe('In Progress');

    // Member CAN create, edit, and delete their own task; owner CAN reassign member's task
    const memberTaskRes = await member.agent
      .post(`/api/projects/${projectId}/tasks`)
      .send({ title: 'Member Task', status: 'Backlog', priority: 'Low' });
    expect(memberTaskRes.status).toBe(201);
    const memberTaskId = memberTaskRes.body.task._id as string;

    const memberEditOwn = await member.agent
      .patch(`/api/projects/${projectId}/tasks/${memberTaskId}`)
      .send({ version: 0, title: 'Member Task Updated', priority: 'Medium' });
    expect(memberEditOwn.status).toBe(200);
    expect(memberEditOwn.body.task.title).toBe('Member Task Updated');

    const ownerAssignMemberTask = await owner.agent
      .patch(`/api/projects/${projectId}/tasks/${memberTaskId}`)
      .send({ version: 1, assigneeId: member.user.id });
    expect(ownerAssignMemberTask.status).toBe(200);
    expect(ownerAssignMemberTask.body.task.assigneeId._id).toBe(member.user.id);

    const memberDeleteOwn = await member.agent.delete(
      `/api/projects/${projectId}/tasks/${memberTaskId}`
    );
    expect(memberDeleteOwn.status).toBe(200);
  });

  it('4. Enforces task validation and assignment restrictions', async () => {
    const owner = await registerUser('Owner', 'owner@test.com');
    const outsider = await registerUser('Outsider', 'outsider@test.com');

    const projRes = await owner.agent.post('/api/projects').send({ name: 'Validation Project' });
    const projectId = projRes.body.project._id;

    // Invalid status
    const badStatus = await owner.agent
      .post(`/api/projects/${projectId}/tasks`)
      .send({ title: 'Bad Task', status: 'InvalidStatus' });
    expect(badStatus.status).toBe(400);

    // Invalid priority
    const badPriority = await owner.agent
      .post(`/api/projects/${projectId}/tasks`)
      .send({ title: 'Bad Priority', priority: 'Urgent' });
    expect(badPriority.status).toBe(400);

    // Invalid calendar date
    const badDate = await owner.agent
      .post(`/api/projects/${projectId}/tasks`)
      .send({ title: 'Bad Date', dueDate: '2026-02-31' });
    expect(badDate.status).toBe(400);

    // Blank / >150-char title
    expect(
      (await owner.agent.post(`/api/projects/${projectId}/tasks`).send({ title: '   ' })).status
    ).toBe(400);
    const longTitle = await owner.agent
      .post(`/api/projects/${projectId}/tasks`)
      .send({ title: 'a'.repeat(151) });
    expect(longTitle.status).toBe(400);

    // Assign to non-member
    const badAssignee = await owner.agent
      .post(`/api/projects/${projectId}/tasks`)
      .send({ title: 'Valid Title', assigneeId: outsider.user.id });
    expect(badAssignee.status).toBe(400);
  });

  it('5. Supports combined search, filters, sorting, and pagination', async () => {
    const owner = await registerUser('Owner', 'owner@test.com');
    const member = await registerUser('Member', 'member@test.com');
    const projRes = await owner.agent.post('/api/projects').send({ name: 'Query Project' });
    const projectId = projRes.body.project._id;

    await owner.agent
      .post(`/api/projects/${projectId}/members`)
      .send({ email: 'member@test.com' });

    const pastDate = new Date(Date.now() - 86400000).toISOString();
    await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Fix Auth Bug',
      status: 'To Do',
      priority: 'Critical',
      dueDate: pastDate,
      assigneeId: owner.user.id,
    });
    await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Fix Token Expiry',
      status: 'To Do',
      priority: 'High',
      dueDate: pastDate,
      assigneeId: owner.user.id,
    });
    await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Fix Rate Limit',
      status: 'To Do',
      priority: 'Medium',
      dueDate: pastDate,
      assigneeId: owner.user.id,
    });
    await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Fix Member Only Bug',
      status: 'To Do',
      priority: 'Critical',
      dueDate: pastDate,
      assigneeId: member.user.id,
    });
    await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Fix UI Bug',
      status: 'Done',
      priority: 'Low',
      dueDate: pastDate,
      assigneeId: owner.user.id,
    });
    await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Write Docs',
      status: 'To Do',
      priority: 'Medium',
      assigneeId: owner.user.id,
    });

    const baseQuery = `search=Fix&status=To%20Do&priority=Critical,High,Medium&assignee=${owner.user.id}&overdue=true&sortBy=priority&sortOrder=desc&limit=2`;
    const page1 = await owner.agent.get(`/api/projects/${projectId}/tasks?${baseQuery}&page=1`);
    expect(page1.status).toBe(200);
    expect(page1.body.tasks.map((t: { title: string }) => t.title)).toEqual([
      'Fix Auth Bug',
      'Fix Token Expiry',
    ]);
    expect(page1.body.pagination).toEqual({
      total: 3,
      page: 1,
      limit: 2,
      totalPages: 2,
    });

    const page2 = await owner.agent.get(`/api/projects/${projectId}/tasks?${baseQuery}&page=2`);
    expect(page2.status).toBe(200);
    expect(page2.body.tasks.map((t: { title: string }) => t.title)).toEqual(['Fix Rate Limit']);
    expect(page2.body.pagination).toEqual({
      total: 3,
      page: 2,
      limit: 2,
      totalPages: 2,
    });
  });

  it('6. Detects conflicting updates with 409 Conflict', async () => {
    const owner = await registerUser('Owner', 'owner@test.com');
    const projRes = await owner.agent.post('/api/projects').send({ name: 'Conflict Project' });
    const projectId = projRes.body.project._id;

    const createRes = await owner.agent
      .post(`/api/projects/${projectId}/tasks`)
      .send({ title: 'Shared Task', status: 'Backlog' });
    const task = createRes.body.task;

    // First update succeeds (version 0 -> 1)
    const first = await owner.agent
      .patch(`/api/projects/${projectId}/tasks/${task._id}`)
      .send({ version: 0, status: 'To Do' });
    expect(first.status).toBe(200);
    expect(first.body.task.version).toBe(1);

    // Second update with stale version 0 fails with 409
    const stale = await owner.agent
      .patch(`/api/projects/${projectId}/tasks/${task._id}`)
      .send({ version: 0, status: 'Done' });
    expect(stale.status).toBe(409);

    // Latest stored task and activity history were not overwritten by stale update
    const afterStale = await owner.agent.get(`/api/projects/${projectId}/tasks/${task._id}`);
    expect(afterStale.status).toBe(200);
    expect(afterStale.body.task.status).toBe('To Do');
    expect(afterStale.body.task.version).toBe(1);

    const acts = await owner.agent.get(`/api/projects/${projectId}/activity`);
    expect(acts.body.activities).toHaveLength(2);
  });

  it('7. Keeps task changes and activity history consistent on failure', async () => {
    const owner = await registerUser('Owner', 'owner@test.com');
    const projRes = await owner.agent.post('/api/projects').send({ name: 'Tx Project' });
    const projectId = projRes.body.project._id;

    const createRes = await owner.agent
      .post(`/api/projects/${projectId}/tasks`)
      .send({ title: 'Atomic Task', status: 'Backlog' });
    const task = createRes.body.task;

    // Invalid status update must fail and NOT create a STATUS_CHANGED activity log
    const badUpdate = await owner.agent
      .patch(`/api/projects/${projectId}/tasks/${task._id}`)
      .send({ version: task.version, status: 'NotARealStatus' });
    expect(badUpdate.status).toBe(400);

    // Mid-transaction failure when writing ActivityLog must roll back the Task mutation
    vi.spyOn(ActivityLog, 'create').mockRejectedValueOnce(new Error('Simulated DB failure'));
    const failedTx = await owner.agent
      .patch(`/api/projects/${projectId}/tasks/${task._id}`)
      .send({ version: task.version, status: 'Done' });
    expect(failedTx.status).toBe(500);

    const taskAfterRollback = await owner.agent.get(`/api/projects/${projectId}/tasks/${task._id}`);
    expect(taskAfterRollback.status).toBe(200);
    expect(taskAfterRollback.body.task.status).toBe('Backlog');
    expect(taskAfterRollback.body.task.version).toBe(0);

    const activityRes = await owner.agent.get(`/api/projects/${projectId}/activity`);
    expect(activityRes.body.activities).toHaveLength(1);
    expect(activityRes.body.activities[0].action).toBe('TASK_CREATED');
  });

  it('8. Revokes access and unassigns tasks after member removal while preserving history', async () => {
    const owner = await registerUser('Owner', 'owner@test.com');
    const member = await registerUser('Member', 'member@test.com');

    const projRes = await owner.agent.post('/api/projects').send({ name: 'Removal Project' });
    const projectId = projRes.body.project._id;

    await owner.agent
      .post(`/api/projects/${projectId}/members`)
      .send({ email: 'member@test.com' });

    // Owner cannot be removed
    const removeOwner = await owner.agent.delete(
      `/api/projects/${projectId}/members/${owner.user.id}`
    );
    expect(removeOwner.status).toBe(400);
    expect(removeOwner.body.error.code).toBe('CANNOT_REMOVE_OWNER');

    const taskRes = await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Assigned Task',
      assigneeId: member.user.id,
    });
    const taskId = taskRes.body.task._id;

    await member.agent.post(`/api/tasks/${taskId}/comments`).send({ body: 'Important context' });

    // Owner removes member
    const removeRes = await owner.agent.delete(
      `/api/projects/${projectId}/members/${member.user.id}`
    );
    expect(removeRes.status).toBe(200);

    // Member access is revoked
    const afterAccess = await member.agent.get(`/api/projects/${projectId}`);
    expect(afterAccess.status).toBe(403);

    // Task is unassigned
    const updatedTask = await owner.agent.get(`/api/projects/${projectId}/tasks/${taskId}`);
    expect(updatedTask.body.task.assigneeId).toBeNull();

    // Comment remains preserved
    const commentsRes = await owner.agent.get(`/api/tasks/${taskId}/comments`);
    expect(commentsRes.body.comments).toHaveLength(1);
  });

  it('9. Rate-limits repeated failed login attempts in MongoDB integration flow', async () => {
    await registerUser('Rate User', 'rate@test.com');

    for (let i = 0; i < 5; i += 1) {
      const failRes = await request(app).post('/api/auth/login').send({
        email: 'rate@test.com',
        password: 'WrongPassword!',
      });
      expect(failRes.status).toBe(401);
    }

    const limitedRes = await request(app).post('/api/auth/login').send({
      email: 'rate@test.com',
      password: 'Password123!',
    });
    expect(limitedRes.status).toBe(429);
  });

  it('10. Restricts project settings updates and deletion to project owner only', async () => {
    const owner = await registerUser('Owner', 'owner-settings@test.com');
    const member = await registerUser('Member', 'member-settings@test.com');

    const projRes = await owner.agent.post('/api/projects').send({
      name: 'Original Name',
      description: 'Original Description',
    });
    const projectId = projRes.body.project._id;

    await owner.agent
      .post(`/api/projects/${projectId}/members`)
      .send({ email: 'member-settings@test.com' });

    const membersList = await member.agent.get(`/api/projects/${projectId}/members`);
    expect(membersList.status).toBe(200);
    expect(membersList.body.members).toHaveLength(2);

    const memberPatch = await member.agent
      .patch(`/api/projects/${projectId}`)
      .send({ name: 'Hijacked' });
    expect(memberPatch.status).toBe(403);

    const memberDelete = await member.agent.delete(`/api/projects/${projectId}`);
    expect(memberDelete.status).toBe(403);

    const ownerPatch = await owner.agent
      .patch(`/api/projects/${projectId}`)
      .send({ name: 'Updated Name', description: 'Updated Description' });
    expect(ownerPatch.status).toBe(200);
    expect(ownerPatch.body.project.name).toBe('Updated Name');
  });

  it('11. Returns whole-project dashboard counts independent of pagination and 10 recent activities', async () => {
    const owner = await registerUser('Owner', 'owner-dash@test.com');
    const member = await registerUser('Member', 'member-dash@test.com');

    const projRes = await owner.agent.post('/api/projects').send({ name: 'Dash Project' });
    const projectId = projRes.body.project._id;

    await owner.agent
      .post(`/api/projects/${projectId}/members`)
      .send({ email: 'member-dash@test.com' });

    const pastDue = new Date(Date.now() - 86400000).toISOString();
    await Promise.all(
      Array.from({ length: 11 }, (_, i) =>
        owner.agent.post(`/api/projects/${projectId}/tasks`).send({
          title: `Dash Task ${i + 1}`,
          status: i < 4 ? 'To Do' : i < 8 ? 'In Progress' : 'Done',
          assigneeId: i < 3 ? member.user.id : null,
          dueDate: i < 2 || i === 10 ? pastDue : null,
        })
      )
    );

    const pageRes = await member.agent.get(`/api/projects/${projectId}/tasks?page=2&limit=2`);
    expect(pageRes.status).toBe(200);
    expect(pageRes.body.tasks).toHaveLength(2);

    const dashRes = await member.agent.get(`/api/projects/${projectId}/dashboard`);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.stats.totalTasks).toBe(11);
    expect(dashRes.body.stats.byStatus).toEqual({
      Backlog: 0,
      'To Do': 4,
      'In Progress': 4,
      Done: 3,
    });
    expect(dashRes.body.stats.overdueTasks).toBe(2);
    expect(dashRes.body.stats.assignedToMeCount).toBe(3);
    expect(dashRes.body.recentActivity).toHaveLength(10);
  });

  it('12. Supports comment deletion RBAC, dueDate null-last sorting, overdue=false, task & project deletion cascades in MongoDB', async () => {
    const owner = await registerUser('Owner Cascade', 'owner-cascade@test.com');
    const member = await registerUser('Member Cascade', 'member-cascade@test.com');

    const projRes = await owner.agent.post('/api/projects').send({ name: 'Cascade Project' });
    const projectId = projRes.body.project._id as string;

    await owner.agent
      .post(`/api/projects/${projectId}/members`)
      .send({ email: 'member-cascade@test.com' });

    const pastDue = new Date(Date.now() - 86_400_000).toISOString();
    const futureDue = new Date(Date.now() + 86_400_000).toISOString();

    await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Undated Task',
      dueDate: null,
    });
    const datedRes = await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Future Task',
      dueDate: futureDue,
    });
    await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Past Task',
      status: 'To Do',
      dueDate: pastDue,
    });

    const sortedDue = await owner.agent.get(
      `/api/projects/${projectId}/tasks?sortBy=dueDate&sortOrder=asc`
    );
    expect(sortedDue.status).toBe(200);
    expect(sortedDue.body.tasks.map((t: { title: string }) => t.title)).toEqual([
      'Past Task',
      'Future Task',
      'Undated Task',
    ]);

    const nonOverdue = await owner.agent.get(`/api/projects/${projectId}/tasks?overdue=false`);
    expect(nonOverdue.status).toBe(200);
    expect(nonOverdue.body.tasks.map((t: { title: string }) => t.title)).toEqual([
      'Future Task',
      'Undated Task',
    ]);

    const taskId = datedRes.body.task._id as string;
    const ownerComment = await owner.agent
      .post(`/api/tasks/${taskId}/comments`)
      .send({ body: 'Owner comment' });
    expect(ownerComment.status).toBe(201);

    const forbidDelete = await member.agent.delete(
      `/api/tasks/${taskId}/comments/${ownerComment.body.comment._id}`
    );
    expect(forbidDelete.status).toBe(403);

    const delTask = await owner.agent.delete(`/api/projects/${projectId}/tasks/${taskId}`);
    expect(delTask.status).toBe(200);

    const activityRes = await owner.agent.get(
      `/api/projects/${projectId}/activity?action=TASK_DELETED`
    );
    expect(activityRes.body.activities).toHaveLength(1);
    expect(activityRes.body.activities[0].taskId).toBeNull();

    const delProject = await owner.agent.delete(`/api/projects/${projectId}`);
    expect(delProject.status).toBe(200);
    expect((await owner.agent.get(`/api/projects/${projectId}`)).status).toBe(404);
  });

  it('13. Updates both status and assigneeId atomically in one transaction and verifies member removal logs ASSIGNEE_CHANGED + version bump', async () => {
    const owner = await registerUser('Owner Combo', 'owner-combo@test.com');
    const member = await registerUser('Member Combo', 'member-combo@test.com');

    const projRes = await owner.agent.post('/api/projects').send({ name: 'Combo Tx Project' });
    const projectId = projRes.body.project._id as string;

    await owner.agent
      .post(`/api/projects/${projectId}/members`)
      .send({ email: 'member-combo@test.com' });

    const created = await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Dual Change Task',
      status: 'Backlog',
      assigneeId: null,
    });
    const taskId = created.body.task._id as string;

    const patchRes = await owner.agent
      .patch(`/api/projects/${projectId}/tasks/${taskId}`)
      .send({ version: 0, status: 'In Progress', assigneeId: member.user.id });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.task.version).toBe(1);

    const removeRes = await owner.agent.delete(
      `/api/projects/${projectId}/members/${member.user.id}`
    );
    expect(removeRes.status).toBe(200);

    const afterRemoval = await owner.agent.get(`/api/projects/${projectId}/tasks/${taskId}`);
    expect(afterRemoval.status).toBe(200);
    expect(afterRemoval.body.task.assigneeId).toBeNull();
    expect(afterRemoval.body.task.version).toBe(2);

    const acts = await owner.agent.get(`/api/projects/${projectId}/activity`);
    expect(acts.body.activities.map((a: { action: string }) => a.action)).toEqual(
      expect.arrayContaining(['STATUS_CHANGED', 'ASSIGNEE_CHANGED', 'MEMBER_REMOVED'])
    );
  });
});
