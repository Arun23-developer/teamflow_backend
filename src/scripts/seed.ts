import 'dotenv/config';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { connectDB } from '../db.js';
import User from '../models/User.js';
import Project from '../models/Project.js';
import Task, { type TaskPriority, type TaskStatus } from '../models/Task.js';
import Comment from '../models/Comment.js';
import ActivityLog, { type ActivityAction } from '../models/ActivityLog.js';

export const DEMO_PASSWORD = 'Password123!';

export interface DemoAccountSpec {
  name: string;
  email: string;
  password: string;
  summary: string;
}

export const DEMO_ACCOUNTS: readonly DemoAccountSpec[] = [
  {
    name: 'Alice Chen',
    email: 'alice@teamflow.dev',
    password: DEMO_PASSWORD,
    summary: 'Owner: TeamFlow Web Platform | Member: Mobile Companion App',
  },
  {
    name: 'Bob Patel',
    email: 'bob@teamflow.dev',
    password: DEMO_PASSWORD,
    summary: 'Member: TeamFlow Web Platform | Owner: Mobile Companion App',
  },
  {
    name: 'Carol Diaz',
    email: 'carol@teamflow.dev',
    password: DEMO_PASSWORD,
    summary: 'Member: TeamFlow Web Platform | Member: Mobile Companion App',
  },
  {
    name: 'David Kim',
    email: 'david@teamflow.dev',
    password: DEMO_PASSWORD,
    summary: 'Member: TeamFlow Web Platform | Non-member: Mobile Companion App',
  },
  {
    name: 'Eva Brooks',
    email: 'eva@teamflow.dev',
    password: DEMO_PASSWORD,
    summary: 'Non-member: TeamFlow Web Platform | Member: Mobile Companion App',
  },
];

export interface TaskSeedSpec {
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeIndex: number | null;
  creatorIndex: number;
  dueOffsetDays: number | null;
}

export interface SeedSummary {
  database: string;
  users: number;
  projects: number;
  tasks: number;
  comments: number;
  activityLogs: number;
  demoAccounts: readonly DemoAccountSpec[];
}

function addDays(base: Date, offsetDays: number | null): Date | null {
  if (offsetDays === null) {
    return null;
  }
  const d = new Date(base);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d;
}

function minutesAgo(base: Date, minutes: number): Date {
  return new Date(base.getTime() - minutes * 60_000);
}

