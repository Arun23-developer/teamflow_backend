import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { z } from 'zod';
import { app } from '../src/app.js';

const ROOT_DIR = resolve(__dirname, '..');

const EXPECTED_FOLDERS = [
  'System & Docs',
  'Authentication',
  'Projects & Members',
  'Tasks',
  'Comments',
  'Activity & Dashboard',
  'Cleanup & Logout',
];

const postmanCollectionSchema = z.object({
  info: z.object({
    name: z.string(),
    schema: z.string(),
  }),
  variable: z.array(
    z.object({
      key: z.string(),
      value: z.string(),
    })
  ),
  item: z.array(
    z.object({
      name: z.string(),
      item: z.array(
        z.object({
          name: z.string(),
          request: z.unknown(),
        })
      ),
    })
  ),
});

const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/;

function collectFilesRecursively(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursively(fullPath));
    } else {
      results.push(fullPath);
    }
  }
  return results;
}

describe('API Documentation & Postman Collection', () => {
  it('serves API index links and OpenAPI 3.0.3 JSON matching docs/openapi.json', async () => {
    const indexRes = await request(app).get('/');
    expect(indexRes.status).toBe(200);
    expect(indexRes.body.docs).toBe('/api/docs');
    expect(indexRes.body.openApiSpec).toBe('/api/docs.json');

    const specRes = await request(app).get('/api/docs.json');
    expect(specRes.status).toBe(200);
    expect(specRes.body.openapi).toBe('3.0.3');
    expect(specRes.body.info.title).toBe('TeamFlow API');
    expect(specRes.body.servers[0]?.url).toBe('/');
    expect(specRes.body.paths['/api/auth/test']).toBeUndefined();

    const expectedPaths = [
      '/api/health',
      '/api/auth/register',
      '/api/auth/login',
      '/api/auth/me',
      '/api/auth/logout',
      '/api/projects',
      '/api/projects/{projectId}',
      '/api/projects/{projectId}/members',
      '/api/projects/{projectId}/members/{memberId}',
      '/api/projects/{projectId}/tasks',
      '/api/projects/{projectId}/tasks/{taskId}',
      '/api/tasks/{taskId}/comments',
      '/api/tasks/{taskId}/comments/{commentId}',
      '/api/projects/{projectId}/activity',
      '/api/projects/{projectId}/dashboard',
    ];
    for (const p of expectedPaths) {
      expect(specRes.body.paths[p]).toBeDefined();
    }

    const staticSpec = JSON.parse(
      readFileSync(resolve(ROOT_DIR, 'docs/openapi.json'), 'utf8')
    ) as Record<string, unknown>;
    expect(specRes.body).toEqual(staticSpec);
  });

  it('serves interactive Swagger UI at /api/docs/ with scoped CSP and returns 404 on unknown subpaths or methods', async () => {
    const redirectRes = await request(app).get('/api/docs');
    expect(redirectRes.status).toBe(301);
    expect(redirectRes.headers.location).toBe('/api/docs/');

    const uiRes = await request(app).get('/api/docs/');
    expect(uiRes.status).toBe(200);
    expect(uiRes.headers['content-type']).toContain('text/html');
    expect(uiRes.text).toContain('TeamFlow API Documentation');
    expect(uiRes.text).toContain('swagger-ui');
    expect(uiRes.headers['content-security-policy']).toContain("script-src 'self'");

    const badSubpath = await request(app).get('/api/docs/nonexistent');
    expect(badSubpath.status).toBe(404);
    expect(badSubpath.body.error.code).toBe('NOT_FOUND');

    const badMethod = await request(app).post('/api/docs/nonexistent');
    expect(badMethod.status).toBe(404);
    expect(badMethod.body.error.code).toBe('NOT_FOUND');
  });

  it('provides synced Postman JSON and multi-file YAML collections with ordered execution, tests, and no secrets', () => {
    const jsonPath = resolve(ROOT_DIR, 'docs/TeamFlow.postman_collection.json');
    const yamlDir = resolve(ROOT_DIR, 'docs/TeamFlow API');
    const filesToScanForTokens: string[] = [];

    expect(existsSync(jsonPath)).toBe(true);
    const rawJson = readFileSync(jsonPath, 'utf8');
    const parsed = postmanCollectionSchema.safeParse(JSON.parse(rawJson));
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    const collection = parsed.data;
    expect(collection.info.name).toBe('TeamFlow API');
    expect(collection.info.schema).toBe(
      'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'
    );

    const authTokenVar = collection.variable.find((v) => v.key === 'authToken');
    expect(authTokenVar?.value).toBe('');

    const folderNames = collection.item.map((f) => f.name);
    expect(folderNames).toEqual(EXPECTED_FOLDERS);

    const totalRequests = collection.item.reduce((sum, folder) => sum + folder.item.length, 0);
    expect(totalRequests).toBeGreaterThanOrEqual(20);
    filesToScanForTokens.push(rawJson);

    // Ensure Logout & Cleanup occur after functional endpoints in sequential runs
    expect(folderNames.indexOf('Authentication')).toBeLessThan(
      folderNames.indexOf('Projects & Members')
    );
    expect(folderNames.indexOf('Activity & Dashboard')).toBeLessThan(
      folderNames.indexOf('Cleanup & Logout')
    );

    expect(existsSync(yamlDir)).toBe(true);
    const definitionRaw = readFileSync(resolve(yamlDir, '.resources/definition.yaml'), 'utf8');
    expect(definitionRaw).toMatch(/^\$kind:\s*collection\b/m);
    expect(definitionRaw).toMatch(/^\s*authToken:\s*""\s*$/m);

    const yamlFolders = readdirSync(yamlDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => d.name);
    expect(yamlFolders).toEqual(expect.arrayContaining(EXPECTED_FOLDERS));

    const allYamlFiles = collectFilesRecursively(yamlDir);
    const requestFiles = allYamlFiles.filter((f) => f.endsWith('.request.yaml'));
    expect(requestFiles.length).toBe(totalRequests);

    const commentsListYaml = readFileSync(
      resolve(yamlDir, 'Comments/List Task Comments.request.yaml'),
      'utf8'
    );
    expect(commentsListYaml).toMatch(/queryParams:\s*\r?\n\s*- key:\s*page/);

    for (const file of requestFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content).toContain('pm.test(');
      filesToScanForTokens.push(content);
    }

    const envDir = resolve(ROOT_DIR, 'postman/environments');
    const envFiles = collectFilesRecursively(envDir);
    expect(envFiles.some((f) => /-\d+\.environment\.yaml$/i.test(f))).toBe(false);
    for (const envFile of envFiles) {
      const envContent = readFileSync(envFile, 'utf8');
      filesToScanForTokens.push(envContent);
      expect(envContent).not.toMatch(/^\s*-\s*key:\s*[|>]/m);
      expect(envContent).not.toMatch(
        /(?:JWT_SECRET|MONGO_URI|MONGO_URI_TEST|MONGODB_PASSWORD)\s*=\s*\S+/
      );
      expect(envContent).not.toMatch(
        /key:\s*(?:JWT_SECRET|MONGO_URI|MONGO_URI_TEST|MONGODB_PASSWORD)\s*\r?\n\s*value:\s*(?!''|""|$)\S+/
      );
    }

    for (const content of filesToScanForTokens) {
      expect(content).not.toMatch(JWT_PATTERN);
    }

    const workflowPath = resolve(ROOT_DIR, '.github/workflows/postman-api-tests.yml');
    expect(existsSync(workflowPath)).toBe(true);
    const workflowRaw = readFileSync(workflowPath, 'utf8');
    expect(workflowRaw).toContain('name: Automated API tests using Postman CLI');
    expect(workflowRaw).toContain('postman login --with-api-key ${{ secrets.POSTMAN_API_KEY }}');
    expect(workflowRaw).toContain(
      'postman collection run "${{ github.workspace }}/docs/TeamFlow API" -e "postman/environments/New Environment.environment.yaml"'
    );
    expect(workflowRaw).not.toMatch(JWT_PATTERN);
  });
});
