# Triaje y Analítica Operativa

Aplicación serverless para el Hackathon Código Facilito AWS (diciembre 2026): registrar casos operativos, triarlos con IA (Amazon Bedrock, Nova 2 Lite), completar subtareas y ver analítica de la jornada con recomendaciones de IA.

- **Backend** (raíz del repo): una Lambda monolito con router interno y módulos (`casesModule`, `triageModule`, `focusModule`, `analyticsModule`, `recommendationModule`), DynamoDB On-Demand (tabla única PK/SK) y Bedrock vía API Converse.
- **Frontend** (`frontend/`): SPA React 19 + Vite 8 + Tailwind 4 (aporte de P4). Funciona en modo `mock` (backend simulado en el navegador) o `real` (llama a la API HTTP).

## Estado (candidata a despliegue)

| Área | Estado |
|---|---|
| Backend: casos, triaje, foco y eventos, analítica, recomendaciones | Implementado; `npm test`: 253 pruebas, 252 pasan y 1 se omite (suite de contrato contra DynamoDB Local, que requiere `DYNAMODB_LOCAL_ENDPOINT`). Bedrock simulado |
| Frontend | Implementado; `npm test`: 67 pruebas pasan; `tsc --noEmit` limpio; `npm run test:build`: 10/10 combinaciones de build |
| Recorrido E2E en la UI contra el backend local | `node e2e/run.mjs`: 54/54 (crear caso → triaje → subtareas → cambio de contexto con dos pestañas → analítica → presión operativa → recomendaciones → resolver → recarga) y 30/30 estados de error, carga y vacío |
| Contra DynamoDB Local o AWS real (Lambda, API Gateway, DynamoDB, Bedrock) | **No validado** desde este repositorio. Las pruebas con `memoryStore` y con un cliente DynamoDB simulado no garantizan el comportamiento en AWS: ver [`docs/store-guarantees.md`](docs/store-guarantees.md) |
| Publicación del frontend (S3 + CloudFront) | **No implementada**: no hay recursos ni script para ello |

El detalle de lo pendiente para producción está en [`docs/aws-audit.md`](docs/aws-audit.md) (sección "Preparación para despliegue").

> **Sin autenticación: la API no está preparada para publicación pública.** Todas las solicitudes, casos y cambios de contexto pertenecen a una identidad demo compartida ([`docs/identity.md`](docs/identity.md)). Qué garantías de persistencia están verificadas y cuáles siguen pendientes de DynamoDB Local o real: [`docs/store-guarantees.md`](docs/store-guarantees.md).

## Desarrollo local (sin AWS)

Requisitos: Node.js **22.12 o superior** (archivo `.nvmrc`; `engines` del `package.json` raíz: `>=22.12.0`; el de `frontend/` declara el rango de Vite, `^20.19.0 || >=22.12.0`). Motivos: la Lambda usa `nodejs22.x`, Vite 8 exige `^20.19 || >=22.12` y `npm test` del backend pasa un patrón a `node --test`, que solo lo expande Node 21+ (en Windows el shell no lo expande). Probado con Node 26.

Las variables de entorno se leen de `process.env`: **ningún componente carga `.env` automáticamente** en el backend. Para `dev-server.js` o las pruebas, exportarlas en la terminal. Los `.env.example` documentan los nombres. En el frontend, Vite sí lee `frontend/.env*` (salvo `.env.example`).

```powershell
# Backend: dependencias y pruebas
npm ci
npm test                      # DYNAMODB_LOCAL_ENDPOINT=http://127.0.0.1:8000 activa la suite contra DynamoDB Local

# Backend local: router real + memoryStore + Bedrock SIMULADO, solo en 127.0.0.1
node dev-server.js            # http://127.0.0.1:4000 (puerto con DEV_PORT)

# Frontend contra el backend local
cd frontend
npm ci
$env:VITE_API_MODE = "real"; $env:VITE_API_BASE_URL = "http://127.0.0.1:4000"
npx vite --port 3000 --host 127.0.0.1
```

`dev-server.js` guarda los datos en memoria (se pierden al reiniciar) y nunca llama a AWS: el triaje y las recomendaciones que devuelve llevan el prefijo `[SIMULADO-DEV]`. Se niega a arrancar con `NODE_ENV=production`.

Pruebas y build del frontend:

```powershell
cd frontend
npm test             # pruebas unitarias y de render (src/**/*.test.ts[x])
npm run lint         # tsc --noEmit
npm run test:build   # matriz de builds reales: combinaciones validas e invalidas de configuracion

# Produccion: exige API real con URL https; si falta o es invalida, el build se detiene.
$env:VITE_API_MODE = "real"; $env:VITE_API_BASE_URL = "https://<api-id>.execute-api.us-east-2.amazonaws.com"
npm run build        # genera frontend/dist

# Demo explicita con datos simulados en el navegador (sin VITE_API_MODE ni VITE_API_BASE_URL)
npm run build:demo
```

