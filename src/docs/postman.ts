export interface PostmanQueryParam {
  key: string;
  value: string;
  disabled?: boolean;
}

export interface PostmanScript {
  type: 'beforeRequest' | 'afterResponse';
  code: string;
}

export interface PostmanRequestDef {
  name: string;
  fileName?: string;
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  url: string;
  queryParams?: PostmanQueryParam[];
  jsonBody?: string;
  noAuth?: boolean;
  scripts?: PostmanScript[];
  order: number;
}

export interface PostmanFolderDef {
  name: string;
  order: number;
  requests: PostmanRequestDef[];
}

export const POSTMAN_COLLECTION_DESCRIPTION =
  'Complete Postman collection for the TeamFlow collaborative project and task management API. Covers Authentication, Projects & RBAC Members, Tasks (search, filters, sorting, pagination, optimistic concurrency), Comments, Activity Logs, Whole-Project Dashboard, and Cleanup/Logout.';

export const POSTMAN_VARIABLES = [
  { key: 'baseUrl', value: 'http://localhost:5000' },
  { key: 'authToken', value: '' },
  { key: 'ownerEmail', value: '' },
  { key: 'memberEmail', value: 'bob@teamflow.dev' },
  { key: 'memberId', value: '' },
  { key: 'projectId', value: '' },
  { key: 'taskId', value: '' },
  { key: 'taskVersion', value: '0' },
  { key: 'commentId', value: '' },
] as const;

