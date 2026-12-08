// src/services/kpiVariables.service.ts

import { UniqueConstraintError } from 'sequelize';

import {
  Empresa,
  KpiDefinicion,
  KpiVariable,
  sequelize,
} from '../models';

import {
  obtenerEmpresaAdministrador,
} from './asignacionDocumental.service';

export class ErrorKpiVariable extends Error {
  constructor(
    public readonly estadoHttp: number,
    mensaje: string
  ) {
    super(mensaje);
    this.name = 'ErrorKpiVariable';
  }
}

const idValido = (valor: unknown): valor is number =>
  typeof valor === 'number' &&
  Number.isSafeInteger(valor) &&
  valor > 0;

const esObjeto = (
  valor: unknown
): valor is Record<string, unknown> =>
  typeof valor === 'object' &&
  valor !== null &&
  !Array.isArray(valor);

/**
 * Crea una variable manual en un KPI perteneciente
 * a la empresa del administrador autenticado.
 */
export const crearKpiVariable = async (
  administradorId: number,
  kpiId: number,
  entrada: unknown
): Promise<KpiVariable> => {
  if (!idValido(administradorId)) {
    throw new ErrorKpiVariable(
      401,
      'Identidad de administrador inválida.'
    );
  }

  if (!idValido(kpiId)) {
    throw new ErrorKpiVariable(
      400,
      'Identificador de KPI inválido.'
    );
  }

  if (!esObjeto(entrada)) {
    throw new ErrorKpiVariable(
      400,
      'Datos de variable inválidos.'
    );
  }

  const camposPermitidos = new Set([
    'codigo',
    'nombre',
    'descripcion',
    'unidad',
  ]);

  for (const campo of Object.keys(entrada)) {
    if (!camposPermitidos.has(campo)) {
      throw new ErrorKpiVariable(
        400,
        `Campo no permitido: ${campo}.`
      );
    }
  }

  const codigo =
    typeof entrada.codigo === 'string'
      ? entrada.codigo.trim()
      : '';

  const nombre =
    typeof entrada.nombre === 'string'
      ? entrada.nombre.trim()
      : '';

  if (!/^[A-Z][A-Z0-9_]{0,49}$/.test(codigo)) {
    throw new ErrorKpiVariable(
      400,
      'El código debe comenzar con una letra mayúscula y contener solo letras mayúsculas, números o guiones bajos.'
    );
  }

  if (!nombre || nombre.length > 255) {
    throw new ErrorKpiVariable(
      400,
      'Nombre de variable inválido.'
    );
  }

  const validarOpcional = (
    valor: unknown,
    campo: string,
    maximo: number
  ): string | null => {
    if (valor === undefined || valor === null) {
      return null;
    }

    if (
      typeof valor !== 'string' ||
      valor.trim().length > maximo
    ) {
      throw new ErrorKpiVariable(
        400,
        `${campo} no es válido.`
      );
    }

    return valor.trim() || null;
  };

  const descripcion = validarOpcional(
    entrada.descripcion,
    'Descripción',
    5000
  );

  const unidad = validarOpcional(
    entrada.unidad,
    'Unidad',
    50
  );

  try {
    return await sequelize.transaction(
      async (transaction) => {
        const empresaId =
          await obtenerEmpresaAdministrador(
            administradorId,
            { transaction }
          );

        const empresa = await Empresa.findByPk(
          empresaId,
          {
            attributes: ['id', 'activo'],
            transaction,
          }
        );

        if (
          !empresa ||
          empresa.get('activo') !== true
        ) {
          throw new ErrorKpiVariable(
            403,
            'Empresa no habilitada.'
          );
        }

        const kpi = await KpiDefinicion.findOne({
          where: {
            id: kpiId,
            empresa_id: empresaId,
            activo: true,
          },
          attributes: ['id'],
          transaction,
        });

        if (!kpi) {
          throw new ErrorKpiVariable(
            404,
            'KPI no encontrado o no disponible.'
          );
        }

        return KpiVariable.create(
          {
            kpi_id: kpiId,
            codigo,
            nombre,
            descripcion,
            unidad,
            origen: 'manual',
            obligatorio: true,
            activo: true,
            configuracion_fuente: null,
          },
          { transaction }
        );
      }
    );
  } catch (error) {
    if (error instanceof UniqueConstraintError) {
      throw new ErrorKpiVariable(
        409,
        'Ya existe una variable con ese código en el KPI.'
      );
    }

    throw error;
  }
};

/**
 * Consulta las variables de un KPI autorizado.
 *
 * La empresa se determina desde MySQL.
 * No acepta empresa_id enviado por el cliente.
 *
 * Un KPI de otra empresa se responde como 404
 * para evitar revelar su existencia.
 */
export const listarKpiVariables = async (
  administradorId: number,
  kpiId: number
): Promise<KpiVariable[]> => {
  if (!idValido(administradorId)) {
    throw new ErrorKpiVariable(
      401,
      'Identidad de administrador inválida.'
    );
  }

  if (!idValido(kpiId)) {
    throw new ErrorKpiVariable(
      400,
      'Identificador de KPI inválido.'
    );
  }

  const empresaId = await obtenerEmpresaAdministrador(
    administradorId
  );

  const empresa = await Empresa.findByPk(empresaId, {
    attributes: ['id', 'activo'],
  });

  if (
    !empresa ||
    empresa.get('activo') !== true
  ) {
    throw new ErrorKpiVariable(
      403,
      'Empresa no habilitada.'
    );
  }

  const kpi = await KpiDefinicion.findOne({
    where: {
      id: kpiId,
      empresa_id: empresaId,
      activo: true,
    },
    attributes: ['id'],
  });

  if (!kpi) {
    throw new ErrorKpiVariable(
      404,
      'KPI no encontrado o no disponible.'
    );
  }

  return KpiVariable.findAll({
    where: {
      kpi_id: kpiId,
    },
    order: [
      ['codigo', 'ASC'],
      ['id', 'ASC'],
    ],
  });
};
