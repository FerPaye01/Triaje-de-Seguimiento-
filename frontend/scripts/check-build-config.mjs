// Matriz de builds reales: ejecuta `vite build` con distintas combinaciones de configuración y
// comprueba que las inválidas fallan ANTES de generar el bundle y que las válidas producen el
// artefacto esperado. Complementa las pruebas unitarias de src/config/apiConfig.test.ts.
//
// Uso: npm run test:build
// Las variables VITE_API_* se fijan explícitamente en cada caso (vacías si no aplican), así que un
// .env.local del desarrollador no altera el resultado: las variables de entorno tienen prioridad
// sobre los archivos .env en loadEnv.
// Las salidas válidas se escriben en node_modules/.cache/build-check/<caso> (ignorado por git);
// cada ejecución las reemplaza.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const viteBin = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const outBase = join(root, 'node_modules', '.cache', 'build-check');
const PROD_URL = 'https://abc123.execute-api.us-east-2.amazonaws.com';

const cases = [
  { name: 'prod-sin-config', mode: 'production', env: {}, expect: 'fail', message: 'exige VITE_API_MODE="real"' },
  { name: 'prod-mock', mode: 'production', env: { VITE_API_MODE: 'mock' }, expect: 'fail', message: 'exige VITE_API_MODE="real"' },
  { name: 'prod-real-sin-url', mode: 'production', env: { VITE_API_MODE: 'real' }, expect: 'fail', message: 'VITE_API_BASE_URL es obligatoria' },
  { name: 'prod-real-http-local', mode: 'production', env: { VITE_API_MODE: 'real', VITE_API_BASE_URL: 'http://127.0.0.1:4000' }, expect: 'fail', message: 'exige una URL https' },
  { name: 'prod-real-url-invalida', mode: 'production', env: { VITE_API_MODE: 'real', VITE_API_BASE_URL: 'api.example.com' }, expect: 'fail', message: 'no es una URL absoluta' },
  { name: 'prod-modo-desconocido', mode: 'production', env: { VITE_API_MODE: 'Real', VITE_API_BASE_URL: PROD_URL }, expect: 'fail', message: 'no es válido' },
  { name: 'prod-real-https', mode: 'production', env: { VITE_API_MODE: 'real', VITE_API_BASE_URL: `${PROD_URL}/` }, expect: 'ok', bundleIncludes: PROD_URL },
  { name: 'demo-sin-config', mode: 'demo', env: {}, expect: 'ok' },
  { name: 'demo-con-real', mode: 'demo', env: { VITE_API_MODE: 'real', VITE_API_BASE_URL: PROD_URL }, expect: 'fail', message: 'El build demo usa siempre el backend simulado' },
  { name: 'demo-con-url', mode: 'demo', env: { VITE_API_BASE_URL: PROD_URL }, expect: 'fail', message: 'El build demo no usa VITE_API_BASE_URL' },
];

function bundleText(dir) {
  const assets = join(dir, 'assets');
  if (!existsSync(assets)) return '';
  return readdirSync(assets)
    .filter((f) => f.endsWith('.js'))
    .map((f) => readFileSync(join(assets, f), 'utf8'))
    .join('\n');
}

let failures = 0;
for (const c of cases) {
  const outDir = join(outBase, c.name);
  const env = { ...process.env, VITE_API_MODE: '', VITE_API_BASE_URL: '', ...c.env };
  const res = spawnSync(process.execPath, [viteBin, 'build', '--mode', c.mode, '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error'], {
    cwd: root,
    env,
    encoding: 'utf8',
  });
  const output = `${res.stdout || ''}${res.stderr || ''}`;
  const ok = res.status === 0;
  let pass;
  let detail = '';
  if (c.expect === 'fail') {
    pass = !ok && output.includes(c.message) && !existsSync(join(outDir, 'index.html'));
    if (!pass) detail = ok ? 'el build NO falló' : `mensaje esperado no encontrado: "${c.message}"`;
  } else {
    pass = ok && existsSync(join(outDir, 'index.html'));
    if (pass && c.bundleIncludes && !bundleText(outDir).includes(c.bundleIncludes)) {
      pass = false;
      detail = `el bundle no contiene ${c.bundleIncludes}`;
    }
    if (!ok) detail = output.split('\n').slice(-8).join(' | ');
  }
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${c.name} (${c.mode}, esperado ${c.expect})${detail ? ` :: ${detail}` : ''}`);
}

console.log(`\n${cases.length - failures}/${cases.length} combinaciones correctas`);
process.exit(failures === 0 ? 0 : 1);
