import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';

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
      readFileSync(resolve(process.cwd(), 'docs/openapi.json'), 'utf8')
    ) as Record<string, unknown>;
    expect(specRes.body).toEqual(staticSpec);
  });

  it('serves interactive Swagger UI at /api/docs/', async () => {
    const uiRes = await request(app).get('/api/docs/');
    expect(uiRes.status).toBe(200);
    expect(uiRes.headers['content-type']).toContain('text/html');
    expect(uiRes.text).toContain('TeamFlow API Documentation');
    expect(uiRes.text).toContain('swagger-ui');
    expect(uiRes.headers['content-security-policy']).toBeUndefined();
  });

  it('provides a valid Postman v2.1 collection with no committed token secrets', () => {
    const collection = JSON.parse(
      readFileSync(resolve(process.cwd(), 'docs/TeamFlow.postman_collection.json'), 'utf8')
    ) as {
      info: { name: string; schema: string };
      variable: Array<{ key: string; value: string }>;
      item: Array<{ name: string; item: Array<{ name: string; request: unknown }> }>;
    };

    expect(collection.info.name).toBe('TeamFlow API');
    expect(collection.info.schema).toBe(
      'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'
    );

    const authTokenVar = collection.variable.find((v) => v.key === 'authToken');
    expect(authTokenVar?.value).toBe('');

    const folderNames = collection.item.map((f) => f.name);
    expect(folderNames).toEqual([
      'System & Docs',
      'Authentication',
      'Projects & Members',
      'Tasks',
      'Comments',
      'Activity & Dashboard',
    ]);

    const totalRequests = collection.item.reduce((sum, folder) => sum + folder.item.length, 0);
    expect(totalRequests).toBeGreaterThanOrEqual(20);
  });
});
