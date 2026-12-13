# Auditoría AWS — seguridad y costos (solo revisión de código)

> **Alcance y método.** Esta auditoría se basa EXCLUSIVAMENTE en el código de infraestructura
> del repositorio (`scripts/deploy-infra.ps1`, `scripts/cleanup-infra.ps1`, `scripts/deploy-lambda.ps1`,
> `src/config.js`, `src/bedrock.js`, `src/store/dynamoStore.js`). **No se ejecutó nada contra AWS:**
> no hubo despliegues, ni creación/modificación/eliminación de recursos, ni invocaciones a Bedrock
> u otros servicios. Cada punto distingue lo **comprobado en el código** de lo que **requiere que el
> propietario de la cuenta verifique en la consola**, porque la cuenta no nos pertenece.

## 1. Recursos declarados (CloudFormation en deploy-infra.ps1)

| Recurso | Declarado | Verificación del propietario |
|---|---|---|
| DynamoDB `triage_app` | On-Demand (PAY_PER_REQUEST), PK+SK, TTL off | ¿Desplegada con ese nombre/modo? |
| Lambda `triage-api` | nodejs20.x, 512 MB, timeout 30s | ¿Config real coincide? |
| API Gateway HTTP API `triaje-api` | 9 rutas + stage `$default` autodeploy | ¿Existe y con qué URL? |
| Rol IAM `LambdaExecutionRole` | permiso mínimo (ver §7) | ¿El rol vivo coincide con el template? |
| Bucket S3 `<account>-lambda-code-<region>` | guarda el zip de la Lambda | ¿Existe? ¿Público o privado? |

Región por defecto en los scripts: **us-east-2**. `config.js` usa `AWS_REGION`/`AWS_DEFAULT_REGION` o `us-east-2`.

## 2. API Gateway y throttling

- **Comprobado en código:** la stage `$default` define `ThrottlingRateLimit: 5` (rps) y
  `ThrottlingBurstLimit: 10` en `DefaultRouteSettings`. SÍ hay throttling declarado.
- **Requiere verificación:** que el stage realmente desplegado conserve esos valores (un
  redeploy manual pudo cambiarlos).

## 3. Exposición pública

- **Comprobado en código:** CORS `AllowOrigins: ['*']`; HTTP API público sin authorizer.
  Cualquiera con la URL puede llamar todas las rutas.
- **Requiere verificación:** si la URL se ha compartido/filtrado fuera del equipo.

## 4. Lambda

- **Comprobado:** timeout 30s, 512 MB, env vars incluyen `DISPLAY_TIMEZONE` (quedó como valor
  global en el template; el backend ya resuelve zona por usuario vía `defaultTimeZone`, así que
  esa env solo actúa como DEFAULT, no como zona única).
- **Requiere verificación:** que las env vars del deploy real estén presentes y correctas,
  en especial `BEDROCK_MODEL_ID`.

## 5. DynamoDB — facturación

- **Comprobado:** `BillingMode: PAY_PER_REQUEST` (On-Demand). Sin capacidad provisionada → sin
  costo fijo; cobra por request y almacenamiento. Con pocos datos, costo despreciable.
- **Riesgo:** bajo. No es la vía de costo inesperado.

## 6. Bedrock — región y costos

- **Comprobado:** modelo `anthropic.claude-3-5-sonnet-20241022-v2:0` (Claude 3.5 Sonnet).
  `bedrock.js` arma el cuerpo con formato Anthropic y parsea `content[0].text` → el modelo NO es
  tan intercambiable como sugiere la variable (otro proveedor rompería el parseo).
- **Costo:** Claude 3.5 Sonnet **cobra por tokens de entrada/salida** (no hay free tier amplio).
  Es el ÚNICO servicio con costo relevante por uso.
- **Requiere verificación:** que el modelo esté habilitado en la región (Model access); si no,
  triaje/recomendaciones degradan a 502 AI_ERROR (comprobado en código).

## 7. IAM — alcance del rol

