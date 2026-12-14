const { LIMITS, isValidId } = require('./validation');

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
};

function ok(data, statusCode = 200, extraHeaders = undefined) {
  return {
    statusCode,
    headers: extraHeaders ? { ...JSON_HEADERS, ...extraHeaders } : JSON_HEADERS,
    body: JSON.stringify({ data }),
  };
}

function created(data) {
  return ok(data, 201);
}

function fail(statusCode, code, message, field) {
  const error = field ? { code, message, field } : { code, message };
  return {
    statusCode,
    headers: JSON_HEADERS,
    body: JSON.stringify({ error }),
  };
}

function badRequest(message, field) {
  return fail(400, 'VALIDATION_ERROR', message, field);
}

function notFound(message = 'resource not found') {
  return fail(404, 'NOT_FOUND', message);
}

function aiError(message = 'AI service error') {
  return fail(502, 'AI_ERROR', message);
}

function conflict(message) {
  return fail(409, 'CONFLICT', message);
}

/**
 * Parsea el body JSON. Resultado: `{ ok: true, value }` o `{ ok: false, status, code, error }`.
 * Rechaza bodies mayores que LIMITS.BODY_MAX_BYTES con 413 antes de parsear.
 */
function parseJsonBody(event) {
  if (!event || event.body === undefined || event.body === null || event.body === '') {
    return { ok: true, value: {} };
  }

  try {
    const raw = event.isBase64Encoded
      ? Buffer.from(event.body, 'base64').toString('utf8')
      : event.body;

    if (typeof raw === 'object') {
      return { ok: true, value: raw };
    }

    if (Buffer.byteLength(raw, 'utf8') > LIMITS.BODY_MAX_BYTES) {
      return {
        ok: false,
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        error: `request body exceeds ${LIMITS.BODY_MAX_BYTES} bytes`,
      };
    }

    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400, code: 'VALIDATION_ERROR', error: 'request body must be a JSON object' };
    }
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, status: 400, code: 'VALIDATION_ERROR', error: 'invalid JSON body' };
  }
}

/** Respuesta HTTP para un resultado fallido de parseJsonBody. */
function failParse(parsed) {
  return fail(parsed.status || 400, parsed.code || 'VALIDATION_ERROR', parsed.error);
}

/**
 * Lee y valida `caseId` de los parametros de ruta.
 * Resultado: `{ ok: true, caseId }` o `{ ok: false, response }`.
 */
function readCaseId(event) {
  const caseId = event?.pathParameters?.caseId;
  if (!caseId) {
    return { ok: false, response: fail(400, 'VALIDATION_ERROR', 'caseId is required', 'caseId') };
  }
  if (!isValidId(caseId)) {
    return { ok: false, response: fail(400, 'VALIDATION_ERROR', 'caseId has an invalid format', 'caseId') };
  }
  return { ok: true, caseId };
}

module.exports = {
  ok,
  created,
  fail,
  badRequest,
  notFound,
  aiError,
  conflict,
  parseJsonBody,
  failParse,
  readCaseId,
};
