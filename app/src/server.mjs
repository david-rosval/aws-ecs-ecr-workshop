// ecs-demo-app: servidor HTTP mínimo (sin dependencias) para la demo de ECR + ECS.
//   GET /          → página que muestra qué tarea respondió (se refresca sola)
//   GET /api/info  → JSON con versión, color, launch type, task id, AZ, hostname
//   GET /health    → 200 "ok" (503 mientras se apaga): lo usan el health check del contenedor y el del ALB
import http from 'node:http';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { getTaskMetadata } from './metadata.mjs';

const COLORS = { v1: '#2563eb', v2: '#16a34a', v3: '#d97706' };

export function appConfig(env = process.env) {
  const version = env.APP_VERSION || 'v1';
  return {
    port: Number(env.PORT) || 8080,
    version,
    color: env.APP_COLOR || COLORS[version] || '#6b7280',
    message: env.APP_MESSAGE || 'Hola desde Amazon ECS',
  };
}

const startedAt = new Date().toISOString();
let requests = 0;
let shuttingDown = false;

async function info(config) {
  const meta = await getTaskMetadata();
  return {
    version: config.version,
    color: config.color,
    message: config.message,
    launchType: meta.launchType,
    taskId: meta.taskId,
    cluster: meta.cluster,
    taskDefinition: meta.revision ? `${meta.family}:${meta.revision}` : null,
    availabilityZone: meta.availabilityZone,
    hostname: os.hostname(),
    arch: process.arch,
    node: process.version,
    startedAt,
    requests,
  };
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  const payload = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(payload);
}

export function createServer(config = appConfig()) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const t0 = performance.now();
    try {
      if (url.pathname === '/health') {
        return shuttingDown ? send(res, 503, 'shutting down', 'text/plain') : send(res, 200, 'ok', 'text/plain');
      }
      requests++;
      if (url.pathname === '/api/info') return send(res, 200, await info(config));
      if (url.pathname === '/') return send(res, 200, page(config), 'text/html; charset=utf-8');
      return send(res, 404, { error: 'not found' });
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: err.message }));
      return send(res, 500, { error: 'internal error' });
    } finally {
      if (url.pathname !== '/health') {
        console.log(JSON.stringify({ level: 'info', method: req.method, path: url.pathname, status: res.statusCode, ms: Math.round(performance.now() - t0) }));
      }
    }
  });
}

function page({ version, color }) {
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ecs-demo-app ${version}</title>
<style>
  body{margin:0;font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;display:grid;place-items:center;min-height:100vh}
  .card{background:${color};color:#fff;border-radius:20px;padding:32px 40px;min-width:420px;box-shadow:0 20px 50px #0008}
  h1{margin:0 0 4px;font-size:44px} .sub{opacity:.85;margin:0 0 20px}
  dl{display:grid;grid-template-columns:auto 1fr;gap:6px 16px;margin:0;font-size:18px} dt{opacity:.75} dd{margin:0;font-family:ui-monospace,monospace}
  #hist{margin-top:24px;font-size:14px;color:#94a3b8;max-width:640px}
  #hist span{display:inline-block;padding:2px 8px;margin:2px;border-radius:8px;color:#fff;font-family:ui-monospace,monospace}
</style></head>
<body><div>
  <div class="card" id="card">
    <h1 id="ver">${version}</h1><p class="sub" id="msg"></p>
    <dl>
      <dt>Launch type</dt><dd id="lt"></dd>
      <dt>Task ID</dt><dd id="task"></dd>
      <dt>Task def</dt><dd id="td"></dd>
      <dt>AZ</dt><dd id="az"></dd>
      <dt>Hostname</dt><dd id="host"></dd>
      <dt>Arquitectura</dt><dd id="arch"></dd>
    </dl>
  </div>
  <div id="hist">Últimas respuestas (cada petición puede caer en otra tarea): <div id="chips"></div></div>
</div>
<script>
  const $ = (id) => document.getElementById(id);
  const chips = [];
  async function tick() {
    try {
      const r = await fetch('/api/info', { cache: 'no-store' });
      const i = await r.json();
      $('card').style.background = i.color; $('ver').textContent = i.version; $('msg').textContent = i.message;
      $('lt').textContent = i.launchType; $('task').textContent = i.taskId.slice(0, 12);
      $('td').textContent = i.taskDefinition ?? '-'; $('az').textContent = i.availabilityZone;
      $('host').textContent = i.hostname; $('arch').textContent = i.arch;
      chips.unshift('<span style="background:' + i.color + '">' + i.version + ' · ' + i.taskId.slice(0, 6) + '</span>');
      $('chips').innerHTML = chips.slice(0, 24).join('');
    } catch (e) { /* durante un deploy alguna petición puede fallar: seguimos */ }
  }
  tick(); setInterval(tick, 1500);
</script>
</body></html>`;
}

// Arranque solo si se ejecuta directamente (no al importarlo desde los tests).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = appConfig();
  const server = createServer(config);
  server.listen(config.port, () => {
    console.log(JSON.stringify({ level: 'info', msg: 'listening', port: config.port, version: config.version }));
  });

  // ECS envía SIGTERM al parar una tarea (deploy, scale-in) y SIGKILL tras stopTimeout (30 s por defecto).
  // Dejamos de aceptar conexiones y salimos limpio: así el rolling deploy no corta peticiones.
  process.on('SIGTERM', () => {
    shuttingDown = true;
    console.log(JSON.stringify({ level: 'info', msg: 'SIGTERM recibido, cerrando' }));
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
