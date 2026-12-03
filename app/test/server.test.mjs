import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { appConfig, createServer } from '../src/server.mjs';
import { getTaskMetadata, resetMetadataCache } from '../src/metadata.mjs';

let server;
let base;

before(async () => {
  server = createServer(appConfig({ APP_VERSION: 'v2' }));
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

test('GET /health responde 200 ok', async () => {
  const res = await fetch(`${base}/health`);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'ok');
});

test('GET /api/info devuelve versión, color y metadatos locales', async () => {
  const res = await fetch(`${base}/api/info`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.version, 'v2');
  assert.equal(body.color, '#16a34a');
  assert.equal(body.launchType, 'LOCAL');
  assert.ok(body.hostname);
});

test('GET / devuelve HTML con la versión', async () => {
  const res = await fetch(`${base}/`);
  assert.match(res.headers.get('content-type'), /text\/html/);
  assert.match(await res.text(), /<h1 id="ver">v2<\/h1>/);
});

test('ruta desconocida → 404', async () => {
  const res = await fetch(`${base}/nope`);
  assert.equal(res.status, 404);
});

test('appConfig usa valores por defecto', () => {
  const cfg = appConfig({});
  assert.deepEqual(cfg, { port: 8080, version: 'v1', color: '#2563eb', message: 'Hola desde Amazon ECS' });
});

test('getTaskMetadata lee el endpoint v4 de ECS', async () => {
  const fake = http.createServer((req, res) => {
    assert.equal(req.url, '/v4/abc/task');
    res.end(JSON.stringify({
      Cluster: 'arn:aws:ecs:us-east-2:111122223333:cluster/ecs-demo',
      TaskARN: 'arn:aws:ecs:us-east-2:111122223333:task/ecs-demo/0123456789abcdef',
      Family: 'ecs-demo-app',
      Revision: '3',
      LaunchType: 'FARGATE',
      AvailabilityZone: 'us-east-2a',
    }));
  });
  await new Promise((resolve) => fake.listen(0, resolve));
  try {
    resetMetadataCache();
    const meta = await getTaskMetadata({ ECS_CONTAINER_METADATA_URI_V4: `http://127.0.0.1:${fake.address().port}/v4/abc` });
    assert.equal(meta.taskId, '0123456789abcdef');
    assert.equal(meta.cluster, 'ecs-demo');
    assert.equal(meta.launchType, 'FARGATE');
    assert.equal(meta.availabilityZone, 'us-east-2a');
  } finally {
    resetMetadataCache();
    fake.close();
  }
});