export const PROJECT_1_TASKS: TaskSeedSpec[] = [
  {
    title: 'Design system typography and color tokens',
    description: 'Define shared CSS variables and contrast-checked palette for light and dark surfaces.',
    status: 'Done',
    priority: 'High',
    assigneeIndex: 2,
    creatorIndex: 0,
    dueOffsetDays: -10,
  },
  {
    title: 'Set up JWT authentication middleware',
    description: 'Support httpOnly cookie and Bearer token verification with tokenVersion revocation.',
    status: 'Done',
    priority: 'Critical',
    assigneeIndex: 0,
    creatorIndex: 0,
    dueOffsetDays: -7,
  },
  {
    title: 'Configure MongoDB Atlas connection pool',
    description: 'Validate MONGO_URI at startup and handle connection failures gracefully.',
    status: 'Done',
    priority: 'High',
    assigneeIndex: 1,
    creatorIndex: 0,
    dueOffsetDays: -5,
  },
  {
    title: 'Implement project member invitation flow',
    description: 'Allow project owners to add members by email inside a MongoDB transaction.',
    status: 'Done',
    priority: 'Medium',
    assigneeIndex: 0,
    creatorIndex: 0,
    dueOffsetDays: -3,
  },
  {
    title: 'Build Kanban board column layout',
    description: 'Render Backlog, To Do, In Progress, and Done columns with responsive horizontal scroll.',
    status: 'In Progress',
    priority: 'High',
    assigneeIndex: 2,
    creatorIndex: 0,
    dueOffsetDays: -2,
  },
  {
    title: 'Implement optimistic concurrency conflict modal',
    description: 'Show reload prompt when PATCH /tasks/:taskId returns 409 CONFLICT.',
    status: 'In Progress',
    priority: 'Critical',
    assigneeIndex: 1,
    creatorIndex: 0,
    dueOffsetDays: 2,
  },
  {
    title: 'Add task priority sorting on backend',
    description: 'Rank Critical > High > Medium > Low instead of alphabetical ordering.',
    status: 'In Progress',
    priority: 'Medium',
    assigneeIndex: 3,
    creatorIndex: 1,
    dueOffsetDays: 4,
  },
  {
    title: 'Create task detail slide-over drawer',
    description: 'Display description, due date, assignee selector, and comment thread.',
    status: 'In Progress',
    priority: 'High',
    assigneeIndex: 2,
    creatorIndex: 0,
    dueOffsetDays: -1,
  },
  {
    title: 'Build project activity timeline panel',
    description: 'Stream MEMBER_ADDED, TASK_CREATED, STATUS_CHANGED, and TASK_DELETED events.',
    status: 'To Do',
    priority: 'Medium',
    assigneeIndex: 3,
    creatorIndex: 0,
    dueOffsetDays: 5,
  },
  {
    title: 'Add overdue filter toggle to task toolbar',
    description: 'Query overdue=true and highlight overdue badges in UTC.',
    status: 'To Do',
    priority: 'High',
    assigneeIndex: 1,
    creatorIndex: 1,
    dueOffsetDays: -4,
  },
  {
    title: 'Write Zod validation schemas for auth routes',
    description: 'Validate email, password length, and display name on signup and login.',
    status: 'To Do',
    priority: 'Critical',
    assigneeIndex: 0,
    creatorIndex: 0,
    dueOffsetDays: 3,
  },
  {
    title: 'Add keyboard shortcut for quick task creation',
    description: 'Open new task modal on pressing C when no input is focused.',
    status: 'To Do',
    priority: 'Low',
    assigneeIndex: null,
    creatorIndex: 2,
    dueOffsetDays: 10,
  },
  {
    title: 'Add CSV export for filtered project tasks',
    description: 'Allow exporting currently filtered tasks with status, priority, and assignee.',
    status: 'Backlog',
    priority: 'Low',
    assigneeIndex: null,
    creatorIndex: 3,
    dueOffsetDays: 14,
  },
  {
    title: 'Implement dark mode preference persistence',
    description: 'Save theme preference per user in localStorage with system fallback.',
    status: 'Backlog',
    priority: 'Low',
    assigneeIndex: 2,
    creatorIndex: 2,
    dueOffsetDays: null,
  },
  {
    title: 'Add rate limiting to login and registration routes',
    description: 'Configure express-rate-limit window on /api/auth endpoints.',
    status: 'Backlog',
    priority: 'High',
    assigneeIndex: 0,
    creatorIndex: 0,
    dueOffsetDays: 7,
  },
  {
    title: 'Draft onboarding checklist for new workspaces',
    description: 'Guide first-time project owners through inviting members and creating first tasks.',
    status: 'Backlog',
    priority: 'Medium',
    assigneeIndex: null,
    creatorIndex: 1,
    dueOffsetDays: null,
  },
];

