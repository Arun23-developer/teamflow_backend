import { ACTIVITY_ACTIONS } from '../models/ActivityLog.js';
import { TASK_PRIORITIES, TASK_STATUSES } from '../models/Task.js';

/** OpenAPI 3.0.3 specification covering all TeamFlow REST API endpoints. */
export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'TeamFlow API',
    version: '1.0.0',
    description:
      'Collaborative project and task management REST API featuring JWT authentication (httpOnly cookies and Bearer tokens), role-based access control (owner vs member), optimistic concurrency control (`version`), transactional activity logging, whole-project dashboard analytics, and login rate limiting.',
  },
  servers: [
    {
      url: '/',
      description: 'Current Origin (Direct or Proxied)',
    },
    {
      url: 'http://localhost:5000',
      description: 'Local Express Backend',
    },
    {
      url: 'http://localhost:3000',
      description: 'Next.js Frontend Proxy',
    },
  ],
  tags: [
    { name: 'System', description: 'Health check and API documentation endpoints' },
    { name: 'Authentication', description: 'Registration, login, session profile, and logout' },
    { name: 'Projects', description: 'Project lifecycle, settings, and team membership management' },
    { name: 'Tasks', description: 'Task CRUD, search, filtering, sorting, pagination, and optimistic concurrency' },
    { name: 'Comments', description: 'Task discussion comments' },
    { name: 'Activity & Dashboard', description: 'Audit history and whole-project metrics' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'JWT returned by /api/auth/register or /api/auth/login',
      },
      cookieAuth: {
        type: 'apiKey',
        in: 'cookie',
        name: 'token',
        description: 'httpOnly session cookie set by /api/auth/register and /api/auth/login',
      },
    },
    schemas: {
      ErrorDetail: {
        type: 'object',
        required: ['code', 'message'],
        properties: {
          code: { type: 'string', example: 'VALIDATION_ERROR' },
          message: { type: 'string', example: 'Valid email is required' },
        },
      },
      ErrorResponse: {
        type: 'object',
        required: ['error'],
        properties: {
          error: { $ref: '#/components/schemas/ErrorDetail' },
        },
      },
      PublicUser: {
        type: 'object',
        required: ['id', 'name', 'email'],
        properties: {
          id: { type: 'string', example: '6759a0c8a91c4e0012345678' },
          name: { type: 'string', example: 'Alice Chen' },
          email: { type: 'string', format: 'email', example: 'alice@teamflow.dev' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      UserSummary: {
        type: 'object',
        properties: {
          _id: { type: 'string', example: '6759a0c8a91c4e0012345678' },
          name: { type: 'string', example: 'Alice Chen' },
          email: { type: 'string', format: 'email', example: 'alice@teamflow.dev' },
        },
      },
      RegisterRequest: {
        type: 'object',
        required: ['name', 'email', 'password'],
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 80, example: 'Alice Chen' },
          email: { type: 'string', format: 'email', maxLength: 254, example: 'alice@teamflow.dev' },
          password: {
            type: 'string',
            minLength: 8,
            maxLength: 128,
            description: 'Minimum 8 characters including letters, numbers, and symbols',
            example: 'Password123!',
          },
        },
      },
      LoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email', maxLength: 254, example: 'alice@teamflow.dev' },
          password: { type: 'string', minLength: 1, maxLength: 128, example: 'Password123!' },
        },
      },
      AuthResponse: {
        type: 'object',
        required: ['user', 'token'],
        properties: {
          user: { $ref: '#/components/schemas/PublicUser' },
          token: { type: 'string', description: 'Signed HS256 JWT valid for 7 days' },
        },
      },
      ProjectRole: {
        type: 'string',
        enum: ['owner', 'member'],
      },
      ProjectMember: {
        type: 'object',
        properties: {
          userId: {
            oneOf: [{ type: 'string' }, { $ref: '#/components/schemas/UserSummary' }],
          },
          role: { $ref: '#/components/schemas/ProjectRole' },
          joinedAt: { type: 'string', format: 'date-time' },
        },
      },
      ProjectMemberProfile: {
        type: 'object',
        required: ['id', 'role', 'name', 'email'],
        properties: {
          id: { type: 'string' },
          role: { $ref: '#/components/schemas/ProjectRole' },
          name: { type: 'string' },
          email: { type: 'string', format: 'email' },
        },
      },
      Project: {
        type: 'object',
        properties: {
          _id: { type: 'string' },
          name: { type: 'string', example: 'TeamFlow Web Platform' },
          description: { type: 'string', example: 'Core web application and REST API.' },
          ownerId: {
            oneOf: [{ type: 'string' }, { $ref: '#/components/schemas/UserSummary' }],
          },
          members: {
            type: 'array',
            items: { $ref: '#/components/schemas/ProjectMember' },
          },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      CreateProjectRequest: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 100, example: 'API Migration' },
          description: { type: 'string', maxLength: 1000, nullable: true, example: 'Scope and delivery milestones' },
        },
      },
      UpdateProjectRequest: {
        type: 'object',
        description: 'At least one field (name or description) must be provided.',
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 100 },
          description: { type: 'string', maxLength: 1000, nullable: true },
        },
      },
      AddMemberRequest: {
        type: 'object',
        required: ['email'],
        properties: {
          email: { type: 'string', format: 'email', example: 'bob@teamflow.dev' },
        },
      },
      TaskStatus: {
        type: 'string',
        enum: [...TASK_STATUSES],
      },
      TaskPriority: {
        type: 'string',
        enum: [...TASK_PRIORITIES],
      },
      Task: {
        type: 'object',
        properties: {
          _id: { type: 'string' },
          projectId: { type: 'string' },
          title: { type: 'string', example: 'Implement RBAC middleware' },
          description: { type: 'string' },
          status: { $ref: '#/components/schemas/TaskStatus' },
          priority: { $ref: '#/components/schemas/TaskPriority' },
          assigneeId: {
            nullable: true,
            oneOf: [{ type: 'string' }, { $ref: '#/components/schemas/UserSummary' }],
          },
          dueDate: { type: 'string', format: 'date-time', nullable: true },
          createdBy: {
            oneOf: [{ type: 'string' }, { $ref: '#/components/schemas/UserSummary' }],
          },
          version: { type: 'integer', example: 0 },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      CreateTaskRequest: {
        type: 'object',
        required: ['title'],
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 150, example: 'Implement API validation' },
          description: { type: 'string', maxLength: 5000, nullable: true },
          status: { $ref: '#/components/schemas/TaskStatus' },
          priority: { $ref: '#/components/schemas/TaskPriority' },
          assigneeId: {
            type: 'string',
            nullable: true,
            description: 'Project owner only; current project member ObjectId, empty string, or null',
          },
          dueDate: {
            type: 'string',
            format: 'date-time',
            nullable: true,
            description: 'ISO date/time string, empty string, or null',
          },
        },
      },
      UpdateTaskRequest: {
        type: 'object',
        required: ['version'],
        properties: {
          version: {
            type: 'integer',
            minimum: 0,
            description: 'Current task version for optimistic concurrency control',
            example: 0,
          },
          title: { type: 'string', minLength: 1, maxLength: 150 },
          description: { type: 'string', maxLength: 5000, nullable: true },
          status: { $ref: '#/components/schemas/TaskStatus' },
          priority: { $ref: '#/components/schemas/TaskPriority' },
          assigneeId: {
            type: 'string',
            nullable: true,
            description: 'Project owner only when assigning/reassigning; empty string or null unassigns',
          },
          dueDate: {
            type: 'string',
            format: 'date-time',
            nullable: true,
            description: 'ISO date/time string, empty string, or null',
          },
        },
      },
      PaginationMeta: {
        type: 'object',
        properties: {
          total: { type: 'integer' },
          page: { type: 'integer' },
          limit: { type: 'integer' },
          totalPages: { type: 'integer' },
        },
      },
      Comment: {
        type: 'object',
        properties: {
          _id: { type: 'string' },
          taskId: { type: 'string' },
          projectId: { type: 'string' },
          authorId: {
            oneOf: [{ type: 'string' }, { $ref: '#/components/schemas/UserSummary' }],
          },
          body: { type: 'string', example: 'Verified edge cases in integration tests.' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      CreateCommentRequest: {
        type: 'object',
        description: 'Provide `body` (or `content` alias) with non-empty comment text.',
        properties: {
          body: { type: 'string', minLength: 1, maxLength: 2000 },
          content: { type: 'string', minLength: 1, maxLength: 2000 },
        },
      },
      ActivityAction: {
        type: 'string',
        enum: [...ACTIVITY_ACTIONS],
      },
      ActivityLog: {
        type: 'object',
        properties: {
          _id: { type: 'string' },
          projectId: { type: 'string' },
          actorId: {
            oneOf: [{ type: 'string' }, { $ref: '#/components/schemas/UserSummary' }],
          },
          action: { $ref: '#/components/schemas/ActivityAction' },
          taskId: {
            nullable: true,
            type: 'object',
            properties: {
              _id: { type: 'string' },
              title: { type: 'string' },
              status: { $ref: '#/components/schemas/TaskStatus' },
            },
          },
          taskTitleSnapshot: { type: 'string', nullable: true },
          previousValue: { nullable: true },
          newValue: { nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      ProjectDashboardResponse: {
        type: 'object',
        properties: {
          project: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              memberCount: { type: 'integer' },
            },
          },
          stats: {
            type: 'object',
            properties: {
              totalTasks: { type: 'integer' },
              completedTasks: { type: 'integer' },
              overdueTasks: { type: 'integer' },
              unassignedTasks: { type: 'integer' },
              assignedToMeCount: { type: 'integer' },
              completionRate: { type: 'number' },
              byStatus: {
                type: 'object',
                additionalProperties: { type: 'integer' },
              },
              byPriority: {
                type: 'object',
                additionalProperties: { type: 'integer' },
              },
              byAssignee: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    userId: { type: 'string', nullable: true },
                    name: { type: 'string' },
                    email: { type: 'string', nullable: true },
                    total: { type: 'integer' },
                    completed: { type: 'integer' },
                    overdue: { type: 'integer' },
                  },
                },
              },
            },
          },
          assignedToMeTasks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                _id: { type: 'string' },
                title: { type: 'string' },
                status: { $ref: '#/components/schemas/TaskStatus' },
                priority: { $ref: '#/components/schemas/TaskPriority' },
                dueDate: { type: 'string', format: 'date-time', nullable: true },
                version: { type: 'integer' },
              },
            },
          },
          recentActivity: {
            type: 'array',
            maxItems: 10,
            items: { $ref: '#/components/schemas/ActivityLog' },
          },
        },
      },
    },
    parameters: {
      ProjectIdParam: {
        name: 'projectId',
        in: 'path',
        required: true,
        schema: { type: 'string' },
        description: 'MongoDB ObjectId of the project',
      },
      MemberIdParam: {
        name: 'memberId',
        in: 'path',
        required: true,
        schema: { type: 'string' },
        description: 'MongoDB ObjectId of the member user',
      },
      TaskIdParam: {
        name: 'taskId',
        in: 'path',
        required: true,
        schema: { type: 'string' },
        description: 'MongoDB ObjectId of the task',
      },
      CommentIdParam: {
        name: 'commentId',
        in: 'path',
        required: true,
        schema: { type: 'string' },
        description: 'MongoDB ObjectId of the comment',
      },
    },
    responses: {
      ValidationError: {
        description: 'Invalid request input or malformed ObjectId',
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ErrorResponse' },
          },
        },
      },
      Unauthorized: {
        description: 'Missing, invalid, expired, or revoked authentication session',
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ErrorResponse' },
          },
        },
      },
      Forbidden: {
        description: 'User lacks project membership or owner permissions for this action',
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ErrorResponse' },
          },
        },
      },
      NotFound: {
        description: 'Requested resource does not exist',
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ErrorResponse' },
          },
        },
      },
      ConflictError: {
        description: 'Conflict (optimistic concurrency version mismatch or duplicate resource)',
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ErrorResponse' },
          },
        },
      },
      RateLimited: {
        description: 'Too many authentication attempts within the active rate-limit window',
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ErrorResponse' },
          },
        },
      },
    },
  },
  paths: {
    '/': {
      get: {
        tags: ['System'],
        summary: 'API index',
        responses: {
          '200': {
            description: 'Service metadata and documentation links',
          },
        },
      },
    },
    '/api/health': {
      get: {
        tags: ['System'],
        summary: 'Health check',
        responses: {
          '200': {
            description: 'API service is up',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { message: { type: 'string', example: 'TeamFlow API is running' } },
                },
              },
            },
          },
        },
      },
    },
    '/api/docs.json': {
      get: {
        tags: ['System'],
        summary: 'Download OpenAPI 3.0 JSON specification',
        responses: {
          '200': { description: 'OpenAPI specification JSON' },
        },
      },
    },
    '/api/auth/register': {
      post: {
        tags: ['Authentication'],
        summary: 'Register a new user',
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/RegisterRequest' } },
          },
        },
        responses: {
          '201': {
            description: 'User created and session cookie + JWT issued',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/AuthResponse' } },
            },
          },
          '400': { $ref: '#/components/responses/ValidationError' },
          '409': { $ref: '#/components/responses/ConflictError' },
          '429': { $ref: '#/components/responses/RateLimited' },
        },
      },
    },
    '/api/auth/login': {
      post: {
        tags: ['Authentication'],
        summary: 'Authenticate with email and password (rate-limited)',
        description: 'Allows up to 5 failed attempts per 15-minute window (`skipSuccessfulRequests: true`).',
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/LoginRequest' } },
          },
        },
        responses: {
          '200': {
            description: 'Authenticated successfully; sets httpOnly `token` cookie and returns JWT',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/AuthResponse' } },
            },
          },
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '429': { $ref: '#/components/responses/RateLimited' },
        },
      },
    },
    '/api/auth/me': {
      get: {
        tags: ['Authentication'],
        summary: 'Get current authenticated user profile',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Current user profile',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { user: { $ref: '#/components/schemas/PublicUser' } },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
        },
      },
    },
    '/api/auth/logout': {
      post: {
        tags: ['Authentication'],
        summary: 'Invalidate current session and clear auth cookie',
        description: 'Increments `tokenVersion` in MongoDB so replayed cookies and Bearer tokens are rejected.',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Session revoked and cookie cleared',
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
        },
      },
    },
    '/api/projects': {
      get: {
        tags: ['Projects'],
        summary: 'List projects where current user is a member',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        responses: {
          '200': {
            description: 'List of accessible projects',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    projects: { type: 'array', items: { $ref: '#/components/schemas/Project' } },
                  },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
        },
      },
      post: {
        tags: ['Projects'],
        summary: 'Create a project (creator becomes owner)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/CreateProjectRequest' } },
          },
        },
        responses: {
          '201': {
            description: 'Project created',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { project: { $ref: '#/components/schemas/Project' } },
                },
              },
            },
          },
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
        },
      },
    },
    '/api/projects/{projectId}': {
      get: {
        tags: ['Projects'],
        summary: 'Get project details and member profiles (members only)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/ProjectIdParam' }],
        responses: {
          '200': {
            description: 'Project details, current role, and member profiles',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    project: { $ref: '#/components/schemas/Project' },
                    role: { $ref: '#/components/schemas/ProjectRole' },
                    members: {
                      type: 'array',
                      items: { $ref: '#/components/schemas/ProjectMemberProfile' },
                    },
                  },
                },
              },
            },
          },
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      patch: {
        tags: ['Projects'],
        summary: 'Update project settings (owner only)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/ProjectIdParam' }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/UpdateProjectRequest' } },
          },
        },
        responses: {
          '200': {
            description: 'Updated project',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { project: { $ref: '#/components/schemas/Project' } },
                },
              },
            },
          },
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      delete: {
        tags: ['Projects'],
        summary: 'Delete project and related tasks, comments, and activity logs (owner only)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/ProjectIdParam' }],
        responses: {
          '200': { description: 'Project deleted' },
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/api/projects/{projectId}/members': {
      get: {
        tags: ['Projects'],
        summary: 'List project members (members only)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/ProjectIdParam' }],
        responses: {
          '200': {
            description: 'Project member profiles',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    members: {
                      type: 'array',
                      items: { $ref: '#/components/schemas/ProjectMemberProfile' },
                    },
                  },
                },
              },
            },
          },
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      post: {
        tags: ['Projects'],
        summary: 'Add an existing registered user by email (owner only)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/ProjectIdParam' }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/AddMemberRequest' } },
          },
        },
        responses: {
          '200': {
            description: 'Member added and MEMBER_ADDED logged',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    project: { $ref: '#/components/schemas/Project' },
                    members: {
                      type: 'array',
                      items: { $ref: '#/components/schemas/ProjectMemberProfile' },
                    },
                  },
                },
              },
            },
          },
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/ConflictError' },
        },
      },
    },
    '/api/projects/{projectId}/members/{memberId}': {
      delete: {
        tags: ['Projects'],
        summary: 'Remove a project member, unassign their tasks, and preserve history (owner only)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/ProjectIdParam' },
          { $ref: '#/components/parameters/MemberIdParam' },
        ],
        responses: {
          '200': { description: 'Member removed and task assignments cleared' },
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/api/projects/{projectId}/tasks': {
      get: {
        tags: ['Tasks'],
        summary: 'List project tasks with search, combined filters, sorting, and pagination',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/ProjectIdParam' },
          { name: 'search', in: 'query', schema: { type: 'string' }, description: 'Case-insensitive title search' },
          {
            name: 'status',
            in: 'query',
            schema: { type: 'string' },
            description: 'Comma-separated statuses: Backlog, To Do, In Progress, Done',
          },
          {
            name: 'priority',
            in: 'query',
            schema: { type: 'string' },
            description: 'Comma-separated priorities: Low, Medium, High, Critical',
          },
          {
            name: 'assignee',
            in: 'query',
            schema: { type: 'string' },
            description: 'User ObjectId or `unassigned`',
          },
          {
            name: 'overdue',
            in: 'query',
            schema: { type: 'string', enum: ['true', 'false'] },
            description: 'Set `true` for overdue tasks (`dueDate < now` & status != Done) or `false` for non-overdue tasks',
          },
          {
            name: 'sortBy',
            in: 'query',
            schema: { type: 'string', enum: ['createdAt', 'priority', 'dueDate'], default: 'createdAt' },
          },
          {
            name: 'sortOrder',
            in: 'query',
            schema: { type: 'string', enum: ['asc', 'desc'], default: 'desc' },
          },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 10 } },
        ],
        responses: {
          '200': {
            description: 'Paginated tasks list',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    tasks: { type: 'array', items: { $ref: '#/components/schemas/Task' } },
                    pagination: { $ref: '#/components/schemas/PaginationMeta' },
                  },
                },
              },
            },
          },
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      post: {
        tags: ['Tasks'],
        summary: 'Create a task (transactional with TASK_CREATED activity)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/ProjectIdParam' }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/CreateTaskRequest' } },
          },
        },
        responses: {
          '201': {
            description: 'Created task',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { task: { $ref: '#/components/schemas/Task' } },
                },
              },
            },
          },
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/api/projects/{projectId}/tasks/{taskId}': {
      get: {
        tags: ['Tasks'],
        summary: 'Get a single task inside the project',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/ProjectIdParam' },
          { $ref: '#/components/parameters/TaskIdParam' },
        ],
        responses: {
          '200': {
            description: 'Task details',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { task: { $ref: '#/components/schemas/Task' } },
                },
              },
            },
          },
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      patch: {
        tags: ['Tasks'],
        summary: 'Update a task with RBAC, optimistic concurrency (`version`), and activity logging',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/ProjectIdParam' },
          { $ref: '#/components/parameters/TaskIdParam' },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/UpdateTaskRequest' } },
          },
        },
        responses: {
          '200': {
            description: 'Updated task (version incremented)',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { task: { $ref: '#/components/schemas/Task' } },
                },
              },
            },
          },
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/ConflictError' },
        },
      },
      delete: {
        tags: ['Tasks'],
        summary: 'Delete a task and its comments (owner or creator only)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/ProjectIdParam' },
          { $ref: '#/components/parameters/TaskIdParam' },
        ],
        responses: {
          '200': { description: 'Task deleted' },
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/api/tasks/{taskId}/comments': {
      get: {
        tags: ['Comments'],
        summary: 'List comments on a task (project members only)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/TaskIdParam' },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
        ],
        responses: {
          '200': {
            description: 'Paginated comments list',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    comments: { type: 'array', items: { $ref: '#/components/schemas/Comment' } },
                    pagination: { $ref: '#/components/schemas/PaginationMeta' },
                  },
                },
              },
            },
          },
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      post: {
        tags: ['Comments'],
        summary: 'Add a comment to a task (project members only)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/TaskIdParam' }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/CreateCommentRequest' } },
          },
        },
        responses: {
          '201': {
            description: 'Created comment',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { comment: { $ref: '#/components/schemas/Comment' } },
                },
              },
            },
          },
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/api/tasks/{taskId}/comments/{commentId}': {
      delete: {
        tags: ['Comments'],
        summary: 'Delete a comment (author or project owner only)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/TaskIdParam' },
          { $ref: '#/components/parameters/CommentIdParam' },
        ],
        responses: {
          '200': { description: 'Comment deleted' },
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/api/projects/{projectId}/activity': {
      get: {
        tags: ['Activity & Dashboard'],
        summary: 'List project activity log entries (members only)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/ProjectIdParam' },
          {
            name: 'action',
            in: 'query',
            schema: { $ref: '#/components/schemas/ActivityAction' },
          },
          { name: 'taskId', in: 'query', schema: { type: 'string' } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
        ],
        responses: {
          '200': {
            description: 'Paginated project activity log',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    activities: { type: 'array', items: { $ref: '#/components/schemas/ActivityLog' } },
                    pagination: { $ref: '#/components/schemas/PaginationMeta' },
                  },
                },
              },
            },
          },
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/api/projects/{projectId}/dashboard': {
      get: {
        tags: ['Activity & Dashboard'],
        summary: 'Get whole-project dashboard metrics and 10 most recent activities',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/ProjectIdParam' }],
        responses: {
          '200': {
            description: 'Whole-project task stats, assigned-to-me tasks, and 10 latest activities',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ProjectDashboardResponse' },
              },
            },
          },
          '400': { $ref: '#/components/responses/ValidationError' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
  },
} as const;
