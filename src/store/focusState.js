'use strict';

// Estado de foco por usuario (caso activo). Lo comparten dynamoStore y memoryStore para que
// ambos apliquen exactamente la misma regla.
//
// Item: PK = USER#<userId>, SK = STATE#focus
//   { userId, activeCaseId, activeSince, version }
// - activeSince: instante del ultimo context_switch (o de la primera creacion de caso si aun no
//   hubo ninguno). Una creacion cambia activeCaseId pero no activeSince, para que el orden de los
//   context_switch no dependa del reloj de la instancia que creo el caso.
// - version: contador para concurrencia optimista; cada escritura lo incrementa.

const FOCUS_STATE_SK = 'STATE#focus';

// Intentos de la operacion de foco cuando otra escritura cambia el estado entre la lectura y
// la transaccion (otra pestana, creacion de caso).
const MAX_FOCUS_ATTEMPTS = 3;

/**
 * Instante del nuevo context_switch: la hora del servidor, pero nunca anterior ni igual al cambio
 * previo. Asi el orden por occurredAt de los context_switch coincide con el orden en que se
 * confirmaron, aunque los relojes de dos instancias Lambda difieran unos milisegundos.
 */
function nextFocusInstant(nowIso, previousIso) {
  const now = Date.parse(nowIso);
  const prev = previousIso ? Date.parse(previousIso) : NaN;
  const t = Number.isFinite(prev) && prev >= now ? prev + 1 : now;
  return new Date(t).toISOString();
}

module.exports = { FOCUS_STATE_SK, MAX_FOCUS_ATTEMPTS, nextFocusInstant };
