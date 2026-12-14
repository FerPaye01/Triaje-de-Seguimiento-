// Recorrido E2E en navegador contra el backend LOCAL. No toca AWS ni invoca Bedrock.
//
// Arranca en este mismo proceso:
//   - dev-server.js (router real + memoryStore + Bedrock SIMULADO) en 127.0.0.1:E2E_API_PORT
//   - Vite (frontend en modo "real" apuntando a ese backend) en 127.0.0.1:E2E_APP_PORT
// ejecuta flow.js y states.js con un navegador headless y cierra ambos servidores al terminar.
// Usa puertos propios (por defecto 4100/3100) para no chocar con un `npm run dev` en marcha.
//
// Requisitos (no son dependencias del proyecto): playwright-core y un navegador instalado.
//   PLAYWRIGHT_CORE_PATH  ruta a un playwright-core instalado (si no, se resuelve 'playwright-core')
//   E2E_BROWSER_CHANNEL   canal del navegador: msedge (defecto), chrome, chromium
//   E2E_API_PORT / E2E_APP_PORT   puertos (defecto 4100 / 3100)
//   E2E_OUT               carpeta de reportes y capturas (defecto e2e/.artifacts, ignorada por git)
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(here, '..');
const frontendDir = join(repoRoot, 'frontend');
const require = createRequire(import.meta.url);

const apiPort = Number(process.env.E2E_API_PORT || 4100);
const appPort = Number(process.env.E2E_APP_PORT || 3100);
const channel = process.env.E2E_BROWSER_CHANNEL || 'msedge';
const outDir = resolve(process.env.E2E_OUT || join(here, '.artifacts'));
const apiUrl = `http://127.0.0.1:${apiPort}`;
const appUrl = `http://127.0.0.1:${appPort}/`;

function loadPlaywright() {
  const target = process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core';
  try {
    return require(target);
  } catch {
    console.error(
      `No se encontró playwright-core (${target}). Instálalo fuera del proyecto, p. ej.\n` +
        '  npm install --prefix <carpeta-herramientas> playwright-core\n' +
        'y define PLAYWRIGHT_CORE_PATH=<carpeta-herramientas>/node_modules/playwright-core'
    );
    process.exit(2);
  }
}

async function main() {
  const { chromium } = loadPlaywright();
  mkdirSync(outDir, { recursive: true });

  // Backend local. dev-server.js escucha al cargarse, en DEV_PORT y solo en 127.0.0.1.
  process.env.DEV_PORT = String(apiPort);
  const { server: apiServer } = require(join(repoRoot, 'dev-server.js'));
  await new Promise((ok) => (apiServer.listening ? ok() : apiServer.once('listening', ok)));

  // Frontend en modo real contra ese backend. vite.config.ts valida esta configuración.
  process.env.VITE_API_MODE = 'real';
  process.env.VITE_API_BASE_URL = apiUrl;
  const vite = await import(pathToFileURL(join(frontendDir, 'node_modules', 'vite', 'dist', 'node', 'index.js')).href);
  const appServer = await vite.createServer({
    root: frontendDir,
    configFile: join(frontendDir, 'vite.config.ts'),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: appPort, strictPort: true },
  });
  await appServer.listen();

  const results = [];
  try {
    for (const name of ['flow', 'states']) {
      const mod = require(join(here, `${name}.js`));
      const r = await mod.run({ chromium, channel, appUrl, apiUrl, outDir });
      results.push(r);
      console.log(`${r.name}: ${r.passed}/${r.total}`);
    }
  } finally {
    await appServer.close();
    await new Promise((ok) => apiServer.close(ok));
  }

  console.log(`Reportes en ${outDir} (flow-report.txt, states-report.txt, shots/)`);
  const failed = results.some((r) => r.passed !== r.total);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
