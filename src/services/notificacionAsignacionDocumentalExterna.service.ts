import type { Transaction } from 'sequelize';
import { QueryTypes } from 'sequelize';

import { sequelize } from '../models';

import {
  crearNotificacionesAutomaticas,
} from './notificacionesAutomaticas.service';

interface SolicitudNotificacionAsignacionExterna {
  contratoId: number;
  requisitoId: number;
  nombreDocumento: string;
  transaction: Transaction;
}

interface DestinatarioExterno {
  usuarioId: number;
}

const idValido = (valor: unknown): valor is number =>
  typeof valor === 'number' &&
  Number.isSafeInteger(valor) &&
  valor > 0;

/**
 * Genera las notificaciones iniciales cuando una
 * mandante solicita documentación a una contratista.
 *
 * Seguridad:
 * - La empresa destinataria se obtiene del contrato.
 * - Solo usuarios globalmente activos, rol 4.
 * - Solo vinculaciones activas.
 * - Solo perfil administrador_externo.
 * - Solo la contratista correspondiente.
 * - No se utiliza una empresa enviada por el cliente.
 * - Se evita duplicar un evento por destinatario.
 * - Todas las consultas y escrituras participan
 *   en la transacción recibida.
 */
export async function avisarAsignacionDocumentalExterna({
  contratoId,
  requisitoId,
  nombreDocumento,
  transaction,
}: SolicitudNotificacionAsignacionExterna): Promise<number> {
  if (
    !idValido(contratoId) ||
    !idValido(requisitoId) ||
    typeof nombreDocumento !== 'string' ||
    !nombreDocumento.trim() ||
    nombreDocumento.trim().length > 255 ||
    !transaction
  ) {
    throw new Error(
      'Datos de notificación documental externa inválidos.'
    );
  }

  const nombre = nombreDocumento.trim();

  // La empresa contratista se determina exclusivamente
  // a partir del contrato registrado en MySQL.
  const destinatarios = await sequelize.query<DestinatarioExterno>(
    [
      'SELECT DISTINCT u.id AS usuarioId',
      'FROM contratos_externos c',
      'JOIN empresas m',
      '  ON m.id = c.mandante_empresa_id',
      ' AND m.activo = 1',
      'JOIN empresas e',
      '  ON e.id = c.contratista_empresa_id',
      ' AND e.activo = 1',
      'JOIN usuarios_empresas_externas v',
      '  ON v.empresa_id = e.id',
      " AND v.perfil = 'administrador_externo'",
      ' AND v.activo = 1',
      'JOIN usuarios u',
      '  ON u.id = v.usuario_id',
      ' AND u.rol_id = 4',
      ' AND u.activo = 1',
      'WHERE c.id = :contratoId',
      'ORDER BY u.id ASC',
    ].join('\n'),
    {
      replacements: { contratoId },
      type: QueryTypes.SELECT,
      transaction,
    }
  );

  const destinatariosIds = destinatarios.map(
    destinatario => Number(destinatario.usuarioId)
  );

  if (!destinatariosIds.every(idValido)) {
    throw new Error(
      'Se encontraron destinatarios externos inválidos.'
    );
  }

  // No se envían avisos a empresas distintas ni
  // a usuarios sin vinculación administrativa activa.
  if (destinatariosIds.length === 0) {
    return 0;
  }

  return crearNotificacionesAutomaticas({
    mensaje:
      `Tienes una nueva solicitud documental: «${nombre}». ` +
      'Ingresa al portal de empresas externas de PRISMA ' +
      'para revisar y presentar el documento solicitado.',
    tipo: 'asignacion_documental_externa',
    origen: 'documentos_externos',
    claveEvento:
      `asignacion_documental_externa:${requisitoId}`,
    destinatariosIds,
    agregarUsuarioIdClave: true,
    transaction,
  });
}