> Vite incrusta `VITE_API_MODE` y `VITE_API_BASE_URL` en el bundle **en tiempo de build**. La configuración se valida al arrancar `vite` y al construir (`src/config/apiConfig.ts`): `npm run build` nunca produce un bundle con datos simulados, y en ningún modo una configuración incompleta cae al mock en silencio. La barra superior muestra "API real" o "Demo".

Recorrido E2E en navegador (opcional; necesita `playwright-core` y Edge o Chrome, que no son dependencias del proyecto): ver [`e2e/README.md`](e2e/README.md).

```powershell
$env:PLAYWRIGHT_CORE_PATH = "<carpeta-herramientas>/node_modules/playwright-core"
node e2e/run.mjs     # levanta su propio backend (4100) y frontend (3100), los cierra al terminar
```

## Estructura del código

```
src/
├── handler.js              # Handler principal Lambda
├── config.js               # Contexto a partir de variables de entorno
├── bedrock.js              # Cliente Bedrock (Converse), prompts y validación de salida
├── router.js               # Router interno por método + ruta
├── http.js                 # Envoltura {data}/{error}, parseo de body
├── validation.js           # Límites y formatos de entrada
├── errors.js               # ConflictError (=> 409)
├── clock.js                # Reloj único por solicitud
├── user/resolveUserTimeZone.js
├── store/
│   ├── dynamoStore.js      # DynamoDB (transacciones atómicas: caso, subtarea, triaje, foco)
│   ├── memoryStore.js      # Store en memoria (pruebas y dev-server), misma suite de contrato
│   └── focusState.js       # Regla común del caso activo
└── modules/
    ├── casesModule.js      # Casos; emite case_created y subtask_completed (P1)
    ├── triageModule.js     # Triaje con Bedrock y reutilización (P2)
    ├── focusModule.js      # Caso activo; genera context_switch solo ante un cambio real
    ├── analyticsModule.js  # Indicadores y presión operativa (P3)
    └── recommendationModule.js # 3 recomendaciones con IA (P2)
dev-server.js               # Servidor HTTP local de desarrollo (sin AWS)
e2e/                        # Recorrido en navegador contra el backend local (opcional)
frontend/                   # SPA React + Vite (P4)
docs/                       # Contratos, auditoría AWS, garantías, identidad, decisiones (ADR)
scripts/                    # Despliegue y limpieza de infraestructura (PowerShell + AWS CLI)
tests/                      # Pruebas node:test del backend
```

## API

Contrato completo en [`docs/api-contract.md`](docs/api-contract.md).

- `POST /cases` · `GET /cases` · `GET /cases/{caseId}` · `PATCH /cases/{caseId}`
- `POST /cases/{caseId}/triage` - triaje con IA (se reutiliza si ya existe)
- `POST /cases/{caseId}/focus` - el usuario abrió un caso; el backend registra `context_switch` si cambió el caso activo (los clientes no escriben eventos; `POST /events` se retiró)
- `GET /analytics` - indicadores de la jornada y presión operativa (`bottlenecks`)
- `POST /recommendations` - exactamente 3 recomendaciones de IA
- `GET /health`

## Despliegue

> Los scripts crean y modifican recursos AWS con costo. **Su ejecución requiere la autorización del propietario de la cuenta.** Antes de ejecutarlos, revisar [`docs/aws-audit.md`](docs/aws-audit.md).

Requisitos de quien despliega: AWS CLI v2 y Node.js 22.12+ (con npm) **en el `PATH`**, Windows PowerShell 5.1 o PowerShell 7+, y `npm ci` ejecutado en la raíz. Los scripts (`scripts/common.ps1`) empaquetan la Lambda desde `package-lock.json` con `npm ci --omit=dev`, escriben el zip con separadores `/` y se detienen ante cualquier fallo de la AWS CLI. Si PowerShell bloquea los scripts, ejecutar con `powershell -ExecutionPolicy Bypass -File .\scripts\<script>.ps1 ...`.

### 1. Configurar AWS CLI
```powershell
aws configure
```

### 2. Habilitar modelo Bedrock
En AWS Console > Bedrock > Model access, habilitar:
- `us.amazon.nova-2-lite-v1:0` (Amazon Nova 2 Lite, perfil de inferencia `us.`)

**Qué está declarado y qué falta confirmar:**
- **Declarado en el código:** el modelo por defecto es `us.amazon.nova-2-lite-v1:0` (`scripts/deploy-infra.ps1`, `.env.example`, `src/bedrock.js` vía API Converse).
- **Por confirmar por el propietario de la cuenta AWS:** que ese modelo esté disponible y habilitado en la cuenta y en la región `us-east-2` (y en las regiones destino del perfil `us.`). Esto **no se ha verificado desde el repositorio**; si no está habilitado, triaje y recomendaciones responden `502 AI_ERROR`.
- **Solo se soporta Nova 2 Lite.** `deploy-infra.ps1` acepta únicamente `us.amazon.nova-2-lite-v1:0` o `amazon.nova-2-lite-v1:0` (lista cerrada en el script y en el template), porque el IAM solo permite `bedrock:InvokeModel` sobre ese modelo. Usar otro modelo implica ampliar el IAM del template y revisar `src/bedrock.js`.

