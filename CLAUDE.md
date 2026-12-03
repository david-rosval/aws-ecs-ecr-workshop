# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Qué es este repo

Material de un **workshop de Amazon ECR + Amazon ECS (Fargate y EC2)**. Los asistentes lo siguen paso a paso desde el `README.md` (en español, con alternativas para Windows), así que el código debe ser didáctico y el README debe estar sincronizado con cualquier cambio de comandos, recursos o estructura.

- `app/`: app Node.js 24 **sin dependencias** (`node:http`). `src/server.mjs` sirve `/`, `/api/info` y `/health`; `src/metadata.mjs` lee el Task Metadata Endpoint v4 (`ECS_CONTAINER_METADATA_URI_V4`). `Dockerfile` con base de ECR Public, `ARG APP_VERSION` (v1 azul, v2 verde).
- `ecs/`: `taskdef-fargate.json` (awsvpc, 256/512), `taskdef-ec2.json` (bridge, `hostPort: 0`), `ecr-lifecycle-policy.json`. Usan los marcadores `<ACCOUNT_ID>` y `<REGION>`.

## Reglas obligatorias

- **Todo comando `aws` lleva `--profile <perfil> --region <región>`.** El perfil es personal (usuario IAM propio de cada persona). El perfil y los datos de la cuenta de quien trabaja en el repo están en `CLAUDE.local.md` (no versionado). Si no existe, pregunta qué perfil usar antes de ejecutar comandos contra AWS.
- **Nunca escribir un nombre de perfil, número de cuenta o ID de recurso real en archivos versionados.** En el README se usan `TU_PERFIL`, `TU_CUENTA`, `TU_VPC`, `SG_ALB`, etc.
- **Región por defecto `us-east-2`.** Las *project accounts* (plan Free) tienen SCPs de AWS: solo la región asignada, sin Spot, sin `ec2:CreateFleet`, sin `iam:*Provider*`.
- **Plan Free: solo tipos de instancia `free-tier-eligible`** (`t3.micro` en el workshop). `--dry-run` no detecta el bloqueo; falla al lanzar.
- **Imágenes: `docker build --platform linux/amd64 --provenance=false`.** Sin `--provenance=false` ECR recibe un image index con attestations y el *scan on push* no se ejecuta.
- **Recursos pequeños y baratos**: Fargate 256/512, `t3.micro`, VPC por defecto con IP pública (sin NAT Gateway), logs con retención de 1 día. Cualquier recurso nuevo debe aparecer en la sección *Limpieza* del README.
- Los nombres de capacity provider no pueden empezar por `ecs`, `aws` ni `fargate`.

## Comandos

```bash
cd app && npm test                                   # node:test, sin dependencias
docker build --platform linux/amd64 --provenance=false -t ecs-demo-app:v1 app
docker run --rm -p 8080:8080 ecs-demo-app:v1         # http://localhost:8080
```

## Detalles no obvios

- `APP_VERSION` se hornea en la imagen (`--build-arg`) para que v1 → v2 sea un cambio de **imagen** (rolling deploy visible por color), no solo de variable de entorno.
- El health check del contenedor usa `wget` (incluido en busybox de alpine); la imagen no tiene `curl`.
- `server.mjs` solo arranca el servidor si se ejecuta directamente (los tests importan `createServer`). En `SIGTERM` `/health` responde 503 y el servidor cierra.
- La caché de metadatos se resetea con `resetMetadataCache()` (solo tests).
- Express Mode por defecto usa 1 vCPU / 2 GB: en el README siempre se pasa `--cpu 256 --memory 512`.