export const PROJECT_2_TASKS: TaskSeedSpec[] = [
  {
    title: 'Bootstrap React Native navigation stack',
    description: 'Set up bottom tab navigator and authenticated stack screens.',
    status: 'Done',
    priority: 'High',
    assigneeIndex: 1,
    creatorIndex: 1,
    dueOffsetDays: -8,
  },
  {
    title: 'Configure secure token storage on iOS and Android',
    description: 'Store session credentials via Keychain and EncryptedSharedPreferences.',
    status: 'Done',
    priority: 'Critical',
    assigneeIndex: 0,
    creatorIndex: 1,
    dueOffsetDays: -6,
  },
  {
    title: 'Build mobile project switcher sheet',
    description: 'Allow users to switch between projects they belong to.',
    status: 'Done',
    priority: 'Medium',
    assigneeIndex: 4,
    creatorIndex: 1,
    dueOffsetDays: -2,
  },
  {
    title: 'Implement pull-to-refresh on task list',
    description: 'Trigger fresh GET /tasks fetch and update cached list.',
    status: 'In Progress',
    priority: 'Medium',
    assigneeIndex: 4,
    creatorIndex: 4,
    dueOffsetDays: 1,
  },
  {
    title: 'Integrate task comment composer',
    description: 'Submit POST /api/tasks/:id/comments with optimistic UI state.',
    status: 'In Progress',
    priority: 'High',
    assigneeIndex: 2,
    creatorIndex: 1,
    dueOffsetDays: -1,
  },
  {
    title: 'Design offline banner and retry queue',
    description: 'Notify user when offline and replay failed status updates safely.',
    status: 'In Progress',
    priority: 'Critical',
    assigneeIndex: 1,
    creatorIndex: 1,
    dueOffsetDays: 3,
  },
  {
    title: 'Add push notification deep links to tasks',
    description: 'Open specific task detail screen from notification payload.',
    status: 'To Do',
    priority: 'High',
    assigneeIndex: 0,
    creatorIndex: 1,
    dueOffsetDays: 6,
  },
  {
    title: 'Build dashboard summary cards for mobile',
    description: 'Render completion rate, overdue count, and priority breakdown.',
    status: 'To Do',
    priority: 'High',
    assigneeIndex: 4,
    creatorIndex: 2,
    dueOffsetDays: 4,
  },
  {
    title: 'Add haptic feedback on status transitions',
    description: 'Provide subtle tactile confirmation when moving tasks to Done.',
    status: 'To Do',
    priority: 'Low',
    assigneeIndex: 2,
    creatorIndex: 4,
    dueOffsetDays: 9,
  },
  {
    title: 'Audit flatlist rendering performance on large lists',
    description: 'Memoize task rows and test 100-item scroll frame rate.',
    status: 'To Do',
    priority: 'Medium',
    assigneeIndex: null,
    creatorIndex: 1,
    dueOffsetDays: -3,
  },
  {
    title: 'Add biometric unlock toggle in settings',
    description: 'Support Face ID / fingerprint prompt before opening app.',
    status: 'Backlog',
    priority: 'Medium',
    assigneeIndex: 1,
    creatorIndex: 0,
    dueOffsetDays: 15,
  },
  {
    title: 'Create app store screenshots and metadata',
    description: 'Prepare store graphics for iOS App Store and Google Play.',
    status: 'Backlog',
    priority: 'Low',
    assigneeIndex: null,
    creatorIndex: 4,
    dueOffsetDays: 20,
  },
  {
    title: 'Add assignee filter chips to mobile search bar',
    description: 'Filter tasks by current user, unassigned, or specific teammate.',
    status: 'Backlog',
    priority: 'Medium',
    assigneeIndex: 2,
    creatorIndex: 2,
    dueOffsetDays: null,
  },
  {
    title: 'Configure Sentry crash reporting and source maps',
    description: 'Upload release source maps during CI build step.',
    status: 'Backlog',
    priority: 'High',
    assigneeIndex: 0,
    creatorIndex: 1,
    dueOffsetDays: 8,
  },
];

interface SeedActivityInput {
  projectId: mongoose.Types.ObjectId;
  actorId: mongoose.Types.ObjectId;
  action: ActivityAction;
  taskId?: mongoose.Types.ObjectId;
  taskTitleSnapshot?: string;
  previousValue?: unknown;
  newValue?: unknown;
  createdAt?: Date;
}

