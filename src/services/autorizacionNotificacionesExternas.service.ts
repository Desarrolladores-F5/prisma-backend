import { QueryTypes } from 'sequelize';
import type { Transaction } from 'sequelize';

import { sequelize } from '../models';

interface NotificacionAutorizada {
  id: number;
}

const idValido = (valor: unknown): valor is number =>
  typeof valor === 'number' &&
  Number.isSafeInteger(valor) &&
  valor > 0;

/**
 * Identifica las notificaciones que un administrador
 * externo puede consultar o marcar como leídas.
 *
 * Para eventos documentales externos se exige:
 * - Notificación dirigida al usuario autenticado.
 * - Clave de evento válida y correspondiente al usuario.
 * - Contrato asociado a la notificación.
 * - Empresa contratista activa.
 * - Empresa mandante activa.
 * - Vinculación activa con la empresa contratista.
 * - Perfil administrador_externo.
 *
 * Otros tipos de notificación personal conservan
 * su comportamiento anterior.
 *
 * El controlador debe verificar previamente
 * que la cuenta global está activa y tiene rol 4.
 *
 * La transacción es opcional y permite ejecutar
 * pruebas de integración con datos ficticios
 * aislados que posteriormente serán revertidos.
 */
export async function obtenerIdsNotificacionesExternasAutorizadas(
  usuarioId: number,
  transaction?: Transaction
): Promise<number[]> {
  if (!idValido(usuarioId)) {
    throw new Error(
      'Identificador de administrador externo inválido.'
    );
  }

  const registros = await sequelize.query<NotificacionAutorizada>(
    [
      'SELECT n.id',
      'FROM notificaciones n',
      'WHERE n.usuario_id = :usuarioId',
      '  AND n.activo = 1',
      '  AND (',

      // Las notificaciones personales de otros tipos
      // no cambian de comportamiento.
      '    n.tipo NOT IN (',
      "      'asignacion_documental_externa',",
      "      'aprobacion_documental_externa',",
      "      'rechazo_documental_externo'",
      '    )',

      '    OR (',

      // Asignación inicial:
      // requisito -> contrato -> empresa contratista.
      "      n.tipo = 'asignacion_documental_externa'",
      '      AND EXISTS (',
      '        SELECT 1',
      '        FROM requisitos_documentales_externos r',
      '        JOIN contratos_externos c',
      '          ON c.id = r.contrato_id',
      '        JOIN empresas m',
      '          ON m.id = c.mandante_empresa_id',
      '         AND m.activo = 1',
      '        JOIN empresas e',
      '          ON e.id = c.contratista_empresa_id',
      '         AND e.activo = 1',
      '        JOIN usuarios_empresas_externas v',
      '          ON v.empresa_id = e.id',
      '         AND v.usuario_id = :usuarioId',
      '         AND v.activo = 1',
      "         AND v.perfil = 'administrador_externo'",
      '        WHERE r.id = CAST(',
      '          SUBSTRING_INDEX(',
      "            SUBSTRING_INDEX(n.clave_evento, ':', 2),",
      "            ':', -1",
      '          ) AS UNSIGNED',
      '        )',
      '          AND n.clave_evento = CONCAT(',
      "            'asignacion_documental_externa:',",
      "            r.id, ':', n.usuario_id",
      '          )',
      '      )',

      '    ) OR (',

      // Decisiones:
      // acreditación -> contrato -> contratista.
      '      n.tipo IN (',
      "        'aprobacion_documental_externa',",
      "        'rechazo_documental_externo'",
      '      )',
      '      AND EXISTS (',
      '        SELECT 1',
      '        FROM acreditaciones_documentales_externas a',
      '        JOIN contratos_externos c',
      '          ON c.id = a.contrato_id',
      '        JOIN empresas m',
      '          ON m.id = c.mandante_empresa_id',
      '         AND m.activo = 1',
      '        JOIN empresas e',
      '          ON e.id = c.contratista_empresa_id',
      '         AND e.activo = 1',
      '        JOIN usuarios_empresas_externas v',
      '          ON v.empresa_id = e.id',
      '         AND v.usuario_id = :usuarioId',
      '         AND v.activo = 1',
      "         AND v.perfil = 'administrador_externo'",
      '        WHERE a.id = CAST(',
      '          SUBSTRING_INDEX(',
      "            SUBSTRING_INDEX(n.clave_evento, ':', 3),",
      "            ':', -1",
      '          ) AS UNSIGNED',
      '        )',
      '          AND n.clave_evento = CONCAT(',
      "            'acreditacion_externa:decision:',",
      "            a.id, ':',",
      '            CASE',
      "              WHEN n.tipo = 'aprobacion_documental_externa'",
      "                THEN 'aprobado'",
      "              ELSE 'rechazado'",
      '            END,',
      "            ':', n.usuario_id",
      '          )',
      '      )',

      '    )',
      '  )',
      'ORDER BY n.id DESC',
    ].join('\n'),
    {
      replacements: { usuarioId },
      type: QueryTypes.SELECT,
      transaction,
    }
  );

  const ids = registros.map(registro =>
    Number(registro.id)
  );

  if (!ids.every(idValido)) {
    throw new Error(
      'La consulta devolvió identificadores de notificación inválidos.'
    );
  }

  return ids;
}
