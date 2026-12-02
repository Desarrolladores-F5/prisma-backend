// src/services/estadoAdministradorExterno.service.ts

import type { Transaction } from 'sequelize';

import {
  sequelize,
  Usuario,
  UsuarioEmpresaExterna,
} from '../models';

import {
  consultarAdministradoresExternos,
  ErrorConsultaAdministradoresExternos,
} from './consultaAdministradoresExternos.service';

import {
  ROL_USUARIO_EXTERNO,
} from '../middlewares/validarToken';

export class ErrorEstadoAdministradorExterno extends Error {
  constructor(
    public readonly estadoHttp: number,
    mensaje: string
  ) {
    super(mensaje);
    this.name = 'ErrorEstadoAdministradorExterno';
  }
}

export interface SolicitudEstadoAdministradorExterno {
  administradorId: number;
  contratistaEmpresaId: number;
  usuarioId: number;
  activo: boolean;
}

export interface ResultadoEstadoAdministradorExterno {
  usuarioId: number;
  empresaId: number;
  vinculacionId: number;
  rolId: number;
  perfil: 'administrador_externo';
  usuarioActivo: boolean;
  vinculacionActiva: boolean;
}

export interface OpcionesEstadoAdministradorExterno {
  transaction?: Transaction;
}

const idValido = (valor: unknown): valor is number =>
  typeof valor === 'number' &&
  Number.isSafeInteger(valor) &&
  valor > 0;

/**
 * Activa o desactiva la vinculación de un administrador
 * externo con una empresa contratista.
 *
 * Seguridad:
 * - El solicitante debe ser un administrador interno.
 * - La empresa mandante se obtiene desde MySQL.
 * - Se exige relación contractual autorizada.
 * - Solo se permite el rol global 4.
 * - Solo se permite el perfil administrador_externo.
 * - Se modifica únicamente la vinculación indicada.
 * - No se altera el estado global del usuario.
 * - No se modifican credenciales ni documentos.
 * - El cambio se ejecuta dentro de una transacción.
 * - El servicio admite una transacción externa para
 *   pruebas de integración con rollback.
 */
export async function cambiarEstadoAdministradorExterno(
  solicitud: SolicitudEstadoAdministradorExterno,
  opciones: OpcionesEstadoAdministradorExterno = {}
): Promise<ResultadoEstadoAdministradorExterno> {
  if (
    !idValido(solicitud.administradorId) ||
    !idValido(solicitud.contratistaEmpresaId) ||
    !idValido(solicitud.usuarioId)
  ) {
    throw new ErrorEstadoAdministradorExterno(
      400,
      'Identificadores de cambio de estado inválidos.'
    );
  }

  if (typeof solicitud.activo !== 'boolean') {
    throw new ErrorEstadoAdministradorExterno(
      400,
      'El estado solicitado debe ser verdadero o falso.'
    );
  }

  async function ejecutarCambio(
    transaction: Transaction
  ): Promise<ResultadoEstadoAdministradorExterno> {
    // 1. Verificar la autorización contractual vigente
    // utilizando el servicio de consulta existente.
    //
    // El listado incluye vinculaciones inactivas,
    // lo que permite reactivarlas cuando corresponde.
    const consulta =
      await consultarAdministradoresExternos(
        solicitud.administradorId,
        solicitud.contratistaEmpresaId,
        { transaction }
      );

    const administradorAutorizado =
      consulta.administradores.some(
        administrador =>
          Number(administrador.id) ===
            solicitud.usuarioId &&
          Number(administrador.empresaId) ===
            solicitud.contratistaEmpresaId &&
          Number(administrador.rolId) ===
            ROL_USUARIO_EXTERNO &&
          administrador.perfil ===
            'administrador_externo'
      );

    if (!administradorAutorizado) {
      throw new ErrorEstadoAdministradorExterno(
        404,
        'Administrador externo no encontrado para esta contratista.'
      );
    }

    // 2. Bloquear el usuario para verificar su estado
    // global actual y su rol vigente.
    const usuario = await Usuario.findByPk(
      solicitud.usuarioId,
      {
        transaction,
        lock: transaction.LOCK.UPDATE,
        attributes: [
          'id',
          'rol_id',
          'activo',
        ],
      }
    );

    if (
      !usuario ||
      Number(usuario.rol_id) !==
        ROL_USUARIO_EXTERNO
    ) {
      throw new ErrorEstadoAdministradorExterno(
        404,
        'Administrador externo no encontrado.'
      );
    }

    // No permitir reactivar una vinculación si
    // la cuenta global está deshabilitada.
    if (
      solicitud.activo &&
      usuario.activo !== true
    ) {
      throw new ErrorEstadoAdministradorExterno(
        409,
        'La cuenta global está inactiva. No es posible reactivar su vinculación.'
      );
    }

    // 3. Bloquear exclusivamente la vinculación
    // correspondiente a esta empresa contratista.
    const vinculacion =
      await UsuarioEmpresaExterna.findOne({
        where: {
          usuario_id: solicitud.usuarioId,
          empresa_id:
            solicitud.contratistaEmpresaId,
          perfil: 'administrador_externo',
        },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

    if (!vinculacion) {
      throw new ErrorEstadoAdministradorExterno(
        404,
        'Vinculación administrativa externa no encontrada.'
      );
    }

    // 4. Modificar únicamente el estado de la
    // vinculación de la empresa seleccionada.
    //
    // Las solicitudes repetidas con el mismo estado
    // se consideran operaciones idempotentes.
    if (vinculacion.activo !== solicitud.activo) {
      await vinculacion.update(
        {
          activo: solicitud.activo,
        },
        { transaction }
      );
    }

    // 5. Devolver exclusivamente los datos necesarios
    // para confirmar el resultado de la operación.
    return {
      usuarioId: usuario.id,
      empresaId: solicitud.contratistaEmpresaId,
      vinculacionId: vinculacion.id,
      rolId: ROL_USUARIO_EXTERNO,
      perfil: 'administrador_externo',
      usuarioActivo: usuario.activo === true,
      vinculacionActiva:
        vinculacion.activo === true,
    };
  }

  try {
    // Durante las pruebas puede proporcionarse
    // una transacción externa para realizar rollback.
    if (opciones.transaction) {
      return await ejecutarCambio(
        opciones.transaction
      );
    }

    // En una solicitud real, Sequelize controla
    // commit y rollback automáticamente.
    return await sequelize.transaction(
      ejecutarCambio
    );
  } catch (error: unknown) {
    if (
      error instanceof ErrorEstadoAdministradorExterno ||
      error instanceof ErrorConsultaAdministradoresExternos
    ) {
      throw error;
    }

    throw error;
  }
}
