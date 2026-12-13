const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
};

function ok(data, statusCode = 200) {
  return {
    statusCode,
    headers: JSON_HEADERS,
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

    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'request body must be a JSON object' };
    }
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, error: 'invalid JSON body' };
  }
}

module.exports = {
  ok,
  created,
  fail,
  badRequest,
  notFound,
  aiError,
  parseJsonBody,
};
