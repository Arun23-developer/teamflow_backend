# TeamFlow Backend (`teamflow_backend`)

Express + TypeScript + MongoDB (Mongoose) REST API for TeamFlow.

## Environment Setup

Copy `.env.example` to `.env` and provide your MongoDB connection strings and a strong random `JWT_SECRET`:

- `MONGO_URI`: Primary MongoDB replica-set connection string (required for MongoDB multi-document transactions).
- `MONGO_URI_TEST`: Dedicated, isolated MongoDB replica-set database used exclusively by `tests/integration.test.ts` (for example `/teamflow_test`). Integration tests refuse to run if `MONGO_URI_TEST` is missing or resolves to the same database as `MONGO_URI`.
- `JWT_SECRET`: Signing secret for `HS256` session JWTs (never commit `.env`).
- `CLIENT_URL`: Frontend origin allowed by CORS (defaults to `http://localhost:3000`).
- `TRUST_PROXY`: Optional Express proxy setting (`loopback`, `true`, `false`, hop count such as `1`, or IP/CIDR; defaults to `loopback`).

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

## Swagger & API Documentation URLs

Start the backend (`npm run dev`), then open or query any of the URLs below:

| Resource | URL |
| :--- | :--- |
| **Interactive Swagger UI (Backend)** | [http://localhost:5000/api/docs](http://localhost:5000/api/docs) |
| **Interactive Swagger UI (Frontend Proxy)** | [http://localhost:3000/api/docs](http://localhost:3000/api/docs) |
| **OpenAPI 3.0.3 Spec JSON (Live)** | [http://localhost:5000/api/docs.json](http://localhost:5000/api/docs.json) |
| **OpenAPI 3.0.3 Spec JSON (Frontend Proxy)** | [http://localhost:3000/api/docs.json](http://localhost:3000/api/docs.json) |
| **API Index** | [http://localhost:5000/](http://localhost:5000/) |
| **Health Check** | [http://localhost:5000/api/health](http://localhost:5000/api/health) |

- **Static OpenAPI Spec**: [docs/openapi.json](docs/openapi.json) (regenerated alongside Postman artifacts via `npm run docs:export`)
- **Swagger Auth Note**: Execute `POST /api/auth/login` (or `/api/auth/register`) in Swagger UI to authenticate via `httpOnly` cookie automatically (`withCredentials: true`), or copy the `token` from the response into the **Authorize (`bearerAuth`)** dialog.
- **Postman Collection**: Both [docs/TeamFlow.postman_collection.json](docs/TeamFlow.postman_collection.json) (v2.1 single-file import) and [`docs/TeamFlow API`](docs/TeamFlow%20API) (multi-file YAML collection with environment template in [`postman/environments/New Environment.environment.yaml`](postman/environments/New%20Environment.environment.yaml)) are kept in sync by `npm run docs:export`. Sequential runs register unique CI test accounts, execute CRUD/search/dashboard requests with `pm.test` assertions, and finish with `Cleanup & Logout`.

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

## CI / Postman Automation

- **GitHub Actions**: [`.github/workflows/postman-api-tests.yml`](.github/workflows/postman-api-tests.yml) installs dependencies, runs `typecheck`/`build`/`test:unit`, starts `dist/server.js` (using repository secrets `MONGO_URI` and `JWT_SECRET` when provided, or automatically launching an isolated ephemeral MongoDB replica set and ephemeral `JWT_SECRET` when omitted), installs Postman CLI on `windows-latest`, logs in when `${{ secrets.POSTMAN_API_KEY }}` is set, runs `docs/TeamFlow API` against `postman/environments/New Environment.environment.yaml`, and stops the server and ephemeral database afterward.