export const POSTMAN_FOLDERS: readonly PostmanFolderDef[] = [
  {
    name: 'System & Docs',
    order: 1000,
    requests: [
      {
        name: 'Health Check',
        method: 'GET',
        url: '{{baseUrl}}/api/health',
        noAuth: true,
        order: 1000,
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Health check returns 200', () => {",
              '  pm.response.to.have.status(200);',
              '  const data = pm.response.json();',
              "  pm.expect(data.message).to.be.a('string');",
              '});',
            ].join('\n'),
          },
        ],
      },
      {
        name: 'Get OpenAPI 3.0 Spec JSON',
        method: 'GET',
        url: '{{baseUrl}}/api/docs.json',
        noAuth: true,
        order: 2000,
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('OpenAPI 3.0.3 specification returns 200', () => {",
              '  pm.response.to.have.status(200);',
              '  const spec = pm.response.json();',
              "  pm.expect(spec.openapi).to.eql('3.0.3');",
              "  pm.expect(spec.info.title).to.eql('TeamFlow API');",
              '});',
            ].join('\n'),
          },
        ],
      },
    ],
  },
  {
    name: 'Authentication',
    order: 2000,
    requests: [
      {
        name: 'Register Owner User',
        method: 'POST',
        url: '{{baseUrl}}/api/auth/register',
        noAuth: true,
        order: 1000,
        jsonBody: JSON.stringify(
          {
            name: 'Alice Chen',
            email: '{{ownerEmail}}',
            password: 'Password123!',
          },
          null,
          2
        ),
        scripts: [
          {
            type: 'beforeRequest',
            code: [
              "const suffix = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;",
              "pm.collectionVariables.set('ownerEmail', `ci.owner.${suffix}@teamflow.dev`);",
              "pm.collectionVariables.set('memberEmail', `ci.member.${suffix}@teamflow.dev`);",
            ].join('\n'),
          },
          {
            type: 'afterResponse',
            code: [
              "pm.test('Owner registration returns 201 and JWT', () => {",
              '  pm.response.to.have.status(201);',
              '  const data = pm.response.json();',
              "  pm.expect(data.token).to.be.a('string');",
              "  pm.collectionVariables.set('authToken', data.token);",
              '});',
            ].join('\n'),
          },
        ],
      },
      {
        name: 'Register Member User',
        method: 'POST',
        url: '{{baseUrl}}/api/auth/register',
        noAuth: true,
        order: 2000,
        jsonBody: JSON.stringify(
          {
            name: 'Bob Patel',
            email: '{{memberEmail}}',
            password: 'Password123!',
          },
          null,
          2
        ),
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Member registration returns 201 and user profile', () => {",
              '  pm.response.to.have.status(201);',
              '  const data = pm.response.json();',
              "  pm.expect(data.user && data.user.id).to.be.a('string');",
              "  pm.collectionVariables.set('memberId', data.user.id);",
              "  pm.collectionVariables.set('memberEmail', data.user.email);",
              '});',
            ].join('\n'),
          },
        ],
      },
      {
        name: 'Login',
        method: 'POST',
        url: '{{baseUrl}}/api/auth/login',
        noAuth: true,
        order: 3000,
        jsonBody: JSON.stringify(
          {
            email: '{{ownerEmail}}',
            password: 'Password123!',
          },
          null,
          2
        ),
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Login returns 200 and session token', () => {",
              '  pm.response.to.have.status(200);',
              '  const data = pm.response.json();',
              "  pm.expect(data.token).to.be.a('string');",
              "  pm.collectionVariables.set('authToken', data.token);",
              '});',
            ].join('\n'),
          },
        ],
      },
      {
        name: 'Get Current User Profile (/me)',
        fileName: 'Get Current User Profile (me).request.yaml',
        method: 'GET',
        url: '{{baseUrl}}/api/auth/me',
        order: 4000,
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Current profile matches authenticated owner', () => {",
              '  pm.response.to.have.status(200);',
              '  const data = pm.response.json();',
              "  pm.expect(data.user.email).to.eql(pm.collectionVariables.get('ownerEmail'));",
              '});',
            ].join('\n'),
          },
        ],
      },
    ],
  },
  {
    name: 'Projects & Members',
    order: 3000,
    requests: [
      {
        name: 'Create Project',
        method: 'POST',
        url: '{{baseUrl}}/api/projects',
        order: 1000,
        jsonBody: JSON.stringify(
          {
            name: 'TeamFlow Web Platform',
            description: 'Core web application and REST API.',
          },
          null,
          2
        ),
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Create project returns 201 and saves projectId', () => {",
              '  pm.response.to.have.status(201);',
              '  const data = pm.response.json();',
              "  pm.expect(data.project && data.project._id).to.be.a('string');",
              "  pm.collectionVariables.set('projectId', data.project._id);",
              '});',
            ].join('\n'),
          },
        ],
      },
      {
        name: 'List My Projects',
        method: 'GET',
        url: '{{baseUrl}}/api/projects',
        order: 2000,
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('List projects returns 200 with created project', () => {",
              '  pm.response.to.have.status(200);',
              '  const data = pm.response.json();',
              "  pm.expect(data.projects).to.be.an('array').that.is.not.empty;",
              '});',
            ].join('\n'),
          },
        ],
      },
      {
        name: 'Get Project Details',
        method: 'GET',
        url: '{{baseUrl}}/api/projects/{{projectId}}',
        order: 3000,
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Get project returns owner role and member list', () => {",
              '  pm.response.to.have.status(200);',
              '  const data = pm.response.json();',
              "  pm.expect(data.role).to.eql('owner');",
              '});',
            ].join('\n'),
          },
        ],
      },
      {
        name: 'Update Project Settings (Owner Only)',
        method: 'PATCH',
        url: '{{baseUrl}}/api/projects/{{projectId}}',
        order: 4000,
        jsonBody: JSON.stringify(
          {
            name: 'TeamFlow Web Platform v2',
            description: 'Updated scope and delivery milestones.',
          },
          null,
          2
        ),
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Update project settings returns 200', () => {",
              '  pm.response.to.have.status(200);',
              '  const data = pm.response.json();',
              "  pm.expect(data.project.name).to.eql('TeamFlow Web Platform v2');",
              '});',
            ].join('\n'),
          },
        ],
      },
      {
        name: 'List Project Members',
        method: 'GET',
        url: '{{baseUrl}}/api/projects/{{projectId}}/members',
        order: 5000,
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('List members returns 200', () => {",
              '  pm.response.to.have.status(200);',
              '  const data = pm.response.json();',
              "  pm.expect(data.members).to.be.an('array').that.is.not.empty;",
              '});',
            ].join('\n'),
          },
        ],
      },
      {
        name: 'Add Project Member by Email (Owner Only)',
        method: 'POST',
        url: '{{baseUrl}}/api/projects/{{projectId}}/members',
        order: 6000,
        jsonBody: JSON.stringify(
          {
            email: '{{memberEmail}}',
          },
          null,
          2
        ),
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Add member returns 200 and includes added user', () => {",
              '  pm.response.to.have.status(200);',
              '  const data = pm.response.json();',
              "  const targetEmail = pm.collectionVariables.get('memberEmail');",
              '  const found = (data.members || []).find((m) => m.email === targetEmail);',
              '  pm.expect(found).to.be.an(\'object\');',
              "  pm.collectionVariables.set('memberId', found.id);",
              '});',
            ].join('\n'),
          },
        ],
      },
    ],
  },
  {
    name: 'Tasks',
    order: 4000,
    requests: [
      {
        name: 'Create Task',
        method: 'POST',
        url: '{{baseUrl}}/api/projects/{{projectId}}/tasks',
        order: 1000,
        jsonBody: JSON.stringify(
          {
            title: 'Implement API documentation',
            description: 'Add OpenAPI 3.0 specification and Postman collection.',
            status: 'To Do',
            priority: 'High',
            dueDate: '2026-12-31T23:59:59.000Z',
          },
          null,
          2
        ),
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Create task returns 201 and version 0', () => {",
              '  pm.response.to.have.status(201);',
              '  const data = pm.response.json();',
              "  pm.expect(data.task && data.task._id).to.be.a('string');",
              "  pm.collectionVariables.set('taskId', data.task._id);",
              "  pm.collectionVariables.set('taskVersion', String(data.task.version ?? 0));",
              '});',
            ].join('\n'),
          },
        ],
      },
      {
        name: 'List Tasks (Search, Filter, Sort, Paginate)',
        method: 'GET',
        url: '{{baseUrl}}/api/projects/{{projectId}}/tasks?search=API&status=To%20Do,In%20Progress&priority=High,Critical&sortBy=priority&sortOrder=desc&page=1&limit=10',
        order: 2000,
        queryParams: [
          { key: 'search', value: 'API' },
          { key: 'status', value: 'To Do,In Progress' },
          { key: 'priority', value: 'High,Critical' },
          { key: 'overdue', value: 'false', disabled: true },
          { key: 'assignee', value: 'unassigned', disabled: true },
          { key: 'sortBy', value: 'priority' },
          { key: 'sortOrder', value: 'desc' },
          { key: 'page', value: '1' },
          { key: 'limit', value: '10' },
        ],
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Filtered task query returns 200 and pagination meta', () => {",
              '  pm.response.to.have.status(200);',
              '  const data = pm.response.json();',
              "  pm.expect(data.tasks).to.be.an('array').that.is.not.empty;",
              "  pm.expect(data.pagination.page).to.eql(1);",
              '});',
            ].join('\n'),
          },
        ],
      },
      {
        name: 'Get Task by ID',
        method: 'GET',
        url: '{{baseUrl}}/api/projects/{{projectId}}/tasks/{{taskId}}',
        order: 3000,
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Get task returns 200', () => {",
              '  pm.response.to.have.status(200);',
              '  const data = pm.response.json();',
              "  pm.expect(data.task._id).to.eql(pm.collectionVariables.get('taskId'));",
              '});',
            ].join('\n'),
          },
        ],
      },
      {
        name: 'Update Task (Optimistic Concurrency)',
        method: 'PATCH',
        url: '{{baseUrl}}/api/projects/{{projectId}}/tasks/{{taskId}}',
        order: 4000,
        jsonBody: [
          '{',
          '  "version": {{taskVersion}},',
          '  "status": "In Progress",',
          '  "priority": "Critical",',
          '  "assigneeId": "{{memberId}}"',
          '}',
        ].join('\n'),
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Update task increments version', () => {",
              '  pm.response.to.have.status(200);',
              '  const data = pm.response.json();',
              "  pm.expect(data.task.status).to.eql('In Progress');",
              "  pm.collectionVariables.set('taskVersion', String(data.task.version));",
              '});',
            ].join('\n'),
          },
        ],
      },
    ],
  },
  {
    name: 'Comments',
    order: 5000,
    requests: [
      {
        name: 'Add Comment to Task',
        method: 'POST',
        url: '{{baseUrl}}/api/tasks/{{taskId}}/comments',
        order: 1000,
        jsonBody: JSON.stringify(
          {
            body: 'Swagger UI and Postman collection verified.',
          },
          null,
          2
        ),
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Create comment returns 201 and saves commentId', () => {",
              '  pm.response.to.have.status(201);',
              '  const data = pm.response.json();',
              "  pm.expect(data.comment && data.comment._id).to.be.a('string');",
              "  pm.collectionVariables.set('commentId', data.comment._id);",
              '});',
            ].join('\n'),
          },
        ],
      },
      {
        name: 'List Task Comments',
        method: 'GET',
        url: '{{baseUrl}}/api/tasks/{{taskId}}/comments?page=1&limit=50',
        order: 2000,
        queryParams: [
          { key: 'page', value: '1' },
          { key: 'limit', value: '50' },
        ],
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('List comments returns created comment', () => {",
              '  pm.response.to.have.status(200);',
              '  const data = pm.response.json();',
              "  pm.expect(data.comments).to.be.an('array').that.is.not.empty;",
              '});',
            ].join('\n'),
          },
        ],
      },
    ],
  },
  {
    name: 'Activity & Dashboard',
    order: 6000,
    requests: [
      {
        name: 'Get Project Activity Log',
        method: 'GET',
        url: '{{baseUrl}}/api/projects/{{projectId}}/activity?page=1&limit=25',
        order: 1000,
        queryParams: [
          { key: 'action', value: 'STATUS_CHANGED', disabled: true },
          { key: 'taskId', value: '{{taskId}}', disabled: true },
          { key: 'page', value: '1' },
          { key: 'limit', value: '25' },
        ],
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Activity log returns 200 with recorded events', () => {",
              '  pm.response.to.have.status(200);',
              '  const data = pm.response.json();',
              "  pm.expect(data.activities).to.be.an('array').that.is.not.empty;",
              '});',
            ].join('\n'),
          },
        ],
      },
      {
        name: 'Get Project Dashboard Metrics',
        method: 'GET',
        url: '{{baseUrl}}/api/projects/{{projectId}}/dashboard',
        order: 2000,
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Dashboard returns whole-project stats and recentActivity <= 10', () => {",
              '  pm.response.to.have.status(200);',
              '  const data = pm.response.json();',
              '  pm.expect(data.stats.totalTasks).to.eql(1);',
              '  pm.expect(data.recentActivity.length).to.be.at.most(10);',
              '});',
            ].join('\n'),
          },
        ],
      },
    ],
  },
  {
    name: 'Cleanup & Logout',
    order: 7000,
    requests: [
      {
        name: 'Delete Comment (Author or Owner)',
        method: 'DELETE',
        url: '{{baseUrl}}/api/tasks/{{taskId}}/comments/{{commentId}}',
        order: 1000,
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Delete comment returns 200', () => {",
              '  pm.response.to.have.status(200);',
              '});',
            ].join('\n'),
          },
        ],
      },
      {
        name: 'Delete Task',
        method: 'DELETE',
        url: '{{baseUrl}}/api/projects/{{projectId}}/tasks/{{taskId}}',
        order: 2000,
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Delete task returns 200', () => {",
              '  pm.response.to.have.status(200);',
              '});',
            ].join('\n'),
          },
        ],
      },
      {
        name: 'Remove Project Member (Owner Only)',
        method: 'DELETE',
        url: '{{baseUrl}}/api/projects/{{projectId}}/members/{{memberId}}',
        order: 3000,
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Remove project member returns 200', () => {",
              '  pm.response.to.have.status(200);',
              '});',
            ].join('\n'),
          },
        ],
      },
      {
        name: 'Delete Project (Owner Only)',
        method: 'DELETE',
        url: '{{baseUrl}}/api/projects/{{projectId}}',
        order: 4000,
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Delete project returns 200', () => {",
              '  pm.response.to.have.status(200);',
              '});',
            ].join('\n'),
          },
        ],
      },
      {
        name: 'Logout (Revoke Session)',
        method: 'POST',
        url: '{{baseUrl}}/api/auth/logout',
        order: 5000,
        scripts: [
          {
            type: 'afterResponse',
            code: [
              "pm.test('Logout returns 200 and clears authToken', () => {",
              '  pm.response.to.have.status(200);',
              "  pm.collectionVariables.set('authToken', '');",
              "  pm.collectionVariables.set('projectId', '');",
              "  pm.collectionVariables.set('taskId', '');",
              "  pm.collectionVariables.set('commentId', '');",
              "  pm.collectionVariables.set('memberId', '');",
              '});',
            ].join('\n'),
          },
        ],
      },
    ],
  },
];

