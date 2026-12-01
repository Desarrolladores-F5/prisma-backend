// src/services/registroAdministradorExterno.service.ts

import bcrypt from 'bcryptjs';
import { Op } from 'sequelize';

import {
  sequelize,
  Usuario,
  Empresa,
  Faena,
  ContratoExterno,
  UsuarioEmpresaExterna,
} from '../models';

import {
  obtenerEmpresaAdministrador,
} from './asignacionDocumental.service';

import {
  ROL_USUARIO_EXTERNO,
} from '../middlewares/validarToken';

export class ErrorRegistroAdministradorExterno extends Error {
  constructor(
    public readonly estadoHttp: number,
    mensaje: string
  ) {
    super(mensaje);
    this.name = 'ErrorRegistroAdministradorExterno';
  }
}

export interface SolicitudRegistroAdministradorExterno {
  administradorId: number;
  contratistaEmpresaId: number;
  rut: string;
  nombre: string;
  apellido: string;
  correo: string;
  contraseña: string;
  telefono?: string;
}

export interface ResultadoRegistroAdministradorExterno {
  usuarioId: number;
  empresaId: number;
  rolId: number;
  perfil: 'administrador_externo';
}

const idValido = (valor: unknown): valor is number =>
  typeof valor === 'number' &&
  Number.isSafeInteger(valor) &&
  valor > 0;

function textoRequerido(
  valor: unknown,
  campo: string,
  maximo: number
): string {
  if (
    typeof valor !== 'string' ||
    !valor.trim() ||
    valor.trim().length > maximo
  ) {
    throw new ErrorRegistroAdministradorExterno(
      400,
      `${campo} es obligatorio o supera la longitud permitida.`
    );
  }

  return valor.trim();
}

/**
 * Registra una cuenta administrativa externa.
 *
 * - Autoriza al administrador de la mandante desde MySQL.
 * - Verifica la relación contractual con la contratista.
 * - Comprueba la vigencia de las empresas y la faena.
 * - Asigna únicamente rol 4 y perfil administrador_externo.
 * - Crea usuario y vinculación en una transacción.
 * - No habilita perfiles de trabajador externo.
 */
export async function registrarAdministradorExterno(
  solicitud: SolicitudRegistroAdministradorExterno
): Promise<ResultadoRegistroAdministradorExterno> {
  if (
    !idValido(solicitud.administradorId) ||
    !idValido(solicitud.contratistaEmpresaId)
  ) {
    throw new ErrorRegistroAdministradorExterno(
      400,
      'Identificadores de registro inválidos.'
    );
  }

  const rut = textoRequerido(solicitud.rut, 'RUT', 30);
  const nombre = textoRequerido(solicitud.nombre, 'Nombre', 150);
  const apellido = textoRequerido(solicitud.apellido, 'Apellido', 150);

  const correo = textoRequerido(
    solicitud.correo,
    'Correo',
    254
  ).toLowerCase();

  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)
  ) {
    throw new ErrorRegistroAdministradorExterno(
      400,
      'Correo electrónico inválido.'
    );
  }

  const contraseña = textoRequerido(
    solicitud.contraseña,
    'Contraseña',
    1024
  );

  if (contraseña.length < 12) {
    throw new ErrorRegistroAdministradorExterno(
      400,
      'La contraseña debe tener al menos 12 caracteres.'
    );
  }

  const telefono = solicitud.telefono === undefined
    ? undefined
    : textoRequerido(solicitud.telefono, 'Teléfono', 50);

  try {
    return await sequelize.transaction(async transaction => {
      const mandanteEmpresaId =
        await obtenerEmpresaAdministrador(
          solicitud.administradorId,
          { transaction }
        );

      if (
        !idValido(mandanteEmpresaId) ||
        mandanteEmpresaId === solicitud.contratistaEmpresaId
      ) {
        throw new ErrorRegistroAdministradorExterno(
          403,
          'La empresa seleccionada no es una contratista autorizada.'
        );
      }

      const mandante = await Empresa.findByPk(
        mandanteEmpresaId,
        {
          attributes: ['id', 'activo'],
          transaction,
        }
      );

      const contratista = await Empresa.findByPk(
        solicitud.contratistaEmpresaId,
        {
          attributes: ['id', 'activo'],
          transaction,
        }
      );

      if (
        !mandante ||
        mandante.get('activo') !== true ||
        !contratista ||
        contratista.get('activo') !== true
      ) {
        throw new ErrorRegistroAdministradorExterno(
          403,
          'Las empresas deben existir y estar activas.'
        );
      }

      const contratos = await ContratoExterno.findAll({
        where: {
          mandante_empresa_id: mandanteEmpresaId,
          contratista_empresa_id:
            solicitud.contratistaEmpresaId,
          estado: {
            [Op.in]: ['pendiente', 'activo'],
          },
        },
        attributes: ['id', 'faena_id'],
        transaction,
      });

      let relacionAutorizada = false;

      for (const contrato of contratos) {
        if (!idValido(contrato.faena_id)) {
          continue;
        }

        const faena = await Faena.findByPk(
          contrato.faena_id,
          {
            attributes: ['id', 'empresa_id', 'activo'],
            transaction,
          }
        );

        if (
          faena &&
          faena.get('activo') === true &&
          Number(faena.get('empresa_id')) === mandanteEmpresaId
        ) {
          relacionAutorizada = true;
          break;
        }
      }

      if (!relacionAutorizada) {
        throw new ErrorRegistroAdministradorExterno(
          403,
          'No existe un contrato habilitado con esta contratista.'
        );
      }

      const salt = bcrypt.genSaltSync(10);
      const hash = bcrypt.hashSync(contraseña, salt);

      const usuario = await Usuario.create(
        {
          rut,
          nombre,
          apellido,
          correo,
          telefono,
          rol_id: ROL_USUARIO_EXTERNO,
          faena_id: undefined,
          contraseña_hash: hash,
          salt,
          activo: true,
        },
        { transaction }
      );

      await UsuarioEmpresaExterna.create(
        {
          usuario_id: usuario.id,
          empresa_id: solicitud.contratistaEmpresaId,
          perfil: 'administrador_externo',
          activo: true,
        },
        { transaction }
      );

      return {
        usuarioId: usuario.id,
        empresaId: solicitud.contratistaEmpresaId,
        rolId: ROL_USUARIO_EXTERNO,
        perfil: 'administrador_externo' as const,
      };
    });
  } catch (error: unknown) {
    if (
      error instanceof ErrorRegistroAdministradorExterno
    ) {
      throw error;
    }

    if (
      error instanceof Error &&
      error.name === 'SequelizeUniqueConstraintError'
    ) {
      throw new ErrorRegistroAdministradorExterno(
        409,
        'El RUT o el correo ya están registrados.'
      );
    }

    throw error;
  }
}
