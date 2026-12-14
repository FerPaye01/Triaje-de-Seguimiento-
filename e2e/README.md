# Recorrido E2E en navegador (local)

Prueba la UI real en un navegador headless contra el backend **local**: `dev-server.js` (router real, `memoryStore`, Bedrock **simulado**). No toca AWS, no invoca Bedrock y no necesita credenciales.

| Script | Qué comprueba |
|---|---|
| `flow.js` | Recorrido completo (54 comprobaciones): validación del formulario, crear caso, triaje, completar subtareas, foco y `context_switch` (incluida una segunda pestaña), analítica, presión operativa, recomendaciones, resolver, recarga. Asume un backend vacío. |
| `states.js` | Estados de error, carga y vacío (30 comprobaciones): API caída, 400/404/502 simulados en el navegador, recomendaciones largas, analítica sin datos, vista móvil. |
| `run.mjs` | Arranca backend (`127.0.0.1:4100`) y frontend en modo `real` (`127.0.0.1:3100`) dentro del mismo proceso de Node que ejecuta las pruebas, corre ambos scripts y cierra los servidores al terminar (no deja procesos sueltos). |

## Requisitos (no son dependencias del proyecto)

- `playwright-core` instalado **fuera** del proyecto, para no añadir una dependencia al `package.json`:
  ```powershell
  npm install --prefix <carpeta-herramientas> playwright-core
  $env:PLAYWRIGHT_CORE_PATH = "<carpeta-herramientas>/node_modules/playwright-core"
  ```
  Si `playwright-core` ya se resuelve desde el repo, no hace falta `PLAYWRIGHT_CORE_PATH`.
- Microsoft Edge instalado (por defecto) o Chrome/Chromium (`E2E_BROWSER_CHANNEL=chrome`).
- Dependencias del backend y del frontend instaladas (`npm ci` en la raíz y en `frontend/`).

## Ejecución

```powershell
node e2e/run.mjs
```

Variables opcionales: `E2E_API_PORT` (4100), `E2E_APP_PORT` (3100), `E2E_BROWSER_CHANNEL` (`msedge`), `E2E_OUT` (`e2e/.artifacts`, ignorada por git). Usa puertos propios para no chocar con un `npm run dev` en marcha. Código de salida 0 solo si todas las comprobaciones pasan; los reportes (`flow-report.txt`, `states-report.txt`) y las capturas quedan en `E2E_OUT`.

## Alcance

Demuestra la integración frontend ↔ HTTP ↔ router ↔ módulos con `memoryStore`. **No** demuestra nada sobre DynamoDB ni Bedrock (ver `docs/store-guarantees.md`). No forma parte de `npm test` porque necesita un navegador y una herramienta externa.
