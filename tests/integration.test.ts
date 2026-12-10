import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../src/app';
import { User } from '../src/models/User';
import { Project } from '../src/models/Project';
import { Task } from '../src/models/Task';
import { Comment } from '../src/models/Comment';
import { ActivityLog } from '../src/models/ActivityLog';

beforeAll(async () => {
  const testUri = process.env.MONGO_URI_TEST;
  if (!testUri) throw new Error('MONGO_URI_TEST must be set for isolated integration tests');
  await mongoose.connect(testUri);
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Project.deleteMany({}),
    Task.deleteMany({}),
    Comment.deleteMany({}),
    ActivityLog.deleteMany({}),
  ]);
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

    const meBefore = await agent.get('/api/auth/me');
    expect(meBefore.status).toBe(200);

    // Save raw cookie to test replay after logout
    const rawCookie = meBefore.request.cookies;
    const logoutRes = await agent.post('/api/auth/logout');
    expect(logoutRes.status).toBe(200);

    const meAfter = await agent.get('/api/auth/me');
    expect(meAfter.status).toBe(401);

    // Replay old cookie explicitly
    if (rawCookie) {
      const replay = await request(app).get('/api/auth/me').set('Cookie', rawCookie);
      expect(replay.status).toBe(401);
    }
  });

  it('2. Prevents access to another team project data', async () => {
    const alice = await registerUser('Alice', 'alice@test.com');
    const outsider = await registerUser('Outsider', 'outsider@test.com');

    const projRes = await alice.agent
      .post('/api/projects')
      .send({ name: 'Secret Project', description: 'Private' });
    expect(projRes.status).toBe(201);
    const projectId = projRes.body.project._id;

    const getProj = await outsider.agent.get(`/api/projects/${projectId}`);
    expect(getProj.status).toBe(403);

    const getTasks = await outsider.agent.get(`/api/projects/${projectId}/tasks`);
    expect(getTasks.status).toBe(403);
  });

  it('3. Enforces owner vs member permission differences', async () => {
    const owner = await registerUser('Owner', 'owner@test.com');
    const member = await registerUser('Member', 'member@test.com');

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

    // Member CANNOT edit owner's task title
    const editTitleRes = await member.agent
      .patch(`/api/projects/${projectId}/tasks/${ownerTask._id}`)
      .send({ version: ownerTask.version, title: 'Hacked Title' });
    expect(editTitleRes.status).toBe(403);

    // Member CANNOT assign tasks
    const assignRes = await member.agent
      .patch(`/api/projects/${projectId}/tasks/${ownerTask._id}`)
      .send({ version: ownerTask.version, assigneeId: member.user.id });
    expect(assignRes.status).toBe(403);

    // Member CAN change status of any task
    const statusRes = await member.agent
      .patch(`/api/projects/${projectId}/tasks/${ownerTask._id}`)
      .send({ version: ownerTask.version, status: 'In Progress' });
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.task.status).toBe('In Progress');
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

    // Title > 150 chars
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
    const projRes = await owner.agent.post('/api/projects').send({ name: 'Query Project' });
    const projectId = projRes.body.project._id;

    const pastDate = new Date(Date.now() - 86400000).toISOString();
    await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Fix Auth Bug',
      status: 'To Do',
      priority: 'Critical',
      dueDate: pastDate,
      assigneeId: owner.user.id,
    });
    await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Fix UI Bug',
      status: 'Done',
      priority: 'Low',
      dueDate: pastDate,
    });
    await owner.agent.post(`/api/projects/${projectId}/tasks`).send({
      title: 'Write Docs',
      status: 'To Do',
      priority: 'Medium',
    });

    const queryRes = await owner.agent.get(
      `/api/projects/${projectId}/tasks?search=Fix&status=To%20Do&overdue=true&sortBy=priority&sortOrder=desc&page=1&limit=5`
    );
    expect(queryRes.status).toBe(200);
    expect(queryRes.body.tasks).toHaveLength(1);
    expect(queryRes.body.tasks[0].title).toBe('Fix Auth Bug');
    expect(queryRes.body.pagination.total).toBe(1);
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

    const activityRes = await owner.agent.get(`/api/projects/${projectId}/activity`);
    expect(activityRes.status).toBe(200);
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
});
