import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ApiConfigError,
  buildTargetFor,
  resolveApiConfig,
  runtimeTargetFor,
  type BuildTarget,
} from './apiConfig';

const PROD_URL = 'https://abc123.execute-api.us-east-2.amazonaws.com';

function issuesOf(env: Record<string, string>, target: BuildTarget): string[] {
  try {
    resolveApiConfig(env, target);
  } catch (err) {
    assert.ok(err instanceof ApiConfigError, 'debe lanzar ApiConfigError');
    return err.issues;
  }
  return [];
}

test('targets: serve = development; build demo = demo; cualquier otro build = production', () => {
  assert.equal(buildTargetFor('serve', 'development'), 'development');
  assert.equal(buildTargetFor('serve', 'demo'), 'development');
  assert.equal(buildTargetFor('build', 'production'), 'production');
  assert.equal(buildTargetFor('build', 'demo'), 'demo');
  assert.equal(buildTargetFor('build', 'staging'), 'production');
  assert.equal(runtimeTargetFor({ DEV: true, MODE: 'development' }), 'development');
  assert.equal(runtimeTargetFor({ DEV: false, MODE: 'production' }), 'production');
  assert.equal(runtimeTargetFor({ DEV: false, MODE: 'demo' }), 'demo');
  assert.equal(runtimeTargetFor({ DEV: false, MODE: 'otro' }), 'production');
});

// Matriz: [target, VITE_API_MODE, VITE_API_BASE_URL, resultado esperado]
// resultado: { mode, baseUrl } si es válida, o un fragmento del error.
const matrix: Array<[BuildTarget, string | undefined, string | undefined, { mode: 'real' | 'mock'; baseUrl: string } | string]> = [
  // development: comportamiento local conservado (mock por defecto)
  ['development', undefined, undefined, { mode: 'mock', baseUrl: '' }],
  ['development', 'mock', undefined, { mode: 'mock', baseUrl: '' }],
  ['development', 'mock', PROD_URL, { mode: 'mock', baseUrl: '' }],
  ['development', 'real', 'http://127.0.0.1:4000', { mode: 'real', baseUrl: 'http://127.0.0.1:4000' }],
  ['development', 'real', 'http://localhost:4000/', { mode: 'real', baseUrl: 'http://localhost:4000' }],
  ['development', 'real', `${PROD_URL}/prod/`, { mode: 'real', baseUrl: `${PROD_URL}/prod` }],
  ['development', 'real', undefined, 'VITE_API_BASE_URL es obligatoria'],
  ['development', 'real', 'http://api.example.com', 'http solo se permite para localhost'],
  ['development', undefined, PROD_URL, 'VITE_API_MODE no'],
  ['development', 'remote', undefined, 'no es válido'],
  // production: API real obligatoria y https
  ['production', 'real', PROD_URL, { mode: 'real', baseUrl: PROD_URL }],
  ['production', 'real', `  ${PROD_URL}//  `, { mode: 'real', baseUrl: PROD_URL }],
  ['production', undefined, undefined, 'exige VITE_API_MODE="real"'],
  ['production', 'mock', undefined, 'npm run build:demo'],
  ['production', undefined, PROD_URL, 'exige VITE_API_MODE="real"'],
  ['production', 'real', undefined, 'VITE_API_BASE_URL es obligatoria'],
  ['production', 'real', '', 'VITE_API_BASE_URL es obligatoria'],
  ['production', 'real', 'http://127.0.0.1:4000', 'exige una URL https'],
  ['production', 'real', 'api.example.com', 'no es una URL absoluta'],
  ['production', 'real', '/api', 'no es una URL absoluta'],
  ['production', 'real', 'ftp://api.example.com', 'debe usar https'],
  ['production', 'real', 'https://user:pass@api.example.com', 'usuario ni contraseña'],
  ['production', 'real', `${PROD_URL}?stage=prod`, 'query string'],
  ['production', 'REAL', PROD_URL, 'no es válido'],
  // demo: siempre mock y explícito
  ['demo', undefined, undefined, { mode: 'mock', baseUrl: '' }],
  ['demo', 'mock', undefined, { mode: 'mock', baseUrl: '' }],
  ['demo', 'real', PROD_URL, 'usa siempre el backend simulado'],
  ['demo', undefined, PROD_URL, 'no usa VITE_API_BASE_URL'],
];

for (const [target, mode, url, expected] of matrix) {
  const label = `${target} | VITE_API_MODE=${mode ?? '(sin definir)'} | VITE_API_BASE_URL=${url ?? '(sin definir)'}`;
  test(`config: ${label}`, () => {
    const env: Record<string, string> = {};
    if (mode !== undefined) env.VITE_API_MODE = mode;
    if (url !== undefined) env.VITE_API_BASE_URL = url;
    if (typeof expected === 'string') {
      const issues = issuesOf(env, target);
      assert.ok(issues.some((i) => i.includes(expected)), `se esperaba "${expected}" en ${JSON.stringify(issues)}`);
    } else {
      assert.deepEqual(resolveApiConfig(env, target), { target, ...expected });
    }
  });
}

test('config: el error reúne todos los problemas y nombra el build', () => {
  const issues = issuesOf({ VITE_API_MODE: 'mock' }, 'production');
  assert.equal(issues.length, 2, JSON.stringify(issues));
  assert.throws(() => resolveApiConfig({}, 'production'), /build "production"/);
});

test('config: ninguna combinación inválida devuelve modo mock en producción', () => {
  for (const mode of [undefined, '', 'mock', 'real', 'x']) {
    for (const url of [undefined, '', 'http://127.0.0.1:4000', PROD_URL]) {
      const env: Record<string, string> = {};
      if (mode !== undefined) env.VITE_API_MODE = mode;
      if (url !== undefined) env.VITE_API_BASE_URL = url;
      try {
        const cfg = resolveApiConfig(env, 'production');
        assert.equal(cfg.mode, 'real');
        assert.match(cfg.baseUrl, /^https:\/\//);
      } catch (err) {
        assert.ok(err instanceof ApiConfigError);
      }
    }
  }
});