- **Comprobado (permiso mínimo correcto):** el rol concede exactamente:
  - `logs:*` (CreateLogGroup/Stream, PutLogEvents) sobre `*`
  - `dynamodb:{PutItem,GetItem,Query,UpdateItem,TransactWriteItems}` restringido al ARN de `triage_app`
  - `bedrock:InvokeModel` **restringido al ARN del modelo configurado**
  - Sin permisos administrativos. Bien diseñado.
- **Requiere verificación:** que el rol desplegado no haya sido ampliado manualmente.

## 8. CloudWatch — logs

- **Comprobado:** la Lambda loguea a CloudWatch; hay varios `console.error`. El template NO
  define retención de log groups → los logs se acumulan indefinidamente (costo pequeño pero
  creciente). `bedrock.js` loguea errores que podrían incluir contexto; conviene no volcar la
  nota completa del caso.
- **Requiere verificación:** si hay retención configurada en los log groups.

## 9. AWS Budgets / control de consumo

- **Comprobado:** el CloudFormation **NO crea ningún AWS Budget ni alerta**. El diseño original
  pedía alertas en USD 10 y 25; el deploy no las incluye.
- **Requiere verificación/acción:** confirmar si existe algún Budget creado manualmente en la
  cuenta. Si no, es la mayor brecha de control de costo.

## 10. Riesgos de consumo accidental o abuso

| Riesgo | Severidad | Evidencia | Mitigación existente |
|---|---|---|---|
| **C1 — Abuso de Bedrock vía `/recommendations`** | 🔴 Alta | CORS `*`, sin auth; `/recommendations` NO cachea (cada llamada = invocación nueva a Bedrock). `/triage` sí reutiliza. | Throttling 5 rps (limita tasa, no total) |
| **C2 — Sin AWS Budgets** | 🔴 Alta | §9 | Ninguna |
| **C3 — Logs sin retención** | 🟡 Baja | §8 | Ninguna |
| **DynamoDB On-Demand** | 🟢 Baja | §5 | On-Demand, pocos datos |

## Recomendaciones (para el propietario de la cuenta — NO ejecutadas)

Ordenadas por impacto/costo. **Ninguna aplicada; requieren decisión y acción del dueño en consola.**

1. **Crear un AWS Budget (~USD 5-10) con alerta por email** (cierra C2). Es la red de seguridad
   más barata. Impacto: evita sorpresas de factura. Costo: nulo.
2. **Verificar que el throttling de la stage está activo** (protege C1). Impacto: límite de tasa.
3. **Evaluar límite adicional en rutas Bedrock** (C1): API key o bajar el rate de `/recommendations`.
   Considerar cachear recomendaciones por ventana de tiempo. Impacto: menos tokens.
4. **Retención de log groups (ej. 7 días)** (C3). Impacto: evita acumulación. Costo: nulo.
5. **No circular la URL pública** fuera de la demo (C1/§3).
6. **Al terminar la demo:** ejecutar `scripts/cleanup-infra.ps1` para borrar stack + bucket S3, y
   verificar manualmente (el script ya lista los pasos de verificación). Esto es lo que evita
   dejar recursos corriendo y generando costo residual.

## Verificaciones a confirmar antes de exponer la demo

- [ ] (P2) Modelo Bedrock habilitado en la región elegida.
- [ ] (P1) Throttling de la stage activo (rate 5 / burst 10 o el acordado).
- [ ] (P1) Rol IAM sin permisos ampliados respecto al template.
- [ ] (P1) AWS Budget con alerta creado.
- [ ] (todos) URL de la API no compartida públicamente.
- [ ] (al cerrar) `cleanup-infra.ps1` ejecutado y recursos verificados como eliminados.

> **Nota:** `scripts/deploy-infra.ps1` contiene una ruta de PATH embebida con un nombre de usuario
> local (`C:\Users\Jagt\...AWSCLIV2`). No es un riesgo de seguridad, pero es frágil entre máquinas;
> conviene que el dueño lo parametrice. Observación de código, no acción nuestra.
