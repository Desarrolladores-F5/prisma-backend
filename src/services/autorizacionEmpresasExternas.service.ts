// src/services/autorizacionEmpresasExternas.service.ts

import type { Transaction } from 'sequelize';

import {
  Usuario,
  UsuarioEmpresaExterna,
  ContratoExterno,
} from '../models';

import {
  ROL_USUARIO_EXTERNO,
} from '../middlewares/validarToken';

export class ErrorAutorizacionEmpresaExterna extends Error {
  constructor(
    public readonly estadoHttp: number,
    mensaje: string
  ) {
    super(mensaje);
    this.name = 'ErrorAutorizacionEmpresaExterna';
  }
}

const idValido = (valor: unknown): valor is number =>
  typeof valor === 'number' &&
  Number.isSafeInteger(valor) &&
  valor > 0;

export interface AutorizacionContratoExterno {
  usuarioId: number;
  empresaId: number;
  contratoId: number;
}

export interface OpcionesAutorizacionEmpresaExterna {
  transaction?: Transaction;
}

/**
 * Autoriza exclusivamente a un administrador externo
 * a operar sobre un contrato perteneciente a su empresa.
 *
 * Reglas:
 * - El usuarioId proviene del JWT previamente verificado.
 * - El usuario debe existir y estar activo.
 * - El rol vigente en MySQL debe ser 4.
 * - El contrato debe existir.
 * - El usuario debe tener una vinculación activa con la
 *   empresa contratista del contrato.
 * - El perfil debe ser 'administrador_externo'.
 * - Se admite más de un administrador por empresa.
 * - Las comprobaciones pueden compartir una transacción.
 */
export const autorizarAdministradorContratoExterno = async (
  usuarioId: number,
  contratoId: number,
  opciones: OpcionesAutorizacionEmpresaExterna = {}
): Promise<AutorizacionContratoExterno> => {
  if (!idValido(usuarioId) || !idValido(contratoId)) {
    throw new ErrorAutorizacionEmpresaExterna(
      400,
      'Identificadores de autorización inválidos.'
    );
  }

  const opcionesTransaccion = opciones.transaction
    ? { transaction: opciones.transaction }
    : {};

  // Consultar identidad, estado y rol vigentes desde MySQL.
  const usuario = await Usuario.findByPk(usuarioId, {
    attributes: ['id', 'activo', 'rol_id'],
    ...opcionesTransaccion,
  });

  if (!usuario || usuario.activo !== true) {
    throw new ErrorAutorizacionEmpresaExterna(
      403,
      'Usuario sin autorización vigente.'
    );
  }

  // Impedir que usuarios internos administren contratos
  // utilizando permisos de un usuario externo.
  if (Number(usuario.rol_id) !== ROL_USUARIO_EXTERNO) {
    throw new ErrorAutorizacionEmpresaExterna(
      403,
      'Esta operación es exclusiva para administradores externos.'
    );
  }

  // Obtener la empresa contratista desde el contrato real.
  const contrato = await ContratoExterno.findByPk(contratoId, {
    attributes: ['id', 'contratista_empresa_id'],
    ...opcionesTransaccion,
  });

  if (!contrato) {
    throw new ErrorAutorizacionEmpresaExterna(
      404,
      'Contrato no encontrado.'
    );
  }

  // Exigir una vinculación administrativa activa
  // con la empresa que realmente posee el contrato.
  const vinculacion = await UsuarioEmpresaExterna.findOne({
    where: {
      usuario_id: usuarioId,
      empresa_id: contrato.contratista_empresa_id,
      perfil: 'administrador_externo',
      activo: true,
    },
    attributes: [
      'id',
      'usuario_id',
      'empresa_id',
      'perfil',
      'activo',
    ],
    ...opcionesTransaccion,
  });

  if (!vinculacion) {
    throw new ErrorAutorizacionEmpresaExterna(
      403,
      'No tiene autorización para administrar este contrato.'
    );
  }

  return {
    usuarioId,
    empresaId: contrato.contratista_empresa_id,
    contratoId: contrato.id,
  };
};
