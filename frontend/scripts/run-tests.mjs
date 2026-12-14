// Ejecuta todas las pruebas *.test.ts y *.test.tsx de src/ con el runner de Node + tsx.
// Existe porque Node 20.19 (minimo soportado por Vite 8) no acepta globs en `node --test`.
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

function findTests(dir) {
  const found = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) found.push(...findTests(full));
    else if (entry.endsWith('.test.ts') || entry.endsWith('.test.tsx')) found.push(relative(root, full));
  }
  return found;
}

const files = findTests(join(root, 'src')).sort();
if (files.length === 0) {
  console.error('No se encontraron pruebas *.test.ts en src/');
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', ...files], {
  cwd: root,
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
