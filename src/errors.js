'use strict';

// Errores de dominio que los stores lanzan y los modulos traducen a HTTP.
// Mantenerlos aqui evita que la capa de persistencia conozca la envoltura HTTP.

class ConflictError extends Error {
  /**
   * @param {string} reason identificador estable del conflicto (p. ej. EVENT_ID_COLLISION)
   * @param {string} message descripcion legible
   */
  constructor(reason, message) {
    super(message);
    this.name = 'ConflictError';
    this.reason = reason;
  }
}

module.exports = { ConflictError };
