# Triaje y Analítica Operativa - Backend Lambda

Monolito ligero serverless para el Hackathon Código Facilito AWS (diciembre 2026).

## Arquitectura

- **Lambda monolito**: Una función Lambda con módulos internos (`casesModule`, `triageModule`, `eventsModule`, `analyticsModule`, `recommendationModule`)
- **API Gateway HTTP API**: API pública con throttling configurado
- **DynamoDB On-Demand**: Tabla única con patrón PK/SK
- **Amazon Bedrock**: Para triaje y recomendaciones con IA
- **Sin frontend**: El frontend será implementado separadamente

## Estructura del código

```
src/
├── handler.js              # Handler principal Lambda
├── config.js              # Configuración de contexto
├── bedrock.js             # Cliente y prompts de Bedrock
├── router.js              # Router interno por ruta
├── http.js                # Utilidades HTTP (ok, fail, notFound)
├── store/
│   └── dynamoStore.js     # Cliente DynamoDB y funciones CRUD
└── modules/               # Módulos lógicos
    ├── casesModule.js     # CRUD de casos (P1)
    ├── triageModule.js    # Triaje con Bedrock (P2)
    ├── eventsModule.js    # Ingesta de eventos (P3)
    ├── analyticsModule.js # Cálculo de indicadores (P3)
    └── recommendationModule.js # Recomendaciones con IA (P2)
```

## API Endpoints

- `POST /cases` - Crear caso con nota operativa
- `GET /cases` - Listar casos del usuario demo
- `GET /cases/{caseId}` - Obtener detalle de caso
- `PATCH /cases/{caseId}` - Actualizar status o subtarea
- `POST /cases/{caseId}/triage` - Generar triaje con IA
- `POST /events` - Registrar eventos de actividad (solo `context_switch`)
- `GET /analytics` - Calcular indicadores operativos
- `POST /recommendations` - Generar 3 recomendaciones de IA
- `GET /health` - Health check

## Despliegue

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

### 3. Desplegar infraestructura completa
```powershell
.\scripts\deploy-infra.ps1 -Region us-east-2
```

### 4. Actualizar solo código Lambda (si la infra ya existe)
```powershell
.\scripts\deploy-lambda.ps1 -Region us-east-2
```

### 5. Limpiar recursos
```powershell
.\scripts\cleanup-infra.ps1 -Region us-east-2
```

## Variables de entorno

Copiar `.env.example` a `.env` para desarrollo local:

```bash
AWS_REGION=us-east-2
TABLE_NAME=triage_app
BEDROCK_MODEL_ID=us.amazon.nova-2-lite-v1:0
STALLED_THRESHOLD_MINUTES=20
DISPLAY_TIMEZONE=America/Bogota
DEMO_USER_ID=demo-user-001
```

## Propiedades de corrección implementadas

1. **Reutilización de triaje**: No se invoca Bedrock para casos ya triados
2. **Idempotencia de eventos**: Por `eventId` con `ConditionExpression`
3. **Atomicidad de subtareas**: `TransactWriteItems` para `subtask_completed`
4. **Validación de salida IA**: Bedrock output validado con estructura
5. **Cálculos de analítica**: Fórmulas puras según design.md

## Próximos pasos para la demo

1. **Frontend SPA**: Implementar interfaz en React/Vue/Angular
2. **Despliegue frontend**: S3 + CloudFront
3. **AWS Budgets**: Configurar alertas en USD 10 y 25
4. **Pruebas end-to-end**: Validar flujo completo

## Notas técnicas

- **Throttling**: API Gateway tiene límites de rate/burst configurados
- **Seguridad**: IAM de permiso mínimo, sin credenciales en frontend
- **Costo**: DynamoDB On-Demand, Bedrock bajo demanda, Lambda por invocación
- **Timezones**: UTC en almacenamiento, `America/Bogota` en visualización