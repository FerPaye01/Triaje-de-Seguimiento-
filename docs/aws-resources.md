# AWS Resources — Registro y control de costos

> Región única acordada por el equipo (vía `AWS_REGION`). Registrar aquí cada recurso creado: nombre, propósito, responsable, cómo se prueba y cómo se apaga.
> AWS Budgets = ALERTA (USD 10 y USD 25), NO freno automático del gasto.
> Créditos disponibles no son excusa para desperdiciar recursos.

## Servicios del MVP

| Servicio | Propósito | Config mínima | Permisos IAM | Factores de costo | Prueba mínima | Evitar costos residuales | Responsable |
|---|---|---|---|---|---|---|---|
| DynamoDB | Almacén único (casos, eventos, triaje) | Tabla `triage_app`, On-Demand, PK+SK | CRUD sobre ARN de la tabla | Request On-Demand + almacenamiento | PutItem/Query de prueba | Borrar la tabla al terminar | P1 |
| Lambda | Monolito `api` | Runtime `nodejs22.x`, handler, 512 MB, timeout 30 s (template) | Ejecución + DynamoDB + Bedrock + Logs | Invocaciones + GB-s | Invocar con evento de prueba | Borrar función y rol | P1 |
| API Gateway HTTP API | Exponer la API | Rutas → Lambda, CORS, **throttling de stage (rate+burst)** | Invocar Lambda | Por solicitud | `curl` a cada ruta; probar 429 al exceder | Borrar la API | P1 |
| Bedrock | Triaje y recomendaciones | Modelo habilitado en la región | `bedrock:InvokeModel` sobre el modelo | Tokens de entrada/salida | 1 invocación de triaje | Controlar invocaciones (solo bajo demanda + reutilización + throttling) | P2 |
| S3 | Hospedar frontend estático | Bucket privado (origen) | Acceso vía CloudFront OAC | Almacenamiento + requests | Subir y servir index | Vaciar y borrar bucket | P4 |
| CloudFront | Distribuir frontend | Distribución con origen S3 (OAC) | — | Transferencia de salida | Abrir URL de distribución | Deshabilitar y borrar distribución | P4 |
| CloudWatch Logs | Diagnóstico | Grupo de logs de la Lambda | `PutLogEvents` | Ingesta + retención | Ver un log de prueba | Borrar grupo de logs | Todos |
| AWS Budgets | Alertas de costo | Presupuesto con alertas 10/25 USD | — | Sin costo relevante | Confirmar que llega la alerta | Dejar o borrar al final | P1 |
| EventBridge (OPCIONAL) | Revisión programada de estancados (fuera de MVP) | Regla schedule → Lambda | Invocar Lambda | Por invocación | — | Borrar la regla | P3 |

## Control de consumo de Bedrock y protección de la API pública

La API es pública y sin autenticación. Barreras de control (de más simple a opcional):

1. **Throttling de la stage del API Gateway HTTP API** (rate + burst) — barrera principal para TODA la API. Responde `429 TOO_MANY_REQUESTS` al exceder. Solo configuración, sin código.
2. **Reutilización de triaje** — un caso ya triado no reinvoca Bedrock.
3. **Invocación solo bajo demanda** — Bedrock nunca se llama en bucles ni en el cálculo de analítica.
4. Contador propio por ventana de tiempo = OPCIONAL, se omite en el MVP por simplicidad.

Esto reduce tokens de Bedrock (costo) y se alinea con Budgets como alerta.

## Comprobaciones técnicas iniciales (antes de programar)

1. **(P2, PRIMERA)** Verificar acceso y habilitación del modelo Bedrock en la región elegida. No bloquea el diseño: si falla, el sistema degrada con error de IA `502`.
2. **(Todos)** Confirmar que los 4 pueden iniciar sesión en AWS en la MISMA región, abrir Kiro y clonar el repo.
3. **(P1)** Confirmar alertas de AWS Budgets en USD 10 y USD 25, y configurar throttling de stage.

## Seguridad (obligatorio)

- IAM de permiso mínimo. NADA de permisos administrativos generales.
- Sin secretos ni credenciales en GitHub, frontend, prompts o capturas.
- Config sensible por variables de entorno, no hardcodeada: `AWS_REGION`, `BEDROCK_MODEL_ID`, `TABLE_NAME`, `STALLED_THRESHOLD_MINUTES`, `DISPLAY_TIMEZONE`.

## Checklist de apagado al terminar la demo

- [ ] Borrar función Lambda `api` y su rol IAM.
- [ ] Borrar la tabla DynamoDB `triage_app`.
- [ ] Vaciar y borrar el bucket S3.
- [ ] Deshabilitar y borrar la distribución CloudFront.
- [ ] Borrar el grupo de logs de CloudWatch.
- [ ] Borrar la API HTTP de API Gateway.
- [ ] Verificar que no queden distribuciones activas ni logs acumulándose.
- [ ] Revisar el gasto real en AWS Budgets.
