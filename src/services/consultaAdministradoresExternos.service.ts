// src/services/consultaAdministradoresExternos.service.ts

import { QueryTypes, type Transaction } from 'sequelize';

import { sequelize } from '../models';

import {
  obtenerEmpresaAdministrador,
} from './asignacionDocumental.service';

export class ErrorConsultaAdministradoresExternos extends Error {
  constructor(
    public readonly estadoHttp: number,
    mensaje: string
  ) {
    super(mensaje);
    this.name = 'ErrorConsultaAdministradoresExternos';
  }
}

export interface AdministradorExternoListado {
  id: number;
  vinculacionId: number;
  empresaId: number;
  rut: string;
  nombre: string;
  apellido: string;
  correo: string;
  telefono: string | null;
  rolId: number;
  perfil: 'administrador_externo';
  usuarioActivo: boolean | number;
  vinculacionActiva: boolean | number;
  fechaCreacion: Date | string | null;
}

export interface ResultadoConsultaAdministradoresExternos {
  empresaId: number;
  administradores: AdministradorExternoListado[];
}

const idValido = (valor: unknown): valor is number =>
  typeof valor === 'number' &&
  Number.isSafeInteger(valor) &&
  valor > 0;

/**
 * Consulta administradores de una empresa externa.
 *
 * Seguridad:
 * - Solamente administradores internos autorizados.
 * - Empresa mandante obtenida desde MySQL.
 * - Contrato vigente o pendiente con la contratista.
 * - Faena activa perteneciente a la mandante.
 * - Exclusivamente usuarios con rol global 4.
 * - Exclusivamente perfil administrador_externo.
 * - Incluye cuentas inactivas para gestión administrativa.
 * - No devuelve contraseñas, hashes ni salt.
 */
export async function consultarAdministradoresExternos(
  administradorId: number,
  contratistaEmpresaId: number,
  opciones: { transaction?: Transaction } = {}
): Promise<ResultadoConsultaAdministradoresExternos> {
  if (
    !idValido(administradorId) ||
    !idValido(contratistaEmpresaId)
  ) {
    throw new ErrorConsultaAdministradoresExternos(
      400,
      'Identificadores inválidos.'
    );
  }

  const mandanteEmpresaId =
    await obtenerEmpresaAdministrador(administradorId, opciones);

  if (
    !idValido(mandanteEmpresaId) ||
    mandanteEmpresaId === contratistaEmpresaId
  ) {
    throw new ErrorConsultaAdministradoresExternos(
      403,
      'La empresa seleccionada no está autorizada.'
    );
  }

  // Verificar autorización contractual antes de consultar usuarios.
  const contratos = await sequelize.query<{ id: number }>(
    [
      'SELECT c.id',
      'FROM contratos_externos c',
      'JOIN empresas m',
      '  ON m.id = c.mandante_empresa_id AND m.activo = 1',
      'JOIN empresas e',
      '  ON e.id = c.contratista_empresa_id AND e.activo = 1',
      'JOIN faenas f',
      '  ON f.id = c.faena_id',
      '  AND f.empresa_id = c.mandante_empresa_id',
      '  AND f.activo = 1',
      'WHERE c.mandante_empresa_id = :mandanteEmpresaId',
      '  AND c.contratista_empresa_id = :contratistaEmpresaId',
      "  AND c.estado IN ('pendiente', 'activo')",
      'LIMIT 1',
    ].join('\n'),
    {
      replacements: {
        mandanteEmpresaId,
        contratistaEmpresaId,
      },
      type: QueryTypes.SELECT,
      ...opciones,
    }
  );

  if (contratos.length === 0) {
    throw new ErrorConsultaAdministradoresExternos(
      403,
      'No existe un contrato habilitado con esta contratista.'
    );
  }

  const administradores =
    await sequelize.query<AdministradorExternoListado>(
      [
        'SELECT',
        '  u.id,',
        '  v.id AS vinculacionId,',
        '  v.empresa_id AS empresaId,',
        '  u.rut,',
        '  u.nombre,',
        '  u.apellido,',
        '  u.correo,',
        '  u.telefono,',
        '  u.rol_id AS rolId,',
        '  v.perfil,',
        '  u.activo AS usuarioActivo,',
        '  v.activo AS vinculacionActiva,',
        '  v.fecha_creacion AS fechaCreacion',
        'FROM usuarios_empresas_externas v',
        'JOIN usuarios u ON u.id = v.usuario_id',
        'WHERE v.empresa_id = :contratistaEmpresaId',
        '  AND u.rol_id = 4',
        "  AND v.perfil = 'administrador_externo'",
        'ORDER BY u.apellido, u.nombre, u.id',
      ].join('\n'),
      {
        replacements: { contratistaEmpresaId },
        type: QueryTypes.SELECT,
        ...opciones,
      }
    );

  return {
    empresaId: contratistaEmpresaId,
    administradores,
  };
}
