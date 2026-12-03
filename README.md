# Workshop: Amazon ECR + Amazon ECS (Fargate y EC2)

Una app web mínima en **Node.js 24** se empaqueta en una imagen Docker, se publica en **Amazon ECR** y se despliega en
**Amazon ECS** de dos maneras: con **AWS Fargate** (sin servidores que administrar) y sobre **instancias EC2**
(tú pones las máquinas). Al final, un bonus con **ECS Express Mode** (un comando = servicio con HTTPS).

> ✅ **Probado de punta a punta en una cuenta del plan Free de AWS** (nueva capa gratuita, *project account* en `us-east-2`)
> el 2 de diciembre de 2026. Costo aproximado: **unos centavos de dólar** de créditos (ver [Costos](#2-costos-y-capa-gratuita)).

```
                     docker build / push
  Tu PC ───────────────────────────────────────▶ Amazon ECR  (repo ecs-demo-app: v1, v2)
                                                    │ pull (las tareas descargan la imagen)
                                                    ▼
  Navegador ──▶ ALB :80   ──▶ target group (ip)       ──▶ servicio web-fargate  (2 tareas Fargate, awsvpc)
            └─▶ ALB :8080 ──▶ target group (instance) ──▶ servicio web-ec2      (1 tarea, bridge, puerto dinámico)
                                                                                 └─ en una t3.micro (Auto Scaling group)
            cluster ECS "ecs-demo" con 2 capacity providers: FARGATE y el ASG de EC2
            logs de los contenedores ──▶ CloudWatch Logs (/ecs/ecs-demo-app)
```

La página de la app muestra **qué tarea respondió** (task id, AZ, launch type), su **versión** y un **color por versión**
(v1 azul, v2 verde). Así se ve el balanceo de carga, el *rolling deploy* y la diferencia entre Fargate y EC2.

## Índice

0. [Requisitos](#0-requisitos)
1. [Configurar la cuenta AWS](#1-configurar-la-cuenta-aws)
2. [Costos y capa gratuita](#2-costos-y-capa-gratuita)
3. [La app en local](#3-la-app-en-local)
4. [Lab 1 – Amazon ECR](#lab-1--amazon-ecr)
5. [Lab 2 – ECS con Fargate](#lab-2--ecs-con-fargate)
6. [Lab 3 – ECS sobre EC2](#lab-3--ecs-sobre-ec2)
7. [Bonus – ECS Express Mode](#bonus--ecs-express-mode)
8. [Limpieza (¡importante!)](#limpieza-importante)
9. [Windows: diferencias](#windows-diferencias)
10. [Troubleshooting](#troubleshooting)
11. [Recursos](#recursos)

> **Convención de este README.** Todos los comandos `aws` llevan `--profile TU_PERFIL --region us-east-2`.
> - **`TU_PERFIL`**: el perfil de AWS CLI de **tu usuario IAM** (ver [1.1](#11-usuario-iam-y-perfil-de-cli)).
> - **`TU_CUENTA`**: tu número de cuenta de 12 dígitos (sale en `aws sts get-caller-identity`).
> - **`us-east-2`**: cámbialo si tu cuenta tiene otra región asignada (ver [1.2](#12-tu-región)).
> - Los comandos de ECR y de los labs por consola están en **una sola línea** y funcionan igual en Bash y PowerShell.
>   Las secciones *"Equivalente en CLI"* usan variables de **Bash** (en Windows: Git Bash o WSL).

---

## 0. Requisitos

| Herramienta | Versión | Para qué |
|---|---|---|
| Docker (Desktop o Engine) | reciente (probado con 29.x) | Construir y probar la imagen |
| AWS CLI | v2 (≥ 2.32, necesaria para Express Mode) | Credenciales, ECR y comandos `aws` |
| Node.js | 24 LTS (opcional) | Correr la app y los tests sin Docker |
| Git | reciente | Clonar el repo |
| **Cuenta AWS + usuario IAM con perfil de CLI** | — | Ver [1.1](#11-usuario-iam-y-perfil-de-cli) |

```bash
# Clonar el repositorio del workshop
git clone https://github.com/david-rosval/aws-ecs-ecr-workshop.git
# Entrar a la carpeta del proyecto
cd aws-ecs-ecr-workshop
```

## 1. Configurar la cuenta AWS

### 1.1 Usuario IAM y perfil de CLI

**No uses el usuario root.** Crea un usuario IAM con la política `AdministratorAccess`, genera sus *access keys* y
regístralas como perfil:

```bash
# Registrar las access keys de tu usuario IAM en un perfil de la CLI
aws configure --profile TU_PERFIL
# Verificar el perfil: muestra tu número de cuenta y el ARN de tu usuario
aws sts get-caller-identity --profile TU_PERFIL
```

El paso a paso con capturas está en el workshop anterior:
[aws-sam-lambda-workshop › 1.1 Usuario IAM, access keys y perfil](https://github.com/david-rosval/aws-sam-lambda-workshop#11-usuario-iam-access-keys-y-perfil-requisito).

> Aunque tu usuario sea administrador, en las cuentas nuevas AWS aplica **políticas de organización (SCP)** que
> ninguna política IAM puede saltarse: región fija, sin Spot, sin proveedores OIDC, etc. Por eso algunos errores dicen
> `explicit deny in a service control policy`.

### 1.2 Tu región

Las cuentas creadas con la **nueva experiencia de alta** son *project accounts* con una región asignada según tu país:
`us-east-2` (América), `eu-north-1` (Europa/África/Medio Oriente) o `ap-southeast-2` (Asia-Pacífico).
Confírmala en [settings.aws.com](https://settings.aws.com) → **Project** → **Overview**.

### 1.3 Verifica tu plan y tus créditos

```bash
# Ver el plan de la cuenta (FREE/PAID), su estado y los créditos restantes
aws freetier get-account-plan-state --profile TU_PERFIL --region us-east-1
```

Debe mostrar `"accountPlanType": "FREE"`, `"accountPlanStatus": "ACTIVE"` y tus créditos restantes.

Tipos de instancia que el plan Free deja lanzar (los demás fallan con `not eligible for Free Tier`):

```bash
# Listar los tipos de instancia EC2 que el plan Free permite lanzar en tu región
aws ec2 describe-instance-types --filters Name=free-tier-eligible,Values=true --query "InstanceTypes[].InstanceType" --profile TU_PERFIL --region us-east-2
```

En `us-east-2` devuelve: `t3.micro`, `t3.small`, `t4g.micro`, `t4g.small`, `t8i.micro`, `t8i.small`, `t9g.micro`,
`t9g.small`, `c7i-flex.large` y `m7i-flex.large`. **En este workshop usamos `t3.micro`.**

## 2. Costos y capa gratuita

Desde el 15 de julio de 2025 las cuentas nuevas eligen entre el **plan Free** y el **plan Paid**:

- **Plan Free**: 100 USD de créditos al registrarte + hasta 100 USD más completando actividades (en la consola, widget
  *Explore AWS*). Dura **6 meses o hasta agotar los créditos**. No incluye Savings Plans, Reserved Instances ni algunas
  ofertas de Marketplace. Si se acaba, **la cuenta se cierra** (no te cobran) salvo que pases al plan Paid.
- 💡 Al lanzar la instancia EC2 del Lab 3 completas la actividad **"Launch an instance using EC2"** → **+20 USD**.

Todo lo que usa este workshop está permitido en el plan Free y se paga con créditos:

| Recurso | Precio aprox. (us-east) | En este workshop |
|---|---|---|
| ECS (orquestación) | **gratis** | — |
| ECR privado | 0,10 USD/GB-mes (500 MB/mes gratis el primer año) | ~60 MB |
| Fargate x86 | ~0,0405 USD/vCPU-h + ~0,0044 USD/GB-h | 2 tareas de 0,25 vCPU / 0,5 GB ≈ **0,025 USD/h** |
| EC2 t3.micro | ~0,0104 USD/h + disco EBS de 30 GB | ≈ **0,015 USD/h** |
| Application Load Balancer | 0,0225 USD/h + 0,008 USD/LCU-h | ≈ **0,03 USD/h** |
| IPv4 pública | 0,005 USD/h cada una | ALB (2-3) + tareas/instancia (3) ≈ **0,03 USD/h** |
| CloudWatch Logs | 0,50 USD/GB ingerido | KB |

**Todo el workshop encendido ≈ 0,10 USD por hora.** El peligro es **olvidarse de borrar**: un ALB olvidado cuesta
~17 USD al mes. Haz la [limpieza](#limpieza-importante) al terminar.

> Usamos la **VPC por defecto** (subredes públicas) y damos **IP pública** a las tareas para que descarguen la imagen
> de ECR **sin NAT Gateway** (un NAT costaría ~0,045 USD/h + datos). En producción las tareas van en subredes
> privadas con NAT o *VPC endpoints*.

## 3. La app en local

`app/` es un servidor HTTP **sin dependencias** (`node:http`):

| Ruta | Respuesta |
|---|---|
| `GET /` | Página que consulta `/api/info` cada 1,5 s y muestra qué tarea respondió |
| `GET /api/info` | JSON: `version`, `color`, `launchType`, `taskId`, `availabilityZone`, `hostname`, … |
| `GET /health` | `ok` (lo usan el health check del contenedor y el del ALB) |

Dentro de ECS lee el **Task Metadata Endpoint v4** (`$ECS_CONTAINER_METADATA_URI_V4`), que ECS inyecta en cada contenedor.
En local muestra `LOCAL`. Atiende `SIGTERM` (lo envía ECS al parar una tarea) para cerrar sin cortar peticiones.

```bash
# Entrar a la carpeta de la app
cd app
# Ejecutar los tests (node:test, sin dependencias)
npm test
# Volver a la raíz del repo
cd ..
# Construir la imagen v1 para x86_64 y sin attestations
docker build --platform linux/amd64 --provenance=false -t ecs-demo-app:v1 app
# Ejecutar el contenedor en local en el puerto 8080
docker run --rm -p 8080:8080 ecs-demo-app:v1
```

Abre http://localhost:8080 (Ctrl+C para parar).

> **¿Por qué `--platform linux/amd64`?** En una Mac con chip Apple (ARM) Docker construye `arm64` por defecto, y esa
> imagen no arranca en una tarea x86 (`exec format error`). Nuestras task definitions piden `X86_64`.
>
> **¿Por qué `--provenance=false`?** Docker ≥ 23 con BuildKit sube un *image index* con *attestations*. En ECR aparece
> como varias "imágenes" sin tag y **el escaneo al hacer push no se ejecuta** sobre el índice. Con
> `--provenance=false` se sube un único manifiesto y el escaneo funciona.

---

## Lab 1 – Amazon ECR

### 1.1 Crear el repositorio

```bash
# Crear el repositorio privado con escaneo al hacer push y tags inmutables
aws ecr create-repository --repository-name ecs-demo-app --image-scanning-configuration scanOnPush=true --image-tag-mutability IMMUTABLE --profile TU_PERFIL --region us-east-2
```

- `scanOnPush=true`: escaneo básico de vulnerabilidades (CVE) en cada push. Es gratis.
- `IMMUTABLE`: un tag (`v1`) **no se puede sobrescribir**. Lo que desplegaste ayer sigue siendo exactamente lo mismo hoy.

El URI del repo tiene esta forma: `TU_CUENTA.dkr.ecr.us-east-2.amazonaws.com/ecs-demo-app`.

### 1.2 Lifecycle policy (limpieza automática)

```bash
# Aplicar la lifecycle policy que limpia las imágenes antiguas
aws ecr put-lifecycle-policy --repository-name ecs-demo-app --lifecycle-policy-text file://ecs/ecr-lifecycle-policy.json --profile TU_PERFIL --region us-east-2
```

[`ecs/ecr-lifecycle-policy.json`](ecs/ecr-lifecycle-policy.json) borra las imágenes sin tag después de 1 día y conserva
solo las 5 más recientes. Sin esto el repo crece para siempre y pagas el almacenamiento.

### 1.3 Login, build y push

```bash
# Autenticar Docker contra tu registro de ECR (el token dura 12 h)
aws ecr get-login-password --profile TU_PERFIL --region us-east-2 | docker login --username AWS --password-stdin TU_CUENTA.dkr.ecr.us-east-2.amazonaws.com
# Construir la imagen v1 con el nombre completo del repositorio de ECR
docker build --platform linux/amd64 --provenance=false -t TU_CUENTA.dkr.ecr.us-east-2.amazonaws.com/ecs-demo-app:v1 app
# Subir v1 a ECR
docker push TU_CUENTA.dkr.ecr.us-east-2.amazonaws.com/ecs-demo-app:v1
# Construir v2 (la misma app con APP_VERSION=v2: color verde)
docker build --platform linux/amd64 --provenance=false --build-arg APP_VERSION=v2 -t TU_CUENTA.dkr.ecr.us-east-2.amazonaws.com/ecs-demo-app:v2 app
# Subir v2 a ECR (solo se suben las capas nuevas)
docker push TU_CUENTA.dkr.ecr.us-east-2.amazonaws.com/ecs-demo-app:v2
```

- El token de `get-login-password` dura **12 horas**.
- `v2` es la misma app con `APP_VERSION=v2` "horneado" en la imagen. Cambia el color a verde. La usamos en el Lab 2.
- Las capas compartidas no se vuelven a subir: el push de `v2` tarda segundos.

### 1.4 Ver las imágenes y el escaneo

```bash
# Listar las imágenes del repo con su tag, tamaño y fecha de push
aws ecr describe-images --repository-name ecs-demo-app --query "imageDetails[].[imageTags[0],imageSizeInBytes,imagePushedAt]" --output table --profile TU_PERFIL --region us-east-2
# Ver cuántas vulnerabilidades de cada severidad tiene v1
aws ecr describe-image-scan-findings --repository-name ecs-demo-app --image-id imageTag=v1 --query "imageScanFindings.findingSeverityCounts" --profile TU_PERFIL --region us-east-2
```

O en la consola: **ECR → Private registry → Repositories → ecs-demo-app → v1 → Vulnerabilities**.

> Al probarlo (dic-2026) la imagen base `node:24-alpine` tenía **1 CVE crítico y 10 altos** (zlib, openssl, busybox).
> Son paquetes del sistema operativo base, no de tu código. Para corregirlos: reconstruye con la base más reciente, añade
> `RUN apk upgrade --no-cache` o usa una imagen *distroless*. Para escaneo continuo, con dependencias de lenguaje y
> alertas, está el **escaneo mejorado** (Amazon Inspector, de pago).

---

## Lab 2 – ECS con Fargate

### 2.1 Preparación (una sola vez)

**Rol de ejecución de tareas.** Lo usa el *agente de ECS* para descargar la imagen de ECR y escribir logs.
No es el rol que usa **tu código**; ese es el *task role*.

**Por consola:** **IAM → Roles → Create role** → *Trusted entity*: **AWS service** → *Service or use case*:
**Elastic Container Service** → **Elastic Container Service Task** → *Next* → marca la política
**`AmazonECSTaskExecutionRolePolicy`** → *Next* → nombre **`ecsTaskExecutionRole`** → *Create role*.

**Por CLI:**

```bash
# Crear el rol que ECS (ecs-tasks) asume para arrancar tus tareas
aws iam create-role --role-name ecsTaskExecutionRole --assume-role-policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Principal\":{\"Service\":\"ecs-tasks.amazonaws.com\"},\"Action\":\"sts:AssumeRole\"}]}" --profile TU_PERFIL --region us-east-2
# Darle la política gestionada para descargar de ECR y enviar logs
aws iam attach-role-policy --role-name ecsTaskExecutionRole --policy-arn arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy --profile TU_PERFIL --region us-east-2
```

> En PowerShell, si el JSON entre comillas da problemas, guárdalo en `trust.json` y usa `file://trust.json`.

**Log group con retención de 1 día.** La política del rol de ejecución no permite crear log groups, así que lo creamos antes:

**Por consola:** **CloudWatch → Logs → Log groups → Create log group** → nombre **`/ecs/ecs-demo-app`**,
*Retention setting*: **1 day** → *Create*.

**Por CLI:**

```bash
# Crear el log group donde irán los logs de los contenedores
aws logs create-log-group --log-group-name /ecs/ecs-demo-app --profile TU_PERFIL --region us-east-2
# Guardar los logs solo 1 día (por defecto se guardan para siempre)
aws logs put-retention-policy --log-group-name /ecs/ecs-demo-app --retention-in-days 1 --profile TU_PERFIL --region us-east-2
```

**Security groups** en la VPC por defecto:

- `ecs-demo-alb`: abierto a Internet en los puertos 80 y 8080.
- `ecs-demo-tasks`: **solo** acepta tráfico desde el ALB, en el puerto 8080 (Fargate) y en el rango dinámico 32768–65535 (EC2).

> ⚠️ **No te saltes las reglas de entrada de `ecs-demo-tasks`.** Sin ellas el ALB no llega a las tareas: los health
> checks fallan por *timeout*, ECS reemplaza las tareas en bucle y el navegador muestra **`502 Bad Gateway`**.

**Por consola** (**EC2 → Security groups → Create security group**, VPC por defecto en los dos):

1. Nombre **`ecs-demo-alb`**, descripción `ALB ecs-demo`. *Inbound rules* → *Add rule*:
   - **HTTP**, puerto 80, *Source*: **Anywhere-IPv4** (`0.0.0.0/0`).
   - **Custom TCP**, puerto **8080**, *Source*: **Anywhere-IPv4**.

   Deja las *Outbound rules* por defecto (todo permitido) → *Create security group*.
2. Nombre **`ecs-demo-tasks`**, descripción `Tareas y EC2 de ecs-demo`. *Inbound rules* → *Add rule*:
   - **Custom TCP**, puerto **8080**, *Source*: **Custom** → elige el security group **`ecs-demo-alb`** (`sg-…`).
   - **Custom TCP**, puertos **32768-65535**, *Source*: **Custom** → **`ecs-demo-alb`**.

   *Create security group*. Comprueba en la pestaña **Inbound rules** que aparecen las 2 reglas.

**Por CLI:**

```bash
# Obtener el ID de la VPC por defecto (TU_VPC)
aws ec2 describe-vpcs --filters Name=isDefault,Values=true --query "Vpcs[0].VpcId" --output text --profile TU_PERFIL --region us-east-2
# Crear el security group del ALB (devuelve SG_ALB)
aws ec2 create-security-group --group-name ecs-demo-alb --description "ALB ecs-demo" --vpc-id TU_VPC --profile TU_PERFIL --region us-east-2
# Crear el security group de las tareas y de la instancia EC2 (devuelve SG_TASKS)
aws ec2 create-security-group --group-name ecs-demo-tasks --description "Tareas y EC2 de ecs-demo" --vpc-id TU_VPC --profile TU_PERFIL --region us-east-2
# Abrir los puertos 80 y 8080 del ALB a Internet
aws ec2 authorize-security-group-ingress --group-id SG_ALB --ip-permissions "IpProtocol=tcp,FromPort=80,ToPort=80,IpRanges=[{CidrIp=0.0.0.0/0}]" "IpProtocol=tcp,FromPort=8080,ToPort=8080,IpRanges=[{CidrIp=0.0.0.0/0}]" --profile TU_PERFIL --region us-east-2
# Permitir tráfico hacia las tareas solo desde el ALB (8080 y puertos dinámicos)
aws ec2 authorize-security-group-ingress --group-id SG_TASKS --ip-permissions "IpProtocol=tcp,FromPort=8080,ToPort=8080,UserIdGroupPairs=[{GroupId=SG_ALB}]" "IpProtocol=tcp,FromPort=32768,ToPort=65535,UserIdGroupPairs=[{GroupId=SG_ALB}]" --profile TU_PERFIL --region us-east-2
```

Reemplaza `TU_VPC`, `SG_ALB` y `SG_TASKS` por los IDs que devuelven los comandos anteriores (`vpc-…`, `sg-…`).

### 2.2 Crear el cluster (consola)

**ECS → Clusters → Create cluster**

1. **Cluster name**: `ecs-demo`.
2. **Infrastructure**: marca **AWS Fargate** y también **Amazon EC2 instances** (*self-managed*). La parte de EC2 se usa
   en el Lab 3, pero la creamos ya porque la instancia tarda unos minutos en arrancar.
   - **Auto Scaling group**: *Create new ASG*. **Provisioning model**: On-demand. **Operating system**: Amazon Linux 2023.
   - **EC2 instance type**: **`t3.micro`** (elegible para el plan Free). **Desired capacity**: min 0, max 1.
   - **SSH key pair**: ninguno. **EC2 instance role**: *Create new role* (`ecsInstanceRole`).
   - **Network settings for Amazon EC2 instances**: VPC por defecto, todas las subredes, security group **`ecs-demo-tasks`**,
     **Auto-assign public IP: Turn on**.
3. **Create**. Por detrás la consola crea un stack de **CloudFormation** (`Infra-ECS-Cluster-ecs-demo-…`) con el
   launch template, el Auto Scaling group y el *capacity provider*.

> Al probarlo, el ASG tardó **unos 3 minutos** en lanzar la primera instancia y otro minuto en registrarla en el cluster.
> Puedes verla en **Clusters → ecs-demo → Infrastructure → Container instances**.

### 2.3 Task definition (consola, con JSON)

**ECS → Task definitions → Create new task definition → Create new task definition with JSON**

Pega el contenido de [`ecs/taskdef-fargate.json`](ecs/taskdef-fargate.json) reemplazando `<ACCOUNT_ID>` por `TU_CUENTA`
y `<REGION>` por `us-east-2`. Lo importante del archivo:

| Campo | Valor | Por qué |
|---|---|---|
| `requiresCompatibilities` | `FARGATE` | Se valida que cumpla las reglas de Fargate |
| `networkMode` | `awsvpc` | **Obligatorio en Fargate**: cada tarea tiene su propia ENI e IP privada |
| `cpu` / `memory` | `256` / `512` | 0,25 vCPU y 0,5 GB: el tamaño mínimo de Fargate |
| `runtimePlatform` | `LINUX` / `X86_64` | Debe coincidir con la arquitectura de la imagen |
| `executionRoleArn` | `ecsTaskExecutionRole` | Para descargar la imagen y enviar logs |
| `healthCheck` | `wget … /health` | ECS reemplaza los contenedores que no estén sanos |
| `logConfiguration` | `awslogs` → `/ecs/ecs-demo-app` | `stdout` y `stderr` van a CloudWatch Logs |

### 2.4 Load balancer (consola)

Usamos **un solo ALB** para los dos servicios: el puerto 80 va a Fargate y el 8080 a EC2.

1. **EC2 → Target groups → Create target group**:
   - **Target type: IP addresses**, nombre `ecs-demo-fargate`, HTTP puerto **8080**, VPC por defecto.
   - **Health check path: `/health`**.
   - *Advanced health check settings*: **Healthy threshold 2** e **Interval 10** segundos. Con los valores por
     defecto (5 y 30 s) cada tarea nueva tarda ~2,5 min en recibir tráfico; así tarda ~20 s y el *rolling deploy*
     se ve rápido en clase.
   - En *Register targets* **no** registres nada: ECS lo hará solo.
2. **EC2 → Load balancers → Create → Application Load Balancer**:
   - Nombre `ecs-demo-alb`, *Internet-facing*, IPv4, VPC por defecto con todas las AZ.
   - Security group **`ecs-demo-alb`** (quita el `default`).
   - Listener **HTTP:80 → `ecs-demo-fargate`**.

> El asistente de *Create service* de ECS también puede crear el ALB y el target group. Aquí lo hacemos por separado
> para ver cada pieza y reutilizar el ALB en el Lab 3.

### 2.5 Servicio (consola)

**ECS → Clusters → ecs-demo → Services → Create**

1. **Compute options**: *Capacity provider strategy* → **FARGATE**, weight 1.
2. **Task definition family**: `ecs-demo-fargate` (última revisión). **Service name**: `web-fargate`. **Desired tasks**: **2**.
3. **Deployment options**: *Rolling update*, min 100 %, max 200 %. Marca **Deployment circuit breaker** con *rollback*.
4. **Networking**: VPC por defecto, 2 o 3 subredes, security group **`ecs-demo-tasks`** (quita el `default`),
   **Public IP: Turned on** (sin esto la tarea no puede llegar a ECR y falla con `CannotPullContainerError`).
5. **Load balancing**: *Application Load Balancer* → *Use an existing load balancer* → `ecs-demo-alb` → listener 80 →
   *Use an existing target group* → `ecs-demo-fargate`. Health check grace period: 30 s.
6. **Create**. En 1–2 minutos verás 2 tareas `RUNNING` y `HEALTHY`.

Abre `http://DNS_DEL_ALB/` (**EC2 → Load balancers → ecs-demo-alb → DNS name**). Las respuestas se alternan entre
2 *task id* en AZs distintas: es el ALB repartiendo la carga.

```bash
# Pedir la información de la tarea que responde (repítelo para ver el balanceo)
curl http://DNS_DEL_ALB/api/info
```

**Logs**: **Clusters → ecs-demo → Services → web-fargate → Logs**, o
`aws logs tail /ecs/ecs-demo-app --follow --profile TU_PERFIL --region us-east-2`.

### 2.6 Rolling deploy a v2

1. **Task definitions → ecs-demo-fargate → Create new revision**: cambia la imagen a `…/ecs-demo-app:v2` → *Create*.
2. **Services → web-fargate → Update service** → revisión nueva → *Update*. Para redesplegar **la misma** revisión
   (p. ej. con un tag mutable) existe la opción **Force new deployment**.
3. Con la página abierta verás aparecer tareas **verdes** (v2) mientras las azules (v1) se apagan.

Qué pasa por detrás: ECS levanta tareas v2 nuevas (`maximumPercent` 200). Cuando el ALB las marca *healthy*, desregistra
las v1, espera el *deregistration delay*, les envía `SIGTERM` y las para.
**Al probarlo tardó unos 3 minutos y no falló ninguna petición.** Si v2 no arrancara, el *circuit breaker* volvería solo a v1.

<details>
<summary><b>Equivalente en CLI del Lab 2</b> (Bash)</summary>

```bash
# Variables comunes: perfil, región y número de cuenta
P="--profile TU_PERFIL --region us-east-2"; ACC=TU_CUENTA
# ID de la VPC por defecto
VPC=$(aws ec2 describe-vpcs --filters Name=isDefault,Values=true --query "Vpcs[0].VpcId" --output text $P)
# Subredes de la VPC por defecto
SUBNETS=$(aws ec2 describe-subnets --filters Name=vpc-id,Values=$VPC --query "Subnets[].SubnetId" --output text $P)
# ID del security group del ALB
SG_ALB=$(aws ec2 describe-security-groups --filters Name=group-name,Values=ecs-demo-alb --query "SecurityGroups[0].GroupId" --output text $P)
# ID del security group de las tareas
SG_TASKS=$(aws ec2 describe-security-groups --filters Name=group-name,Values=ecs-demo-tasks --query "SecurityGroups[0].GroupId" --output text $P)

# Crear el cluster (solo Fargate; la capacidad EC2 se añade en el Lab 3)
aws ecs create-cluster --cluster-name ecs-demo $P

# ALB + target group (ip) + listener :80
# Crear el ALB público en las subredes de la VPC por defecto
ALB=$(aws elbv2 create-load-balancer --name ecs-demo-alb --type application --scheme internet-facing --subnets $SUBNETS --security-groups $SG_ALB --query "LoadBalancers[0].LoadBalancerArn" --output text $P)
# Crear el target group tipo ip para las tareas Fargate (puerto 8080, health check /health)
TG_IP=$(aws elbv2 create-target-group --name ecs-demo-fargate --protocol HTTP --port 8080 --target-type ip --vpc-id $VPC --health-check-path /health --health-check-interval-seconds 10 --healthy-threshold-count 2 --query "TargetGroups[0].TargetGroupArn" --output text $P)
# Bajar el deregistration delay a 10 s para que los deploys sean más rápidos
aws elbv2 modify-target-group-attributes --target-group-arn $TG_IP --attributes Key=deregistration_delay.timeout_seconds,Value=10 $P
# Crear el listener :80 que envía el tráfico al target group de Fargate
aws elbv2 create-listener --load-balancer-arn $ALB --protocol HTTP --port 80 --default-actions Type=forward,TargetGroupArn=$TG_IP $P

# Task definition
# Generar la task definition con tu cuenta y tu región
sed -e "s/<ACCOUNT_ID>/$ACC/g" -e "s/<REGION>/us-east-2/g" ecs/taskdef-fargate.json > /tmp/td-fargate.json
# Registrar la task definition (revisión 1)
aws ecs register-task-definition --cli-input-json file:///tmp/td-fargate.json $P

# Servicio con 2 tareas
# Pasar las subredes a una lista separada por comas
SUBNET_CSV=$(echo $SUBNETS | tr ' ' ',')
# Crear el servicio: 2 tareas Fargate con IP pública, detrás del ALB y con circuit breaker
aws ecs create-service --cluster ecs-demo --service-name web-fargate --task-definition ecs-demo-fargate --desired-count 2 \
  --capacity-provider-strategy capacityProvider=FARGATE,weight=1 \
  --network-configuration "awsvpcConfiguration={subnets=[$SUBNET_CSV],securityGroups=[$SG_TASKS],assignPublicIp=ENABLED}" \
  --load-balancers "targetGroupArn=$TG_IP,containerName=web,containerPort=8080" --health-check-grace-period-seconds 30 \
  --deployment-configuration "deploymentCircuitBreaker={enable=true,rollback=true},maximumPercent=200,minimumHealthyPercent=100" $P
# Esperar a que el servicio quede estable
aws ecs wait services-stable --cluster ecs-demo --services web-fargate $P
# Mostrar el DNS del ALB para abrirlo en el navegador
aws elbv2 describe-load-balancers --load-balancer-arns $ALB --query "LoadBalancers[0].DNSName" --output text $P

# Rolling deploy a v2
# Copiar la task definition cambiando la imagen a v2
sed "s/ecs-demo-app:v1/ecs-demo-app:v2/" /tmp/td-fargate.json > /tmp/td-fargate-v2.json
# Registrar la nueva revisión
aws ecs register-task-definition --cli-input-json file:///tmp/td-fargate-v2.json $P
# Actualizar el servicio a la última revisión (empieza el rolling deploy)
aws ecs update-service --cluster ecs-demo --service web-fargate --task-definition ecs-demo-fargate $P
```
</details>

---

## Lab 3 – ECS sobre EC2

Ahora **tú pones las máquinas**: una `t3.micro` con la AMI optimizada para ECS (Amazon Linux 2023 + Docker + agente de ECS),
gestionada por un **Auto Scaling group** y enganchada al cluster mediante un **capacity provider**.

### 3.1 Ver la instancia del cluster

**Clusters → ecs-demo → Infrastructure**: deberías ver el capacity provider del ASG y **1 container instance**.
Su memoria registrada es ~**916 MiB** (de 1 GiB: el resto queda para el SO y el agente) y su CPU, **2048 unidades**
(2 vCPU × 1024).

### 3.2 Task definition para EC2

Crea otra task definition con JSON usando [`ecs/taskdef-ec2.json`](ecs/taskdef-ec2.json). Diferencias con la de Fargate:

| Campo | Fargate | EC2 (este lab) |
|---|---|---|
| `networkMode` | `awsvpc` (una ENI por tarea) | **`bridge`** (red de Docker en la instancia) |
| `portMappings` | `containerPort: 8080` | `containerPort: 8080, hostPort: 0` → **puerto dinámico** (32768+) |
| CPU y memoria | a nivel de tarea, obligatorios | a nivel de contenedor: `memoryReservation` 128 (blando), `memory` 256 (duro) |
| Target group | tipo **ip** | tipo **instance** (instancia + puerto dinámico) |

> ¿Por qué no `awsvpc` en EC2? Funciona, pero una `t3.micro` admite **2 ENIs** (una es la de la instancia), así que
> cabría **1 sola tarea**. Con `bridge` y puertos dinámicos caben varias tareas en la misma instancia.

### 3.3 Target group, listener y servicio

1. **EC2 → Target groups → Create**: **Target type: Instances**, nombre `ecs-demo-ec2`, HTTP 80 (ECS registrará el puerto
   real), health check `/health`, *Advanced health check settings*: **Healthy threshold 2**, **Interval 10** s.
   No registres nada.
2. **EC2 → Load balancers → ecs-demo-alb → Listeners → Add listener**: **HTTP:8080 → `ecs-demo-ec2`**.
3. **ECS → ecs-demo → Services → Create**:
   - Capacity provider strategy → el del **ASG** (`Infra-ECS-Cluster-…` o el nombre que le diste).
   - Family `ecs-demo-ec2`, nombre `web-ec2`, **1** tarea.
   - Deployment: min 0 %, max 200 % (en una sola instancia pequeña, permite reemplazar la tarea sin pedir más capacidad).
   - Load balancing → `ecs-demo-alb`, listener **8080**, target group `ecs-demo-ec2`.
   - En modo `bridge` no hay sección de *Networking*: la tarea usa la red y el security group de la instancia.

Abre `http://DNS_DEL_ALB:8080/`: verás **`Launch type: EC2`** y el mensaje *"Hola desde ECS sobre EC2"*.
En **Target groups → ecs-demo-ec2 → Targets** aparece la instancia con un puerto como `32768`.

<details>
<summary><b>Equivalente en CLI del Lab 3</b> (Bash, continúa con las variables del Lab 2)</summary>

```bash
# Rol e instance profile para las instancias ECS
# Crear el rol que asumen las instancias EC2
aws iam create-role --role-name ecsInstanceRole --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}' $P
# Darle la política que permite al agente de ECS registrar la instancia en el cluster
aws iam attach-role-policy --role-name ecsInstanceRole --policy-arn arn:aws:iam::aws:policy/service-role/AmazonEC2ContainerServiceforEC2Role $P
# Crear el instance profile (lo que se asocia a la instancia)
aws iam create-instance-profile --instance-profile-name ecsInstanceRole $P
# Meter el rol dentro del instance profile
aws iam add-role-to-instance-profile --instance-profile-name ecsInstanceRole --role-name ecsInstanceRole $P

# Launch template: AMI ECS AL2023 (vía SSM), t3.micro, user data que une la instancia al cluster
# User data en base64: le dice al agente de ECS a qué cluster unirse
UD=$(printf '#!/bin/bash\necho ECS_CLUSTER=ecs-demo >> /etc/ecs/ecs.config\n' | base64 -w0)
# Escribir la configuración del launch template
cat > /tmp/lt.json <<EOF
{"ImageId":"resolve:ssm:/aws/service/ecs/optimized-ami/amazon-linux-2023/recommended/image_id","InstanceType":"t3.micro",
 "IamInstanceProfile":{"Name":"ecsInstanceRole"},"UserData":"$UD","MetadataOptions":{"HttpTokens":"required"},
 "NetworkInterfaces":[{"DeviceIndex":0,"AssociatePublicIpAddress":true,"Groups":["$SG_TASKS"]}],
 "TagSpecifications":[{"ResourceType":"instance","Tags":[{"Key":"Name","Value":"ecs-demo-ec2"}]}]}
EOF
# Crear el launch template
aws ec2 create-launch-template --launch-template-name ecs-demo-lt --launch-template-data file:///tmp/lt.json $P
# Crear el Auto Scaling group: mínimo 0, máximo 1, 1 instancia deseada
aws autoscaling create-auto-scaling-group --auto-scaling-group-name ecs-demo-asg --launch-template "LaunchTemplateName=ecs-demo-lt,Version=\$Latest" --min-size 0 --max-size 1 --desired-capacity 1 --vpc-zone-identifier "$SUBNET_CSV" $P
# Guardar el ARN del ASG
ASG_ARN=$(aws autoscaling describe-auto-scaling-groups --auto-scaling-group-names ecs-demo-asg --query "AutoScalingGroups[0].AutoScalingGroupARN" --output text $P)

# Capacity provider (¡el nombre NO puede empezar por "ecs", "aws" ni "fargate"!)
# Crear el capacity provider asociado al ASG, con managed scaling
aws ecs create-capacity-provider --name demo-ec2-cp --auto-scaling-group-provider "autoScalingGroupArn=$ASG_ARN,managedScaling={status=ENABLED,targetCapacity=100},managedTerminationProtection=DISABLED" $P
# Asociar los capacity providers FARGATE y demo-ec2-cp al cluster
aws ecs put-cluster-capacity-providers --cluster ecs-demo --capacity-providers FARGATE demo-ec2-cp --default-capacity-provider-strategy capacityProvider=FARGATE,weight=1 $P

# Target group (instance) + listener :8080
# Crear el target group tipo instance para las tareas EC2
TG_INST=$(aws elbv2 create-target-group --name ecs-demo-ec2 --protocol HTTP --port 80 --target-type instance --vpc-id $VPC --health-check-path /health --health-check-interval-seconds 10 --healthy-threshold-count 2 --query "TargetGroups[0].TargetGroupArn" --output text $P)
# Crear el listener :8080 en el mismo ALB
aws elbv2 create-listener --load-balancer-arn $ALB --protocol HTTP --port 8080 --default-actions Type=forward,TargetGroupArn=$TG_INST $P

# Task definition + servicio
# Generar la task definition de EC2 con tu cuenta y tu región
sed -e "s/<ACCOUNT_ID>/$ACC/g" -e "s/<REGION>/us-east-2/g" ecs/taskdef-ec2.json > /tmp/td-ec2.json
# Registrar la task definition
aws ecs register-task-definition --cli-input-json file:///tmp/td-ec2.json $P
# Comprobar que la instancia ya está registrada en el cluster (tarda ~3-4 min)
aws ecs list-container-instances --cluster ecs-demo $P
# Crear el servicio web-ec2 con 1 tarea en el capacity provider del ASG
aws ecs create-service --cluster ecs-demo --service-name web-ec2 --task-definition ecs-demo-ec2 --desired-count 1 \
  --capacity-provider-strategy capacityProvider=demo-ec2-cp,weight=1 \
  --load-balancers "targetGroupArn=$TG_INST,containerName=web,containerPort=8080" --health-check-grace-period-seconds 30 \
  --deployment-configuration "deploymentCircuitBreaker={enable=true,rollback=true},maximumPercent=200,minimumHealthyPercent=0" $P
```
</details>

### Fargate vs EC2: lo que acabas de ver

| | Fargate | EC2 |
|---|---|---|
| Servidores | No hay: AWS los gestiona | Tú: AMI, parches, tamaño, escalado del ASG |
| Unidad de pago | vCPU y GB **por tarea**, por segundo | La **instancia** entera, la uses o no |
| Arranque | ~1 min por tarea | Hay que esperar a la instancia (~3-4 min la primera vez) |
| Red | `awsvpc` siempre | `bridge`, `host` o `awsvpc` |
| Cuándo | Por defecto, cargas variables, equipos pequeños | GPUs, mucho volumen estable (Savings/RI), control del host, densidad |

> Hay una tercera opción, **ECS Managed Instances**: instancias EC2 que AWS aprovisiona y parchea por ti, con una
> tarifa de gestión adicional. **No la probamos en este workshop**: necesita su propio rol de infraestructura, y el SCP
> de las cuentas del plan Free deniega `ec2:CreateFleet`, una acción que podría necesitar.

---

## Bonus – ECS Express Mode

**Express Mode** (lanzado en nov-2025, reemplazo recomendado de App Runner) crea con **un solo comando** un servicio
Fargate con **ALB + HTTPS + URL pública + autoscaling + logs**. No tiene costo extra: pagas el Fargate y el ALB que crea.

```bash
# Crear el rol de infraestructura con el que ECS crea el ALB, los SG y el autoscaling
aws iam create-role --role-name ecsInfrastructureRoleForExpressServices --assume-role-policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Principal\":{\"Service\":\"ecs.amazonaws.com\"},\"Action\":\"sts:AssumeRole\"}]}" --profile TU_PERFIL --region us-east-2
# Darle la política gestionada de Express Mode
aws iam attach-role-policy --role-name ecsInfrastructureRoleForExpressServices --policy-arn arn:aws:iam::aws:policy/service-role/AmazonECSInfrastructureRoleforExpressGatewayServices --profile TU_PERFIL --region us-east-2
# Crear el servicio Express con la imagen v2 (0,25 vCPU y 0,5 GB)
aws ecs create-express-gateway-service --cluster ecs-demo --service-name web-express --execution-role-arn arn:aws:iam::TU_CUENTA:role/ecsTaskExecutionRole --infrastructure-role-arn arn:aws:iam::TU_CUENTA:role/ecsInfrastructureRoleForExpressServices --primary-container "image=TU_CUENTA.dkr.ecr.us-east-2.amazonaws.com/ecs-demo-app:v2,containerPort=8080" --health-check-path /health --cpu 256 --memory 512 --profile TU_PERFIL --region us-east-2
```

- La respuesta incluye `ingressPaths[0].endpoint`, una URL `https://….ecs.us-east-2.on.aws`. **Tarda unos 4-5 minutos**
  en responder. No la abras antes de tiempo: tu DNS puede guardar el "no existe" en caché durante varios minutos.
- **Sin `--cpu`/`--memory` usa 1 vCPU y 2 GB**, cuatro veces más caro que nuestras tareas (con `256`/`512` funciona).
- Sin `--cluster` lo crea en el cluster `default` (y crea ese cluster si no existe): bórralo también al terminar.
- Crea su propio ALB (`ecs-express-gateway-alb-…`), sus security groups y su log group `/aws/ecs/ecs-demo/web-express-…`.

Para borrarlo (tarda otros ~4-5 minutos y elimina el ALB que creó):

```bash
# Borrar el servicio Express y la infraestructura que creó
aws ecs delete-express-gateway-service --service-arn arn:aws:ecs:us-east-2:TU_CUENTA:service/ecs-demo/web-express --profile TU_PERFIL --region us-east-2
```

---

## Limpieza (¡importante!)

El orden importa: **servicios → capacidad → cluster → ALB → resto**.

**Consola:**

1. **ECS → ecs-demo → Services**: elimina `web-fargate`, `web-ec2` (y `web-express` si lo creaste) con *Force delete*.
2. **ECS → Clusters → ecs-demo → Delete cluster**. Si lo creaste por consola, también borra el stack de CloudFormation
   (ASG, launch template, capacity provider). Comprueba en **CloudFormation** que el stack `Infra-ECS-Cluster-ecs-demo-…`
   desapareció.
3. **EC2 → Load balancers**: borra `ecs-demo-alb`. Luego **Target groups**: `ecs-demo-fargate` y `ecs-demo-ec2`.
4. **EC2 → Security groups**: `ecs-demo-tasks` y `ecs-demo-alb` (cuando ya no los use nada).
5. **ECR → ecs-demo-app → Delete** (borra también las imágenes).
6. **CloudWatch → Log groups**: `/ecs/ecs-demo-app` y `/aws/ecs/ecs-demo/…`.
7. (Opcional) **IAM → Roles**: `ecsTaskExecutionRole`, `ecsInstanceRole`, `ecsInfrastructureRoleForExpressServices`. No cuestan nada.

<details>
<summary><b>Limpieza por CLI</b> (Bash)</summary>

```bash
# Variables comunes
P="--profile TU_PERFIL --region us-east-2"
# Borrar los dos servicios (force: no espera a bajar a 0 tareas)
for s in web-fargate web-ec2; do aws ecs delete-service --cluster ecs-demo --service $s --force $P; done
# Esperar a que queden inactivos
aws ecs wait services-inactive --cluster ecs-demo --services web-fargate web-ec2 $P
# Solo si creaste la capacidad EC2 por CLI:
# Quitar los capacity providers del cluster
aws ecs put-cluster-capacity-providers --cluster ecs-demo --capacity-providers [] --default-capacity-provider-strategy [] $P
# Borrar el capacity provider
aws ecs delete-capacity-provider --capacity-provider demo-ec2-cp $P
# Borrar el ASG y terminar su instancia
aws autoscaling delete-auto-scaling-group --auto-scaling-group-name ecs-demo-asg --force-delete $P
# Borrar el launch template
aws ec2 delete-launch-template --launch-template-name ecs-demo-lt $P
# ALB, target groups, cluster, ECR, logs
# Obtener el ARN del ALB
ALB=$(aws elbv2 describe-load-balancers --names ecs-demo-alb --query "LoadBalancers[0].LoadBalancerArn" --output text $P)
# Borrar el ALB y esperar 20 s a que libere los target groups
aws elbv2 delete-load-balancer --load-balancer-arn $ALB $P && sleep 20
# Borrar los dos target groups
for tg in ecs-demo-fargate ecs-demo-ec2; do aws elbv2 delete-target-group --target-group-arn $(aws elbv2 describe-target-groups --names $tg --query "TargetGroups[0].TargetGroupArn" --output text $P) $P; done
# Borrar el cluster
aws ecs delete-cluster --cluster ecs-demo $P
# Borrar el repositorio de ECR con todas sus imágenes
aws ecr delete-repository --repository-name ecs-demo-app --force $P
# Borrar el log group
aws logs delete-log-group --log-group-name /ecs/ecs-demo-app $P
# Borrar los security groups (cuando la instancia EC2 ya terminó)
for sg in ecs-demo-tasks ecs-demo-alb; do aws ec2 delete-security-group --group-id $(aws ec2 describe-security-groups --filters Name=group-name,Values=$sg --query "SecurityGroups[0].GroupId" --output text $P) $P; done
```
</details>

**Verifica que no quede nada que cobre:**

```bash
# Clusters de ECS
aws ecs list-clusters --profile TU_PERFIL --region us-east-2
# Load balancers
aws elbv2 describe-load-balancers --query "LoadBalancers[].LoadBalancerName" --profile TU_PERFIL --region us-east-2
# Instancias EC2 en ejecución
aws ec2 describe-instances --filters Name=instance-state-name,Values=pending,running --query "Reservations[].Instances[].InstanceId" --profile TU_PERFIL --region us-east-2
# Repositorios de ECR
aws ecr describe-repositories --query "repositories[].repositoryName" --profile TU_PERFIL --region us-east-2
```

Las cuatro deben devolver listas vacías. Los cargos aparecen en **Billing → Bills** con unas 24 h de retraso.

---

## Windows: diferencias

| Tema | Bash (Linux/macOS/Git Bash) | PowerShell |
|---|---|---|
| Ruta de credenciales | `~/.aws/credentials` | `%USERPROFILE%\.aws\credentials` |
| Login a ECR (pipe) | `aws ecr get-login-password … \| docker login …` | Igual (funciona en PowerShell 7) |
| JSON inline en `--assume-role-policy-document` | comillas simples `'{"…"}'` | comillas dobles con `\"` o `file://trust.json` |
| Secciones *"Equivalente en CLI"* | Funcionan tal cual | Usa **Git Bash** o **WSL 2** |
| `sed` para reemplazar `<ACCOUNT_ID>` | `sed -e …` | Edita el JSON a mano o `(Get-Content f) -replace '<ACCOUNT_ID>','123…' \| Set-Content f` |

Docker Desktop debe estar **corriendo** (*Engine running*). Evita rutas con espacios o tildes para el repo.

## Troubleshooting

| Síntoma | Causa / solución |
|---|---|
| La tarea se para con `exec format error` | La imagen es `arm64` (Mac con Apple Silicon) y la tarea es `X86_64`. Construye con `--platform linux/amd64` |
| `CannotPullContainerError … i/o timeout` | La tarea no tiene salida a Internet. En subred pública: **Public IP = ENABLED**. En privada: NAT o VPC endpoints (`ecr.api`, `ecr.dkr`, `s3`, `logs`) |
| `ResourceInitializationError: … log group does not exist` | Crea el log group `/ecs/ecs-demo-app` antes (Lab 2.1) |
| `CannotPullContainerError … not found` | Tag mal escrito o imagen en otra región o cuenta. Revisa con `aws ecr describe-images` |
| `AccessDeniedException` al descargar de ECR | La task definition no tiene `executionRoleArn` o el rol no tiene `AmazonECSTaskExecutionRolePolicy` |
| `explicit deny in a service control policy` | Estás en una región distinta de la asignada a tu *project account*. Revisa `--region` |
| `The specified instance type is not eligible for Free Tier` | El plan Free solo permite los tipos de [1.3](#13-verifica-tu-plan-y-tus-créditos). Usa `t3.micro`. (Ojo: `--dry-run` **no** detecta este error) |
| `The specified capacity provider name is invalid` | El nombre no puede empezar por `ecs`, `aws` ni `fargate` |
| La instancia no aparece en el cluster | Espera 3-4 min. Revisa que el user data tenga `ECS_CLUSTER=ecs-demo`, el rol `ecsInstanceRole` y una IP pública |
| Tarea EC2 en `PENDING` para siempre | No cabe en la instancia (memoria o CPU) o no hay instancias. Revisa **Container instances** y los eventos del servicio |
| `502 Bad Gateway` en el navegador y targets `unhealthy` con `Request timed out` | `ecs-demo-tasks` no tiene las reglas de entrada desde `ecs-demo-alb` (puertos 8080 y 32768-65535). Añádelas ([2.1](#21-preparación-una-sola-vez)); ECS reemplazará las tareas solo |
| `503 Service Temporarily Unavailable` | El target group no tiene ningún target sano todavía. Espera a que las tareas pasen a `healthy` (**Target groups → Targets**) |
| Target `unhealthy` en el ALB | El security group de las tareas no permite el puerto desde el SG del ALB, o `/health` no responde |
| En ECR salen imágenes "sin tag" y el escaneo vacío | Las subiste sin `--provenance=false` (*image index* con attestations) |
| `tag invalid: … already exists … immutable` | El repo es `IMMUTABLE`: usa un tag nuevo (`v3`) |
| La URL de Express Mode no resuelve | Espera 4-5 min. Si la consultaste antes, tu DNS guardó el "no existe": prueba otra red o `nslookup URL 1.1.1.1` |

## Recursos

- [Amazon ECS Developer Guide](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/Welcome.html)
- [Amazon ECR User Guide](https://docs.aws.amazon.com/AmazonECR/latest/userguide/what-is-ecr.html)
- [Task definition parameters](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task_definition_parameters.html)
- [Task metadata endpoint v4](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task-metadata-endpoint-v4.html)
- [ECS Express Mode](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/express-service-overview.html)
- [Capa gratuita: planes Free y Paid](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html)
- [SCPs de las project accounts](https://docs.aws.amazon.com/accounts/latest/reference/scps-and-rcps-for-projects.html)
- Precios: [Fargate](https://aws.amazon.com/fargate/pricing/) · [ECR](https://aws.amazon.com/ecr/pricing/) · [ECS](https://aws.amazon.com/ecs/pricing/) · [ELB](https://aws.amazon.com/elasticloadbalancing/pricing/) · [IPv4 pública](https://aws.amazon.com/vpc/pricing/)
