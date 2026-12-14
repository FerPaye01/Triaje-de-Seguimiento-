'use strict';

// Limites de entrada. Se eligen para que ningun valor valido pueda romper las restricciones de
// DynamoDB (SK <= 1024 bytes, item <= 400 KB) ni inflar el prompt de Bedrock.
const LIMITS = Object.freeze({
  NOTE_MAX_CHARS: 4000,
  BODY_MAX_BYTES: 16 * 1024,
  ID_MAX_CHARS: 100,
  IDEMPOTENCY_KEY_MIN_CHARS: 8,
  IDEMPOTENCY_KEY_MAX_CHARS: 128,
  SESSION_ID_MAX_CHARS: 100,
});

// Ids de caso y de subtarea: alfanumericos, guion y guion bajo. Cubre los formatos existentes
// (`case-<ts>-<rand>`, `case-<hex>`, `st-1`) y excluye separadores de clave como `#`.
const ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_.:-]+$/;

function isValidId(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= LIMITS.ID_MAX_CHARS
    && ID_PATTERN.test(value);
}

function isValidIdempotencyKey(value) {
  return typeof value === 'string'
    && value.length >= LIMITS.IDEMPOTENCY_KEY_MIN_CHARS
    && value.length <= LIMITS.IDEMPOTENCY_KEY_MAX_CHARS
    && IDEMPOTENCY_KEY_PATTERN.test(value);
}

function isValidSessionId(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= LIMITS.SESSION_ID_MAX_CHARS
    && ID_PATTERN.test(value);
}

/** Cabecera HTTP sin distinguir mayusculas (API Gateway v2 ya las entrega en minusculas). */
function getHeader(event, name) {
  const headers = event?.headers || {};
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

module.exports = {
  LIMITS,
  isValidId,
  isValidIdempotencyKey,
  isValidSessionId,
  getHeader,
};
