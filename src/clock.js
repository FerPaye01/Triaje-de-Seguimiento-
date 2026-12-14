'use strict';

/**
 * Hora de la solicitud en ISO 8601 UTC. Todos los modulos que escriben marcas de tiempo usan esta
 * funcion, de modo que una solicitud tiene un solo reloj: el del servidor (Date.now()) o, en pruebas
 * y en dev-server, `ctx.now`. Ningun timestamp de evento proviene del cliente.
 */
function requestNowIso(ctx) {
  const ms = ctx && ctx.now != null ? ctx.now : Date.now();
  return new Date(ms).toISOString();
}

module.exports = { requestNowIso };