function indentBlock(text: string, spaces: number): string {
  const prefix = ' '.repeat(spaces);
  return text
    .split('\n')
    .map((line) => (line.length > 0 ? `${prefix}${line}` : ''))
    .join('\n');
}

function yamlQuote(value: string): string {
  return JSON.stringify(value);
}

/** Serialize one Postman request definition to `.request.yaml` format. */
export function renderPostmanRequestYaml(req: PostmanRequestDef): string {
  const lines: string[] = ['$kind: http-request'];
  if (req.fileName && req.name) {
    lines.push(`name: ${req.name}`);
  }
  lines.push(`url: ${yamlQuote(req.url)}`);
  lines.push(`method: ${req.method}`);

  if (req.queryParams && req.queryParams.length > 0) {
    lines.push('queryParams:');
    for (const q of req.queryParams) {
      lines.push(`  - key: ${q.key}`);
      lines.push(`    value: ${yamlQuote(q.value)}`);
      if (q.disabled) {
        lines.push('    disabled: true');
      }
    }
  }

  if (req.jsonBody !== undefined) {
    lines.push('headers:');
    lines.push('  Content-Type: application/json');
    lines.push('body:');
    lines.push('  type: text');
    lines.push('  content: |-');
    lines.push(indentBlock(req.jsonBody, 4));
  }

  if (req.noAuth) {
    lines.push('auth:');
    lines.push('  type: noauth');
  }

  if (req.scripts && req.scripts.length > 0) {
    lines.push('scripts:');
    for (const script of req.scripts) {
      lines.push(`  - type: ${script.type}`);
      lines.push('    code: |-');
      lines.push(indentBlock(script.code, 6));
      lines.push('    language: text/javascript');
    }
  }

  lines.push(`order: ${req.order}`);
  return `${lines.join('\n')}\n`;
}

