import type { FocusResult } from '../types/triaje';

/**
 * Serializa las llamadas de foco de UNA pestaña. Con clics rápidos (A, luego B) las solicitudes
 * podrían llegar al backend en otro orden y dejar como activo un caso que ya no está en pantalla;
 * la cola envía cada foco solo cuando terminó el anterior, así el orden de llegada coincide con el
 * orden de los clics. Un fallo no bloquea los siguientes focos.
 *
 * No agrupa ni descarta focos intermedios: si el usuario abrió B aunque fuera un instante, ese
 * cambio de caso es real y el backend debe poder registrarlo.
 */
export function createFocusQueue(focusFn: (caseId: string) => Promise<FocusResult>) {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    focus(caseId: string): Promise<FocusResult> {
      const run = tail.then(() => focusFn(caseId));
      tail = run.catch(() => undefined);
      return run;
    },
  };
}
