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
| Lambda `triage-api` | nodejs22.x, 512 MB, timeout 30s | ¿Config real coincide? |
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

- **Declarado en el código (comprobado en el repositorio):** `us.amazon.nova-2-lite-v1:0` (Amazon Nova 2 Lite,
  perfil de inferencia `us.`) como default de `deploy-infra.ps1` y `.env.example`. Antes era Claude 3.5 Sonnet.
  `bedrock.js` usa la API Converse (formato común entre proveedores) y toma el primer bloque `text`.
  Aun así el modelo NO es intercambiable: el IAM y el template solo admiten Nova 2 Lite (lista cerrada, ver §7).
- **Costo:** Bedrock **cobra por tokens de entrada/salida**. No se verificaron tarifas vigentes de Nova 2 Lite: las confirma el propietario.
  Es el ÚNICO servicio con costo relevante por uso.
- **Requiere verificación del propietario de AWS (NO confirmado desde el código):** que `us.amazon.nova-2-lite-v1:0`
  esté disponible y habilitado en la cuenta y en `us-east-2` (y en las regiones destino del perfil `us.`); si no,
  triaje/recomendaciones degradan a 502 AI_ERROR (comprobado en código).

## 7. IAM — alcance del rol

- **Comprobado (permiso mínimo correcto):** el rol concede exactamente:
  - `logs:*` (CreateLogGroup/Stream, PutLogEvents) sobre `*`
  - `dynamodb:{PutItem,GetItem,Query,UpdateItem,ConditionCheckItem}` restringido al ARN de `triage_app`
    (`TransactWriteItems` se autoriza con la acción de cada operación que contiene: PutItem, UpdateItem y,
    para el `ConditionCheck` del foco, ConditionCheckItem)
  - **Corrección (cierre de la etapa 2):** esta auditoría daba el rol por correcto, pero faltaba
    `ConditionCheckItem`; `POST /cases/{caseId}/focus` habría fallado con AccessDenied. Se añadió al template
    y `tests/deployInfraConsistency.test.js` comprueba ahora que cada operación de `dynamoStore` tenga su acción.
    Sigue sin verificarse contra el rol desplegado.
  - `bedrock:InvokeModel` **restringido a Nova 2 Lite**: ARN del perfil de inferencia `${BedrockModelId}` más
    `foundation-model/amazon.nova-2-lite-v1:0` en cualquier región (lo exige el perfil `us.`). `BedrockModelId`
    tiene lista cerrada (`AllowedValues` en CloudFormation y `ValidateSet` en el script), y
    `tests/deployInfraConsistency.test.js` verifica que ambas listas y el IAM coincidan.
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

- [ ] (P2 / propietario AWS) `us.amazon.nova-2-lite-v1:0` disponible y habilitado en la cuenta y región elegida (no verificado desde el código).
- [ ] (P1) Throttling de la stage activo (rate 5 / burst 10 o el acordado).
- [ ] (P1) Rol IAM sin permisos ampliados respecto al template.
- [ ] (P1) AWS Budget con alerta creado.
- [ ] (todos) URL de la API no compartida públicamente.
- [ ] (al cerrar) `cleanup-infra.ps1` ejecutado y recursos verificados como eliminados.

> **Nota:** la ruta de PATH embebida con un nombre de usuario local (`C:\Users\Jagt\...AWSCLIV2`) que
> tenían los scripts se eliminó en la preparación del PR (ver R-PATH).

---

## Preparación para despliegue (auditoría final, 14 dic 2026)

> Método: validación local completa más lectura estática de `scripts/*.ps1`. **No se desplegó nada, no
> se ejecutaron scripts de infraestructura, no se invocó Bedrock real ni se modificó ningún recurso AWS.**

### A. Funciona y está demostrado localmente

| Qué | Cómo se demostró |
|---|---|
| Backend completo (casos, triaje, foco y eventos, analítica, presión operativa, recomendaciones) | `npm test`: 253 pruebas, 252 pasan, 1 omitida (DynamoDB Local), con `memoryStore`, cliente DynamoDB simulado y Bedrock simulado. Qué demuestra cada nivel: `docs/store-guarantees.md` |
| Contrato Converse de `bedrock.js` (modelId, inferenceConfig, `stopReason`, JSON inválido, errores del cliente) | `tests/bedrockConverse.test.js` y afines, con cliente simulado |
| Coherencia modelo ↔ IAM ↔ parámetros del template | `tests/deployInfraConsistency.test.js` (lectura estática del script) |
| Frontend | 67 pruebas (unitarias, matriz de configuración, render de estados), `tsc --noEmit` limpio; `npm run test:build`: 10/10 combinaciones de build reales (producción exige API real https; demo explícita) |
| Integración frontend ↔ backend desde la UI real | `node e2e/run.mjs` (Edge headless contra `vite` en modo `real` + `dev-server.js`): 54/54 comprobaciones (crear caso, validación, triaje, prioridad/subtareas/borrador, completar subtareas, foco y `context_switch` con dos pestañas, indicadores, presión operativa, recomendaciones, resolver y ver actualizaciones, recarga) |
| Estados de carga, error y vacío | 30/30 comprobaciones con fallos de red, respuestas 400/404/502 simuladas y recomendaciones largas |
| Repositorio | Sin secretos ni `.env` versionados (historial incluido); `node_modules`/`dist` ignorados; lockfiles consistentes (`npm ci` limpio) |