### 3. Desplegar infraestructura completa (backend)
```powershell
.\scripts\deploy-infra.ps1 -Region us-east-2
```
Crea la tabla DynamoDB, el rol IAM, la Lambda, la HTTP API y un bucket S3 para el código. **No publica el frontend.** Si el stack ya existía, actualizarlo **no** redespliega el código de la Lambda: ejecutar después el paso 4. Un stack en `ROLLBACK_COMPLETE` no se puede actualizar: eliminarlo con el paso 6 (borra también la tabla) y volver a crearlo.

### 4. Actualizar solo código Lambda (si la infra ya existe)
```powershell
.\scripts\deploy-lambda.ps1 -Region us-east-2
```

### 5. Frontend
No hay recursos ni script de publicación. Hasta que se definan (ver auditoría), el build se genera con:
```powershell
cd frontend
$env:VITE_API_MODE = "real"; $env:VITE_API_BASE_URL = "https://<api-id>.execute-api.us-east-2.amazonaws.com"
npm ci; npm run build      # resultado en frontend/dist
```

### 6. Limpiar recursos
```powershell
.\scripts\cleanup-infra.ps1 -Region us-east-2
```

## Variables de entorno

Backend (nombres en `.env.example` de la raíz; la Lambda las recibe del template; en local se leen solo del entorno de la terminal):

| Variable | Uso | Default |
|---|---|---|
| `AWS_REGION` / `AWS_DEFAULT_REGION` | Región de DynamoDB y Bedrock | `us-east-2` |
| `TABLE_NAME` | Tabla DynamoDB | `triage_app` |
| `BEDROCK_MODEL_ID` | Modelo o perfil de inferencia; vacío => 502 `AI_ERROR` sin llamar a Bedrock | vacío |
| `STALLED_THRESHOLD_MINUTES` | Umbral de caso estancado | `20` |
| `DEFAULT_TIME_ZONE` / `DISPLAY_TIMEZONE` | Zona por defecto del usuario | `America/Bogota` |
| `DEMO_USER_ID` | Usuario fijo (sin autenticación) | `demo-user-001` |
| `DEV_PORT` | Solo `dev-server.js` | `4000` |

Frontend (`frontend/.env.example`; Vite las lee del entorno o de `frontend/.env*` al arrancar y al construir):

| Variable | Uso | Default |
|---|---|---|
| `VITE_API_MODE` | `mock` o `real`. `npm run build` exige `real`; `npm run build:demo` rechaza `real` (admite `mock` o sin definir) | `mock` solo en `npm run dev` |
| `VITE_API_BASE_URL` | URL absoluta de la API; https obligatorio en producción (http solo localhost en desarrollo); requerida con `real` | vacío |
| `VITE_STALLED_THRESHOLD_MINUTES` | Umbral mostrado en modo mock | `20` |

## Propiedades de corrección implementadas

1. **Reutilización de triaje**: no se invoca Bedrock para casos ya triados; dos triajes concurrentes conservan el primero.
2. **Eventos generados solo por el backend** ([ADR-001](docs/decisions/ADR-001-eventos-generados-por-backend.md)): `context_switch` solo cuando cambia el caso activo; sin duplicados por reintentos o pestañas; `occurredAt` del servidor.
3. **Atomicidad**: `case_created`, `subtask_completed` y `context_switch` se escriben en la misma transacción que el cambio que los origina. **Idempotencia**: `Idempotency-Key` en la creación, PATCH repetible, foco repetible.
4. **Validación de salida IA**: prioridad en enum, subtareas no vacías, exactamente 3 recomendaciones; respuestas vacías, truncadas (`stopReason`) o no parseables => 502 `AI_ERROR`.
5. **Analítica**: fórmulas puras y deterministas (dispersión E7, enfoque, resueltos/estancados, gráfico horario por zona del usuario, presión operativa).

## Limitaciones conocidas

- Sin autenticación: usuario fijo `demo-user-001` compartido por todos; la API es pública (CORS `*`), protegida solo por throttling. No apta para publicación pública ([`docs/identity.md`](docs/identity.md)).
- Garantías de DynamoDB (condiciones, transacciones, concurrencia real) sin verificar contra DynamoDB Local ni AWS ([`docs/store-guarantees.md`](docs/store-guarantees.md)).
- Casos estancados calculados bajo demanda (sin EventBridge/SES).
- `strict` de TypeScript no está activado en el frontend.

## Notas técnicas

- **Throttling**: la stage de la HTTP API declara rate 5 / burst 10.
- **Timezones**: UTC en almacenamiento; zona del usuario (default `America/Bogota`) en analítica.
- **Costo**: DynamoDB On-Demand, Lambda por invocación, Bedrock por tokens (el único costo variable relevante).
