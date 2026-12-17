# AI Usage

## 1. AI Tools Used

I used Gemini and GitHub Copilot sparingly as secondary assistants for boilerplate ideas, targeted debugging, and initial documentation formatting. Core architecture, business logic, RBAC enforcement, MongoDB transaction design, API endpoints, and UI state handling were written and maintained manually, with AI limited to small, reviewable suggestions.

## 2. How AI Helped

- Helped convert existing JavaScript code to TypeScript using Gemini for syntax migration while keeping type definitions and runtime logic manually reviewed.
- Suggested an initial folder structure layout for separating `teamflow` and `teamflow_backend`.
- Provided starter examples for backend unit/integration tests and the Playwright `e2e/create-task.spec.ts` outline.
- Helped narrow down targeted module resolution, MongoDB Atlas connection/transaction, and GitHub Actions troubleshooting issues.
- Assisted with drafting initial Mermaid diagram syntax, OpenAPI/Postman scaffolds, and concise Git commit messages.

## 3. How I Checked the Results

Because AI was only consulted for isolated snippets and troubleshooting hints rather than whole features, every small suggestion was reviewed line by line against the codebase and verified independently before keeping it:

1. **Compiler, Linter, and Static Checks:**
   - Verified the JavaScript-to-TypeScript conversion, `NodeNext` `.js` relative import specifiers (`teamflow_backend/tsconfig.json`), Express `Request` module augmentation (`teamflow_backend/src/types/express.d.ts`), and `strict: true` types with `npm --prefix teamflow_backend run typecheck` (`tsc --noEmit`) and `npm --prefix teamflow_backend run build` (`tsc`).
   - Verified frontend rules with `npm --prefix teamflow run lint` (`eslint`) and TypeScript checks (`teamflow/tsconfig.json`).

2. **Backend Security, RBAC, and Transaction Rollback Unit Tests (`npm --prefix teamflow_backend run test:unit`):**
   - Verified `17` tests across `tests/auth.test.ts` (`6`), `tests/projects.test.ts` (`7`), `tests/docs.test.ts` (`3`), and `tests/seed.test.ts` (`1`).
   - Explicitly checked cookie flags (`httpOnly`, `SameSite=Lax`, `Path=/`), `bcryptjs` hashing, `tokenVersion` revocation across cookie and Bearer tokens, `loginLimiter` (`skipSuccessfulRequests: true`), `409 Conflict` detection, and transaction rollbacks when `ActivityLog.create` fails (`session.withTransaction`).

3. **Isolated Test-Database Integration Verification (`npm --prefix teamflow_backend run test:integration`):**
   - Verified `tests/integration.test.ts` (`13` tests) strictly guards `MONGO_URI_TEST` against touching `MONGO_URI`, resets collections and rate limiters between cases, and validates real MongoDB transactions, cascades, member removal unassignment + `version` increments, and combined filter/sort/pagination queries.

4. **Frontend Unit, Proxy, and E2E Checks (`teamflow`):**
   - Ran `npm --prefix teamflow test` (`vitest run`) across `__tests__/api-proxy.test.ts` (`3`), `__tests__/auth-ui.test.tsx` (`13`), and `__tests__/projects-ui.test.tsx` (`7`) to verify `httpOnly` cookie passthrough and header stripping in `teamflow/src/app/api/[...path]/route.ts`, edge `proxy.ts` redirects, registration complexity/Confirm Password/toggle UI, owner vs. member controls, and `409` reload prompts.
   - Inspected `teamflow/e2e/create-task.spec.ts` locators against live UI DOM labels and `aria-label` attributes to ensure deterministic Playwright strict-mode execution.

5. **Docs Parity, Secret Scans, and CI Script Parsing:**
   - Verified `/api/docs.json` parity with `teamflow_backend/docs/openapi.json` (`docs:export` + `tests/docs.test.ts`) and confirmed zero leaked credentials across `docs/` and `postman/environments/`.
   - Parsed PowerShell blocks in `teamflow_backend/.github/workflows/postman-api-tests.yml` with `[System.Management.Automation.Language.Parser]::ParseInput` and cross-checked GitHub Actions step logs directly when diagnosing runner failures.

## 4. Suggestions I Changed

To keep AI involvement minimal and maintain full ownership of behavior, security, and edge cases, I rejected or rewrote incomplete suggestions whenever they conflicted with codebase requirements:

1. **Removed Unwanted UI Boilerplate and Separated `.env.example` Files:**
   - Stripped an unrequested `"Seeded Demo Accounts"` panel from `teamflow/src/components/AuthForm.tsx` (and verified its absence in `__tests__/auth-ui.test.tsx`) rather than exposing demo login credentials in the `/login` UI.
   - Untangled mixed `.env.example` suggestions so `teamflow/.env.example` contains only `API_URL` and `teamflow_backend/.env.example` isolates backend server, database, proxy, and JWT variables.

2. **Replaced Duplicate/Unsafe Postman Environment Output and Tightened Secret Guards:**
   - Deleted an unintended duplicate environment file (`New Environment-1.environment.yaml`) that introduced multiline `key: |` syntax and placed a `JWT_SECRET=...` string inside `key:`, leaving `teamflow_backend/postman/environments/New Environment.environment.yaml` clean with empty placeholders.
   - Hardened `teamflow_backend/tests/docs.test.ts` beyond the baseline regex so numbered duplicate environment files, multiline keys, and `KEY=...` strings inside `key:` fail tests automatically.

3. **Fixed Flawed GitHub Actions CI Snippets (`teamflow_backend/.github/workflows/postman-api-tests.yml`):**
   - Rejected generic CI steps that crashed immediately if `MONGO_URI`/`JWT_SECRET` secrets were unset or shut down the API server before Postman ran.
   - Rewrote the workflow to fall back to an ephemeral single-node `MongoMemoryReplSet` and masked CI `JWT_SECRET`, guard `postman login` with job-level `env.HAS_POSTMAN_API_KEY`, run `postman collection run` inside `Start API Server` while the process is active, and terminate both processes via `taskkill /PID ... /T /F`.

4. **Refined Validation Scope and Playwright Selectors Manually:**
   - Scoped password complexity (`8–128` chars with letters, numbers, and non-whitespace symbols) and `"Confirm Password"` checks strictly to registration (`teamflow_backend/src/routes/auth.routes.ts` and `AuthForm.tsx` `mode="register"`), keeping login uniform for `401` responses and `loginLimiter`.
   - Changed `page.getByLabel('Password')` in `teamflow/e2e/create-task.spec.ts` to `{ exact: true }` after adding `"Show password"` / `"Hide password"` toggles so Playwright strict mode never collides between `<label>Password</label>` and `<button aria-label="Show password">`.

5. **Replaced Basic Date, Sorting, and Update Snippets with Deterministic Logic:**
   - Implemented `isValidCalendarYmd` + UTC `23:59:59.999Z` normalization (`teamflow_backend/src/controllers/task.controller.ts`, `teamflow/src/components/workspaceHelpers.ts`) instead of raw `new Date(...)` parsing that overflows invalid calendar dates.
   - Implemented aggregation `$switch` priority ranking, null-last `dueDateNullRank` sorting, and atomic `{ _id, projectId, version }` compare-and-swap inside `session.withTransaction` so concurrent updates fail cleanly with `409 Conflict` without leaving orphaned `ActivityLog` records.
