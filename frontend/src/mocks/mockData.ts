import { DEMO_USER_ID } from '../config/config';
import type { ActivityEvent, CaseItem } from '../types/triaje';
import { nowUtcIso } from '../utils/time';

export function createInitialMockSeed(anchorMs: number = Date.now()): {
  cases: CaseItem[];
  events: ActivityEvent[];
} {
  const minsAgo = (m: number) => nowUtcIso(anchorMs - m * 60 * 1000);

  const cases: CaseItem[] = [
    {
      caseId: 'case-0a12',
      userId: DEMO_USER_ID,
      note: 'Cliente reporta cobro duplicado en la factura mensual #8842 tras reintento de pago con tarjeta corporativa.',
      status: 'open',
      priority: 'High',
      createdAt: minsAgo(180),
      updatedAt: minsAgo(8),
      subtasks: [
        { id: 'st-1', text: 'Verificar doble cargo en pasarela de pagos con ID #8842', done: true },
        { id: 'st-2', text: 'Validar estado de conciliación bancaria en módulo contable', done: true },
        { id: 'st-3', text: 'Emitir nota de crédito por el cargo duplicado y notificar al cliente', done: false },
      ],
      triageResult: {
        priority: 'High',
        subtasks: [
          { id: 'st-1', text: 'Verificar doble cargo en pasarela de pagos con ID #8842', done: true },
          { id: 'st-2', text: 'Validar estado de conciliación bancaria en módulo contable', done: true },
          { id: 'st-3', text: 'Emitir nota de crédito por el cargo duplicado y notificar al cliente', done: false },
        ],
        customerUpdateDraft:
          'Hola, estamos revisando el doble cargo registrado en la factura #8842. Ya confirmamos la transacción en pasarela y procesaremos la devolución correspondiente en las próximas horas.',
      },
    },
    {
      caseId: 'case-0b55',
      userId: DEMO_USER_ID,
      note: 'Demora en sincronización de inventario del almacén norte; el stock disponible en portal muestra desfase de 4 horas.',
      status: 'open',
      priority: 'High',
      createdAt: minsAgo(150),
      updatedAt: minsAgo(36),
      subtasks: [
        { id: 'st-1', text: 'Revisar última ejecución de la sincronización del almacén norte', done: true },
        { id: 'st-2', text: 'Comprobar cola de movimientos pendientes en el conector de inventario', done: false },
        { id: 'st-3', text: 'Ejecutar actualización manual y confirmar conteo de referencias críticas', done: false },
      ],
      triageResult: {
        priority: 'High',
        subtasks: [
          { id: 'st-1', text: 'Revisar última ejecución de la sincronización del almacén norte', done: true },
          { id: 'st-2', text: 'Comprobar cola de movimientos pendientes en el conector de inventario', done: false },
          { id: 'st-3', text: 'Ejecutar actualización manual y confirmar conteo de referencias críticas', done: false },
        ],
        customerUpdateDraft:
          'Hola, detectamos una demora en la actualización del inventario del almacén norte. Nuestro equipo operativo está validando la cola de sincronización para restablecer los saldos exactos.',
      },
    },
    {
      caseId: 'case-0c89',
      userId: DEMO_USER_ID,
      note: 'Solicitud de ampliación de límite de usuarios para cuenta empresarial Andes Logística (de 15 a 30 licencias).',
      status: 'open',
      priority: null,
      createdAt: minsAgo(12),
      updatedAt: minsAgo(12),
      subtasks: [],
    },
    {
      caseId: 'case-0d31',
      userId: DEMO_USER_ID,
      note: 'Error 403 intermitente al descargar reportes de auditoría desde perfiles de supervisión regional.',
      status: 'open',
      priority: 'Medium',
      createdAt: minsAgo(110),
      updatedAt: minsAgo(48),
      subtasks: [
        { id: 'st-1', text: 'Inspeccionar matriz de permisos del rol Supervisión Regional', done: false },
        { id: 'st-2', text: 'Reproducir descarga de auditoría con usuario de perfil equivalente', done: false },
      ],
      triageResult: {
        priority: 'Medium',
        subtasks: [
          { id: 'st-1', text: 'Inspeccionar matriz de permisos del rol Supervisión Regional', done: false },
          { id: 'st-2', text: 'Reproducir descarga de auditoría con usuario de perfil equivalente', done: false },
        ],
        customerUpdateDraft:
          'Hola, recibimos tu reporte sobre el error 403 al exportar reportes de auditoría. Estamos verificando los permisos asignados al perfil de supervisión regional para habilitar el acceso.',
      },
    },
    {
      caseId: 'case-0e74',
      userId: DEMO_USER_ID,
      note: 'Actualización de correo de facturación electrónica y certificado tributario para proveedor Salud Integral.',
      status: 'resolved',
      priority: 'Low',
      createdAt: minsAgo(240),
      updatedAt: minsAgo(90),
      subtasks: [
        { id: 'st-1', text: 'Verificar registro y certificado tributario adjunto', done: true },
        { id: 'st-2', text: 'Actualizar buzón de facturación en ficha del cliente', done: true },
        { id: 'st-3', text: 'Enviar confirmación de cambio al contacto administrativo', done: true },
      ],
      triageResult: {
        priority: 'Low',
        subtasks: [
          { id: 'st-1', text: 'Verificar registro y certificado tributario adjunto', done: true },
          { id: 'st-2', text: 'Actualizar buzón de facturación en ficha del cliente', done: true },
          { id: 'st-3', text: 'Enviar confirmación de cambio al contacto administrativo', done: true },
        ],
        customerUpdateDraft:
          'Hola, confirmamos que el correo de facturación electrónica y el certificado tributario de Salud Integral fueron actualizados correctamente.',
      },
    },
    {
      caseId: 'case-0f19',
      userId: DEMO_USER_ID,
      note: 'Restablecimiento de verificación en dos pasos para coordinadora de operaciones tras cambio de dispositivo móvil.',
      status: 'resolved',
      priority: 'Medium',
      createdAt: minsAgo(210),
      updatedAt: minsAgo(70),
      subtasks: [
        { id: 'st-1', text: 'Validar identidad de la coordinadora por canal autorizado', done: true },
        { id: 'st-2', text: 'Revocar acceso anterior y enviar enlace de re-enrolamiento', done: true },
      ],
      triageResult: {
        priority: 'Medium',
        subtasks: [
          { id: 'st-1', text: 'Validar identidad de la coordinadora por canal autorizado', done: true },
          { id: 'st-2', text: 'Revocar acceso anterior y enviar enlace de re-enrolamiento', done: true },
        ],
        customerUpdateDraft:
          'Hola, ya restablecimos el acceso de verificación en dos pasos. Puedes vincular tu nuevo dispositivo con el enlace enviado a tu correo corporativo.',
      },
    },
  ];

  const events: ActivityEvent[] = [
    { eventId: 'evt-seed-001', eventType: 'case_created', userId: DEMO_USER_ID, caseId: 'case-0e74', occurredAt: minsAgo(240) },
    { eventId: 'evt-seed-002', eventType: 'subtask_completed', userId: DEMO_USER_ID, caseId: 'case-0e74', occurredAt: minsAgo(225) },
    { eventId: 'evt-seed-003', eventType: 'subtask_completed', userId: DEMO_USER_ID, caseId: 'case-0e74', occurredAt: minsAgo(218) },
    { eventId: 'evt-seed-004', eventType: 'subtask_completed', userId: DEMO_USER_ID, caseId: 'case-0e74', occurredAt: minsAgo(212) },
    { eventId: 'evt-seed-005', eventType: 'case_created', userId: DEMO_USER_ID, caseId: 'case-0f19', occurredAt: minsAgo(210) },
    { eventId: 'evt-seed-006', eventType: 'context_switch', userId: DEMO_USER_ID, caseId: 'case-0f19', sessionId: 'sess-demo-01', occurredAt: minsAgo(195) },
    { eventId: 'evt-seed-007', eventType: 'subtask_completed', userId: DEMO_USER_ID, caseId: 'case-0f19', occurredAt: minsAgo(188) },
    { eventId: 'evt-seed-008', eventType: 'subtask_completed', userId: DEMO_USER_ID, caseId: 'case-0f19', occurredAt: minsAgo(182) },
    { eventId: 'evt-seed-009', eventType: 'case_created', userId: DEMO_USER_ID, caseId: 'case-0a12', occurredAt: minsAgo(180) },
    { eventId: 'evt-seed-010', eventType: 'case_created', userId: DEMO_USER_ID, caseId: 'case-0b55', occurredAt: minsAgo(150) },
    { eventId: 'evt-seed-011', eventType: 'case_created', userId: DEMO_USER_ID, caseId: 'case-0d31', occurredAt: minsAgo(110) },
    { eventId: 'evt-seed-012', eventType: 'context_switch', userId: DEMO_USER_ID, caseId: 'case-0a12', sessionId: 'sess-demo-01', occurredAt: minsAgo(56) },
    { eventId: 'evt-seed-013', eventType: 'context_switch', userId: DEMO_USER_ID, caseId: 'case-0b55', sessionId: 'sess-demo-01', occurredAt: minsAgo(52) },
    { eventId: 'evt-seed-014', eventType: 'context_switch', userId: DEMO_USER_ID, caseId: 'case-0d31', sessionId: 'sess-demo-01', occurredAt: minsAgo(48) },
    { eventId: 'evt-seed-015', eventType: 'context_switch', userId: DEMO_USER_ID, caseId: 'case-0e74', sessionId: 'sess-demo-01', occurredAt: minsAgo(42) },
    { eventId: 'evt-seed-016', eventType: 'context_switch', userId: DEMO_USER_ID, caseId: 'case-0a12', sessionId: 'sess-demo-01', occurredAt: minsAgo(22) },
    { eventId: 'evt-seed-017', eventType: 'subtask_completed', userId: DEMO_USER_ID, caseId: 'case-0a12', occurredAt: minsAgo(16) },
    { eventId: 'evt-seed-018', eventType: 'subtask_completed', userId: DEMO_USER_ID, caseId: 'case-0a12', occurredAt: minsAgo(8) },
    { eventId: 'evt-seed-019', eventType: 'case_created', userId: DEMO_USER_ID, caseId: 'case-0c89', occurredAt: minsAgo(12) },
  ];

  return { cases, events };
}
