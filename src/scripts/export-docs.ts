import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { openApiSpec } from '../docs/openapi.js';
import {
  POSTMAN_COLLECTION_DESCRIPTION,
  POSTMAN_FOLDERS,
  POSTMAN_VARIABLES,
  buildPostmanCollectionJson,
  renderPostmanRequestYaml,
} from '../docs/postman.js';

const rootDir = resolve(__dirname, '../..');

const openApiOutputPath = resolve(rootDir, 'docs/openapi.json');
mkdirSync(dirname(openApiOutputPath), { recursive: true });
writeFileSync(openApiOutputPath, `${JSON.stringify(openApiSpec, null, 2)}\n`, 'utf8');

const postmanJsonPath = resolve(rootDir, 'docs/TeamFlow.postman_collection.json');
writeFileSync(postmanJsonPath, `${JSON.stringify(buildPostmanCollectionJson(), null, 2)}\n`, 'utf8');

const postmanYamlRoot = resolve(rootDir, 'docs/TeamFlow API');
for (const folder of POSTMAN_FOLDERS) {
  const folderPath = resolve(postmanYamlRoot, folder.name);
  const resourcesDir = resolve(folderPath, '.resources');
  rmSync(folderPath, { recursive: true, force: true });
  mkdirSync(resourcesDir, { recursive: true });
  writeFileSync(
    resolve(resourcesDir, 'definition.yaml'),
    `$kind: collection\norder: ${folder.order}\n`,
    'utf8'
  );
  for (const req of folder.requests) {
    const fileName = req.fileName ?? `${req.name.replace(/\//g, '-')}.request.yaml`;
    writeFileSync(resolve(folderPath, fileName), renderPostmanRequestYaml(req), 'utf8');
  }
}

const rootDefinitionLines = [
  '$kind: collection',
  `description: ${POSTMAN_COLLECTION_DESCRIPTION}`,
  'variables:',
  ...POSTMAN_VARIABLES.map((v) => `  ${v.key}: ${JSON.stringify(v.value)}`),
  'auth:',
  '  - id: f801771c-54fb-4aca-8905-d9a68901c38a',
  '    type: bearer',
  '    name: bearer auth',
  '    credentials:',
  '      token: "{{authToken}}"',
];
mkdirSync(resolve(postmanYamlRoot, '.resources'), { recursive: true });
writeFileSync(
  resolve(postmanYamlRoot, '.resources/definition.yaml'),
  `${rootDefinitionLines.join('\n')}\n`,
  'utf8'
);

console.log(`Exported OpenAPI spec to ${openApiOutputPath}`);
console.log(`Exported Postman Collection v2.1 to ${postmanJsonPath}`);
console.log(`Synced multi-file Postman collection to ${postmanYamlRoot}`);
