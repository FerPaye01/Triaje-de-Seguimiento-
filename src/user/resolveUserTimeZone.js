// resolveUserTimeZone.js
// Resuelve la zona horaria IANA EFECTIVA de un usuario.
//
// Estado actual (MVP): no hay tabla de usuarios ni autenticacion. Esta funcion devuelve la
// zona por defecto del sistema (ctx.defaultTimeZone). La firma y el punto de resolucion quedan
// listos para que, al incorporar perfiles persistidos, solo cambie el CUERPO de esta funcion
// (p.ej. leer un item USER#<id> con su timeZone) sin tocar la logica de los indicadores.
//
// Principio: los modulos de analitica NO deben leer una zona global; piden la zona efectiva aqui.
'use strict';

/**
 * @param {string} userId - identificador del usuario (hoy, el demo user).
 * @param {{ defaultTimeZone?: string }} ctx - contexto del request.
 * @returns {string} zona IANA efectiva (p.ej. 'America/Bogota', 'America/Lima').
 *
 * Hoy: siempre el default del sistema. No asume que todos los usuarios comparten zona;
 * simplemente aun no hay fuente por-usuario. Cuando exista, se resuelve aqui por userId.
 */
function resolveUserTimeZone(userId, ctx = {}) {
  // Punto de extension futuro: si ctx trae un perfil ya cargado, preferir su zona.
  // Ejemplo (no activo): if (ctx.userProfile?.timeZone) return ctx.userProfile.timeZone;
  return ctx.defaultTimeZone || 'America/Bogota';
}

module.exports = { resolveUserTimeZone };
