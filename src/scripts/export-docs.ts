import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { openApiSpec } from '../docs/openapi.js';

const outputPath = resolve(process.cwd(), 'docs/openapi.json');
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(openApiSpec, null, 2)}\n`, 'utf8');
console.log(`Exported OpenAPI spec to ${outputPath}`);
