// src/services/misEmpresasExternas.service.ts

import { Op } from 'sequelize';

import {
  Usuario,
  UsuarioEmpresaExterna,
  Empresa,
} from '../models';

import {
  ROL_USUARIO_EXTERNO,
} from '../middlewares/validarToken';

export class ErrorConsultaMisEmpresasExternas extends Error {
  constructor(
    public readonly estadoHttp: number,
    mensaje: string
  ) {
    super(mensaje);
    this.name = 'ErrorConsultaMisEmpresasExternas';
  }
}

const idValido = (valor: unknown): valor is number =>
  typeof valor === 'number' &&
  Number.isSafeInteger(valor) &&
  valor > 0;

export interface EmpresaExternaVinculada {
  empresaId: number;
  nombre: string;
  perfil: 'administrador_externo';
}

export interface ResultadoMisEmpresasExternas {
  empresas: EmpresaExternaVinculada[];
}

/**
 * Consulta exclusivamente las empresas que el usuario
 * externo tiene autorización vigente para administrar.
 *
 * Reglas de seguridad:
 * - La identidad proviene del JWT previamente verificado.
 * - Se comprueba el rol vigente directamente en MySQL.
 * - Solamente se permite el rol global 4.
 * - El usuario debe existir y estar activo.
 * - Solo se aceptan vinculaciones activas.
 * - El perfil debe ser 'administrador_externo'.
 * - Solamente se devuelven empresas activas.
 * - Se admiten varios administradores por empresa.
 * - No se conceden accesos a trabajadores externos.
 * - No se exponen empresas ajenas al usuario.
 */
export const obtenerMisEmpresasExternas = async (
  usuarioId: number
): Promise<ResultadoMisEmpresasExternas> => {
  if (!idValido(usuarioId)) {
    throw new ErrorConsultaMisEmpresasExternas(
      400,
      'Identificador de usuario inválido.'
    );
  }

  const usuario = await Usuario.findByPk(usuarioId, {
    attributes: ['id', 'activo', 'rol_id'],
  });

  if (!usuario || usuario.activo !== true) {
    throw new ErrorConsultaMisEmpresasExternas(
      403,
      'Usuario sin autorización vigente.'
    );
  }

  if (Number(usuario.rol_id) !== ROL_USUARIO_EXTERNO) {
    throw new ErrorConsultaMisEmpresasExternas(
      403,
      'Esta operación es exclusiva para usuarios externos.'
    );
  }

  // Solamente consultar vinculaciones administrativas activas.
  const vinculaciones = await UsuarioEmpresaExterna.findAll({
    where: {
      usuario_id: usuarioId,
      activo: true,
      perfil: 'administrador_externo',
    },
    attributes: [
      'empresa_id',
      'perfil',
    ],
    order: [
      ['empresa_id', 'ASC'],
    ],
  });

  if (vinculaciones.length === 0) {
    return { empresas: [] };
  }

  const empresaIds = [
    ...new Set(
      vinculaciones
        .filter(
          vinculacion =>
            vinculacion.perfil === 'administrador_externo'
        )
        .map(vinculacion => Number(vinculacion.empresa_id))
        .filter(idValido)
    ),
  ];

  if (empresaIds.length === 0) {
    return { empresas: [] };
  }

  const empresasActivas = await Empresa.findAll({
    where: {
      id: {
        [Op.in]: empresaIds,
      },
      activo: true,
    },
    attributes: [
      'id',
      'nombre',
    ],
  });

  const empresasPorId = new Map<number, string>();

  for (const empresa of empresasActivas) {
    const id = Number(empresa.get('id'));
    const nombre = empresa.get('nombre');

    if (
      idValido(id) &&
      typeof nombre === 'string'
    ) {
      empresasPorId.set(id, nombre);
    }
  }

  const resultado: EmpresaExternaVinculada[] = [];
  const empresasAgregadas = new Set<number>();

  for (const vinculacion of vinculaciones) {
    if (vinculacion.perfil !== 'administrador_externo') {
      continue;
    }

    const empresaId = Number(vinculacion.empresa_id);
    const nombre = empresasPorId.get(empresaId);

    if (
      nombre === undefined ||
      empresasAgregadas.has(empresaId)
    ) {
      continue;
    }

    empresasAgregadas.add(empresaId);

    resultado.push({
      empresaId,
      nombre,
      perfil: 'administrador_externo',
    });
  }

  return {
    empresas: resultado,
  };
};