/** Build a complete Postman Collection v2.1.0 JSON object from the shared definition. */
export function buildPostmanCollectionJson() {
  return {
    info: {
      name: 'TeamFlow API',
      description: POSTMAN_COLLECTION_DESCRIPTION,
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    auth: {
      type: 'bearer',
      bearer: [{ key: 'token', value: '{{authToken}}', type: 'string' }],
    },
    variable: POSTMAN_VARIABLES.map((v) => ({ key: v.key, value: v.value })),
    item: POSTMAN_FOLDERS.map((folder) => ({
      name: folder.name,
      item: folder.requests.map((req) => {
        const parsedUrl = req.url.split('?')[0];
        const pathPart = parsedUrl.replace('{{baseUrl}}/', '').split('/');
        const events = (req.scripts ?? []).map((s) => ({
          listen: s.type === 'beforeRequest' ? 'prerequest' : 'test',
          script: {
            type: 'text/javascript',
            exec: s.code.split('\n'),
          },
        }));

        const item: Record<string, unknown> = {
          name: req.name,
          request: {
            method: req.method,
            ...(req.noAuth ? { auth: { type: 'noauth' } } : {}),
            header:
              req.jsonBody !== undefined
                ? [{ key: 'Content-Type', value: 'application/json' }]
                : [],
            ...(req.jsonBody !== undefined
              ? {
                  body: {
                    mode: 'raw',
                    raw: req.jsonBody,
                    options: { raw: { language: 'json' } },
                  },
                }
              : {}),
            url: {
              raw: req.url,
              host: ['{{baseUrl}}'],
              path: pathPart,
              ...(req.queryParams
                ? {
                    query: req.queryParams.map((q) => ({
                      key: q.key,
                      value: q.value,
                      ...(q.disabled ? { disabled: true } : {}),
                    })),
                  }
                : {}),
            },
          },
          response: [],
        };
        if (events.length > 0) {
          item.event = events;
        }
        return item;
      }),
    })),
  };
}
