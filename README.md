# TeamFlow Backend (`teamflow_backend`)

Express + TypeScript + MongoDB (Mongoose) REST API for TeamFlow.

## Environment Setup

Copy `.env.example` to `.env` and provide your MongoDB connection strings and a strong random `JWT_SECRET`:

- `MONGO_URI`: Primary MongoDB connection string.
- `MONGO_URI_TEST`: Dedicated, isolated MongoDB replica-set database used exclusively by `tests/integration.test.ts` (for example `/teamflow_test`). Integration tests refuse to run if `MONGO_URI_TEST` is missing or resolves to the same database as `MONGO_URI`.
- `JWT_SECRET`: Signing secret for `HS256` session JWTs (never commit `.env`).
- `CLIENT_URL`: Frontend origin allowed by CORS (defaults to `http://localhost:3000`).

## Scripts

```bash
npm run dev              # Start development server with tsx watch
npm run typecheck        # Run tsc --noEmit
npm run build            # Compile TypeScript to dist/
npm run docs:export      # Export OpenAPI 3.0.3 JSON to docs/openapi.json
npm run seed             # Seed 5 users, 2 projects, 30 tasks, comments, and activity logs
npm test                 # Run all Vitest backend suites (unit + isolated DB integration)
npm run test:unit        # Run offline auth, project/RBAC, docs, and seed unit suites
npm run test:integration # Run MongoDB replica-set integration suite against MONGO_URI_TEST
```

## API Documentation (Swagger / OpenAPI & Postman)

- **Interactive Swagger UI**: `http://localhost:5000/api/docs` (also proxied via Next.js at `http://localhost:3000/api/docs`)
- **Live OpenAPI 3.0.3 JSON**: `GET http://localhost:5000/api/docs.json`
- **Static OpenAPI Spec**: [docs/openapi.json](docs/openapi.json) (regenerated via `npm run docs:export`)
- **Postman Collection (v2.1)**: Import [docs/TeamFlow.postman_collection.json](docs/TeamFlow.postman_collection.json) into Postman. Auth requests automatically save `authToken`, `projectId`, `memberId`, `taskId`, `taskVersion`, and `commentId` collection variables for sequential execution.

## Seed Data & Demo Credentials

Run the idempotent seed script against `MONGO_URI`:

```bash
npm --prefix teamflow_backend run seed
```

This resets and populates **5 users**, **2 projects with distinct memberships**, **30 tasks** spanning `Backlog` (8), `To Do` (8), `In Progress` (7), and `Done` (7), **6 comments**, and **60 chronological activity logs**.

| Name | Email | Password | `TeamFlow Web Platform` (16 tasks) | `Mobile Companion App` (14 tasks) |
| :--- | :--- | :--- | :--- | :--- |
| Alice Chen | `alice@teamflow.dev` | `Password123!` | **Owner** | Member |
| Bob Patel | `bob@teamflow.dev` | `Password123!` | Member | **Owner** |
| Carol Diaz | `carol@teamflow.dev` | `Password123!` | Member | Member |
| David Kim | `david@teamflow.dev` | `Password123!` | Member | *Not a member* |
| Eva Brooks | `eva@teamflow.dev` | `Password123!` | *Not a member* | Member |

## Running the Full Test Suite (Backend + Frontend)

From the workspace root (`TeamFlow/`):

- **Bash / zsh / PowerShell 7+:**
  ```bash
  npm --prefix teamflow_backend test && npm --prefix teamflow test
  ```
- **Windows PowerShell 5.1:**
  ```powershell
  npm --prefix teamflow_backend test; if ($?) { npm --prefix teamflow test }
  ```