### B. Implementado pero NO validado contra servicios reales

- **Lambda + API Gateway:** el handler y el router se prueban con eventos simulados; no se ha invocado la Lambda desplegada ni se han verificado los CORS/throttling reales.
- **DynamoDB:** `dynamoStore` (incluidas las transacciones `TransactWriteItems` de creación, subtarea y foco) se prueba con un cliente simulado y, para el token de idempotencia, con el SDK real contra un servidor local falso; nunca contra DynamoDB Local ni la tabla real. Pendientes concretos en `docs/store-guarantees.md`.
- **Bedrock / Nova 2 Lite:** la forma de la petición y de la respuesta Converse está simulada. No se ha comprobado la calidad del JSON que devuelve el modelo real, ni si `maxTokens: 1000` alcanza.
- **Scripts de despliegue:** solo lectura estática; nunca ejecutados en esta revisión.

### C. Depende de configuración o autorización del propietario de AWS

1. Habilitar `us.amazon.nova-2-lite-v1:0` en la cuenta y en `us-east-2` (y regiones destino del perfil `us.`).
2. Autorizar y ejecutar `deploy-infra.ps1` (crea DynamoDB, IAM, Lambda, HTTP API y bucket S3 de código).
3. Crear un **AWS Budget** con alerta (el template no lo crea).
4. Decidir y crear el **hosting del frontend** (S3 privado + CloudFront con OAC, según el diseño): **no existe** en el template ni en ningún script.
5. Con la URL de la API ya creada, construir el frontend con `VITE_API_MODE=real` y `VITE_API_BASE_URL=<url https>` (`npm run build` se detiene si faltan o son inválidas).
6. Restringir `AllowOrigins` de CORS al dominio de CloudFront cuando exista.
7. Confirmar que el rol IAM y el throttling desplegados coinciden con el template.

### D. Riesgos técnicos y de costo pendientes