/** Populate the active Mongoose connection with idempotent TeamFlow demo data. */
export async function seedDatabase(now: Date = new Date()): Promise<SeedSummary> {
  await Promise.all([
    Comment.deleteMany({}),
    ActivityLog.deleteMany({}),
    Task.deleteMany({}),
    Project.deleteMany({}),
    User.deleteMany({}),
  ]);

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);

  const users = await User.insertMany(
    DEMO_ACCOUNTS.map((account) => ({
      name: account.name,
      email: account.email,
      passwordHash,
    }))
  );

  const [alice, bob, carol, david, eva] = users;

  const projects = await Project.insertMany([
    {
      name: 'TeamFlow Web Platform',
      description: 'Core web application, REST API, and project dashboard.',
      ownerId: alice._id,
      members: [
        { userId: alice._id, role: 'owner' },
        { userId: bob._id, role: 'member' },
        { userId: carol._id, role: 'member' },
        { userId: david._id, role: 'member' },
      ],
    },
    {
      name: 'Mobile Companion App',
      description: 'iOS and Android client synced with the TeamFlow API.',
      ownerId: bob._id,
      members: [
        { userId: bob._id, role: 'owner' },
        { userId: alice._id, role: 'member' },
        { userId: carol._id, role: 'member' },
        { userId: eva._id, role: 'member' },
      ],
    },
  ]);

  const [project1, project2] = projects;

  const buildTaskDocs = (
    projectId: mongoose.Types.ObjectId,
    specs: TaskSeedSpec[],
    baseOffsetMinutes: number
  ) =>
    specs.map((spec, idx) => {
      const createdAt = minutesAgo(now, baseOffsetMinutes - idx * 20);
      return {
        projectId,
        title: spec.title,
        description: spec.description,
        status: spec.status,
        priority: spec.priority,
        assigneeId: spec.assigneeIndex !== null ? users[spec.assigneeIndex]._id : null,
        dueDate: addDays(now, spec.dueOffsetDays),
        createdBy: users[spec.creatorIndex]._id,
        version: spec.status === 'Backlog' ? 0 : 1,
        createdAt,
        updatedAt: createdAt,
      };
    });

  const insertedP1Tasks = await Task.insertMany(buildTaskDocs(project1._id, PROJECT_1_TASKS, 900));
  const insertedP2Tasks = await Task.insertMany(buildTaskDocs(project2._id, PROJECT_2_TASKS, 560));
  const allTasks = [...insertedP1Tasks, ...insertedP2Tasks];

  const comments = await Comment.insertMany([
    {
      taskId: insertedP1Tasks[4]._id,
      projectId: project1._id,
      authorId: alice._id,
      body: 'Make sure horizontal scroll keeps column headers sticky on mobile viewports.',
      createdAt: minutesAgo(now, 120),
      updatedAt: minutesAgo(now, 120),
    },
    {
      taskId: insertedP1Tasks[4]._id,
      projectId: project1._id,
      authorId: carol._id,
      body: 'Updated the board layout CSS; testing drag transitions next.',
      createdAt: minutesAgo(now, 95),
      updatedAt: minutesAgo(now, 95),
    },
    {
      taskId: insertedP1Tasks[5]._id,
      projectId: project1._id,
      authorId: bob._id,
      body: 'Verified 409 CONFLICT payload returns current version mismatch cleanly.',
      createdAt: minutesAgo(now, 70),
      updatedAt: minutesAgo(now, 70),
    },
    {
      taskId: insertedP1Tasks[6]._id,
      projectId: project1._id,
      authorId: david._id,
      body: 'Added unit coverage comparing Critical > High > Medium > Low sort rank.',
      createdAt: minutesAgo(now, 50),
      updatedAt: minutesAgo(now, 50),
    },
    {
      taskId: insertedP2Tasks[4]._id,
      projectId: project2._id,
      authorId: carol._id,
      body: 'Wiring the mobile comment composer to POST /api/tasks/:id/comments.',
      createdAt: minutesAgo(now, 40),
      updatedAt: minutesAgo(now, 40),
    },
    {
      taskId: insertedP2Tasks[3]._id,
      projectId: project2._id,
      authorId: eva._id,
      body: 'Verified pull-to-refresh preserves active status and priority filter chips.',
      createdAt: minutesAgo(now, 25),
      updatedAt: minutesAgo(now, 25),
    },
  ]);

  const memberAddedActivities: SeedActivityInput[] = [
    {
      projectId: project1._id,
      actorId: alice._id,
      action: 'MEMBER_ADDED',
      newValue: { userId: bob._id.toString(), email: bob.email, name: bob.name },
    },
    {
      projectId: project1._id,
      actorId: alice._id,
      action: 'MEMBER_ADDED',
      newValue: { userId: carol._id.toString(), email: carol.email, name: carol.name },
    },
    {
      projectId: project1._id,
      actorId: alice._id,
      action: 'MEMBER_ADDED',
      newValue: { userId: david._id.toString(), email: david.email, name: david.name },
    },
    {
      projectId: project2._id,
      actorId: bob._id,
      action: 'MEMBER_ADDED',
      newValue: { userId: alice._id.toString(), email: alice.email, name: alice.name },
    },
    {
      projectId: project2._id,
      actorId: bob._id,
      action: 'MEMBER_ADDED',
      newValue: { userId: carol._id.toString(), email: carol.email, name: carol.name },
    },
    {
      projectId: project2._id,
      actorId: bob._id,
      action: 'MEMBER_ADDED',
      newValue: { userId: eva._id.toString(), email: eva.email, name: eva.name },
    },
  ];

  const taskCreatedActivities: SeedActivityInput[] = allTasks.map((task) => ({
    projectId: task.projectId,
    actorId: task.createdBy,
    action: 'TASK_CREATED',
    taskId: task._id,
    taskTitleSnapshot: task.title,
    newValue: { status: task.status, priority: task.priority },
    createdAt: task.createdAt,
  }));

  const statusChangedActivities: SeedActivityInput[] = allTasks
    .filter((task) => task.status !== 'Backlog')
    .map((task) => ({
      projectId: task.projectId,
      actorId: task.assigneeId ?? task.createdBy,
      action: 'STATUS_CHANGED',
      taskId: task._id,
      taskTitleSnapshot: task.title,
      previousValue: 'Backlog',
      newValue: task.status,
    }));

  const assigneeChangedActivities: SeedActivityInput[] = [
    {
      projectId: project1._id,
      actorId: alice._id,
      action: 'ASSIGNEE_CHANGED',
      taskId: insertedP1Tasks[6]._id,
      taskTitleSnapshot: insertedP1Tasks[6].title,
      previousValue: null,
      newValue: david._id.toString(),
    },
    {
      projectId: project2._id,
      actorId: bob._id,
      action: 'ASSIGNEE_CHANGED',
      taskId: insertedP2Tasks[3]._id,
      taskTitleSnapshot: insertedP2Tasks[3].title,
      previousValue: null,
      newValue: eva._id.toString(),
    },
  ];

  // Stagger phases chronologically so MEMBER_ADDED precedes Task.createdAt and later updates follow in order.
  const activityDocs: SeedActivityInput[] = [
    ...memberAddedActivities.map((entry, idx) => ({
      ...entry,
      createdAt: minutesAgo(now, 1200 - idx * 5),
    })),
    ...taskCreatedActivities,
    ...statusChangedActivities.map((entry, idx) => ({
      ...entry,
      createdAt: minutesAgo(now, 280 - idx * 5),
    })),
    ...assigneeChangedActivities.map((entry, idx) => ({
      ...entry,
      createdAt: minutesAgo(now, 15 - idx * 5),
    })),
  ];

  await ActivityLog.insertMany(activityDocs);

  return {
    database: mongoose.connection.name || 'default',
    users: users.length,
    projects: projects.length,
    tasks: allTasks.length,
    comments: comments.length,
    activityLogs: activityDocs.length,
    demoAccounts: DEMO_ACCOUNTS,
  };
}

/** Format human-readable CLI output summarizing seeded counts and demo credentials. */
export function formatDemoCredentialsReport(summary: SeedSummary): string {
  const lines = [
    `Seeded database "${summary.database}": ${summary.users} users, ${summary.projects} projects, ${summary.tasks} tasks, ${summary.comments} comments, and ${summary.activityLogs} activity logs.`,
    '',
    'Demo Account Credentials (shared password: Password123!):',
    ...summary.demoAccounts.map(
      (account) => `  - ${account.name}: ${account.email} / ${account.password} (${account.summary})`
    ),
  ];
  return lines.join('\n');
}

async function runSeedCli(): Promise<void> {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_SEED_IN_PRODUCTION !== 'true') {
    console.error('Refusing to run destructive seed in production without ALLOW_SEED_IN_PRODUCTION=true.');
    process.exitCode = 1;
    return;
  }
  try {
    await connectDB();
    const summary = await seedDatabase();
    console.log(formatDemoCredentialsReport(summary));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('Seed failed:', message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  void runSeedCli();
}