| ID | Riesgo | Severidad | Recomendación |
|---|---|---|---|
| C1 | `/recommendations` invoca Bedrock en cada llamada y la API es pública (sin auth, CORS `*`); el throttling (5 rps) limita la tasa, no el total diario | Alta | Budget con alerta; concurrencia reservada en la Lambda o límite menor en esa ruta; cachear por ventana de tiempo |
| C2 | Sin AWS Budget en el template | Alta | Crear Budget antes de exponer la URL |
| R-FE | Sin hosting del frontend: el producto no es accesible para usuarios finales tras `deploy-infra.ps1` | Alta (bloqueante para demo pública) | Definir S3 + CloudFront (tareas 9.3 / 12.3) |
| R-BUILD | ~~El build sin `VITE_API_MODE=real` publica datos simulados sin error visible~~ **Resuelto en la etapa 3:** `npm run build` exige API real con URL https y se detiene si falta; la demo con datos simulados requiere `npm run build:demo`. Verificado con `npm run test:build` (10 combinaciones) | Resuelto | Al publicar, comprobar igualmente la etiqueta "API real" |
| R-EV | ~~`POST /events` acepta cualquier tipo de evento y `occurredAt` arbitrario desde cualquier cliente; se pueden falsear indicadores~~ **Resuelto en la etapa 2 (ADR-001):** la ruta se retiró y el backend genera los tres tipos con hora del servidor. Riesgo residual: sin autenticación, cualquiera que conozca la URL puede llamar `POST /cases/{caseId}/focus` y generar cambios de contexto reales para el usuario demo | Baja (residual; ver autenticación) | Autenticación y autorización por usuario antes de una publicación pública. Si el stack antiguo está desplegado, actualizarlo elimina la ruta `POST /events` (CloudFormation borra `EventsRoute` y crea `FocusRoute`) |
| R-LAMBDA-PKG | ~~`deploy-lambda.ps1` corría `npm ci` sin `package-lock.json` y caía a `npm install`; `deploy-infra.ps1` copiaba el `node_modules` del desarrollador~~ **Corregido (preparación del PR):** ambos usan `New-LambdaPackage` (`scripts/common.ps1`): `src/` + `package.json` + `package-lock.json` y `npm ci --omit=dev`; sin lockfile o si `npm ci` falla, el script se detiene | Corregido, verificación local pendiente | — |
| R-PS | ~~Los `try/catch` alrededor de comandos `aws` no detectaban fallos (un `create-stack` o `wait` fallido terminaba con "✓ … exitosamente")~~ **Corregido:** todos los comandos `aws` pasan por `Invoke-Aws`, que decide por `$LASTEXITCODE`; los casos esperados ("no existe", "sin cambios", 404 del bucket) se tratan de forma explícita. También: `create-bucket` en `us-east-1`, stacks en `ROLLBACK_COMPLETE` o con operación en curso | Corregido, verificación local pendiente | Probar en una cuenta de prueba |
| R-ZIP | `Compress-Archive` de Windows PowerShell 5.1 escribe las rutas del zip con `\` (comprobado localmente: `src\modules\a.js`). En Lambda (Linux) el handler `src/handler.handler` no se encontraría (`Runtime.ImportModuleError`) | Alta (bloqueante para desplegar desde Windows PowerShell 5.1) | **Corregido:** `New-ZipFromDirectory` escribe las entradas con `/` |
| R-DATA | `cleanup-infra.ps1` borra el stack y, con él, la tabla DynamoDB (sin `DeletionPolicy`): los datos se pierden | Baja (intencional post-demo) | Exportar datos si se necesitan antes de limpiar |
| C3 | Logs sin retención | Baja | Retención de 7 días en el log group |
| R-TS | TypeScript del frontend sin `strict` | Baja | Activarlo fuera de esta entrega |
| R-DEV | El script `dev` del frontend escucha en `0.0.0.0` (expone el servidor de desarrollo en la red local) | Baja | Usar `--host 127.0.0.1` salvo necesidad |
| R-AUTH | Sin autenticación: identidad demo compartida; cualquiera con la URL lee y modifica todos los casos y genera cambios de contexto | Alta (bloqueante para publicación pública) | Autorizador JWT y `userId` del token (ver `docs/identity.md`) |
| R-DDB | Condiciones, transacciones e intercalado real sin verificar contra DynamoDB (Local ni real) | Media | Ejecutar la suite de contrato con DynamoDB Local y el recorrido en una cuenta de prueba (ver `docs/store-guarantees.md`) |
| R-LOGS | Permisos de logs sobre `Resource: '*'` | Baja | Acotar al ARN del log group de la Lambda |
| R-PATH | ~~Los scripts PowerShell añadían al `PATH` una ruta de AWS CLI de un equipo concreto (`C:\Users\Jagt\...`)~~ **Corregido:** se eliminó; los scripts comprueban que `aws` y `npm` estén en el `PATH` y, si no, indican cómo instalarlos | Corregido | — |
| R-TEMPLATE-ENC | El template de `deploy-infra.ps1` contiene acentos y el archivo es UTF-8 sin BOM: ejecutado con Windows PowerShell 5.1 (que lo lee como ANSI), las descripciones del stack y de la Lambda se verían como "AnalÃ­tica". No afecta al funcionamiento (el parser de PS 5.1 no da errores) | Baja (cosmético) | Si molesta, quitar los acentos de las descripciones del template; no se tocó para no modificar la infraestructura |
| R-CODE-UPDATE | Actualizar un stack existente no redespliega el código de la Lambda (misma clave S3) | Media (procedimiento) | Documentado: tras `deploy-infra.ps1` sobre un stack existente, ejecutar `deploy-lambda.ps1`; el script lo avisa |

No se estiman costos en dólares: no se verificaron tarifas vigentes de Nova 2 Lite ni volúmenes esperados.

### E. Nivel de preparación al cierre de la integración (etapa 4)

| Objetivo | Estado | Falta |
|---|---|---|
| **Demostración local** (`dev-server.js` + frontend, o `npm run build:demo`) | Lista. Recorrido completo verificado en navegador con memoryStore y Bedrock simulado | Nada bloqueante. Las respuestas de IA son simuladas (`[SIMULADO-DEV]`) |
| **Despliegue controlado en AWS** (cuenta de prueba, URL no compartida) | Código y template preparados; nada ejecutado contra AWS | Autorización del propietario; habilitar Nova 2 Lite; Budget con alerta; desplegar; recorrer todas las rutas con el rol real (en particular el foco y `ConditionCheckItem`); validar condiciones y transacciones (idealmente antes con DynamoDB Local); corregir R-LAMBDA-PKG y R-PS; construir el frontend con `npm run build` y la URL https; revisar CORS y throttling desplegados |
| **Publicación pública** | No apta | Todo lo anterior, más: autenticación y autorización por usuario (R-AUTH); hosting S3 + CloudFront (R-FE); CORS restringido al dominio; límites de costo para Bedrock (C1/C2); retención de logs (C3) |
