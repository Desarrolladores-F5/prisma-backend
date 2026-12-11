// src/services/kpiDefiniciones.service.ts

import type { Transaction } from 'sequelize';

import {
  Empresa,
  Faena,
  KpiDefinicion,
  sequelize,
} from '../models';

import {
  obtenerEmpresaAdministrador,
} from './asignacionDocumental.service';

import type {
  KpiPeriodicidad,
} from '../models/kpi_definicion.model';

export class ErrorKpiDefinicion extends Error {
  constructor(
    public readonly estadoHttp: number,
    mensaje: string
  ) {
    super(mensaje);
    this.name = 'ErrorKpiDefinicion';
  }
}

const PERIODICIDADES: readonly KpiPeriodicidad[] = [
  'diaria',
  'semanal',
  'mensual',
  'trimestral',
  'semestral',
  'anual',
  'personalizada',
];

const esObjeto = (
  valor: unknown
): valor is Record<string, unknown> =>
  typeof valor === 'object' &&
  valor !== null &&
  !Array.isArray(valor);

const idValido = (
  valor: unknown
): valor is number =>
  typeof valor === 'number' &&
  Number.isSafeInteger(valor) &&
  valor > 0;

const textoRequerido = (
  valor: unknown,
  campo: string,
  maximo: number
): string => {
  if (
    typeof valor !== 'string' ||
    !valor.trim() ||
    valor.trim().length > maximo
  ) {
    throw new ErrorKpiDefinicion(
      400,
      `${campo} debe contener entre 1 y ${maximo} caracteres.`
    );
  }

  return valor.trim();
};

const textoOpcional = (
  valor: unknown,
  campo: string,
  maximo: number
): string | null => {
  if (
    valor === undefined ||
    valor === null ||
    valor === ''
  ) {
    return null;
  }

  if (
    typeof valor !== 'string' ||
    valor.trim().length > maximo
  ) {
    throw new ErrorKpiDefinicion(
      400,
      `${campo} no es válido.`
    );
  }

  return valor.trim() || null;
};

/**
 * Verifica que la empresa exista y esté activa.
 *
 * Esta validación es compartida por creación y consulta.
 */
const verificarEmpresaActiva = async (
  empresaId: number,
  opciones: {
    transaction?: Transaction;
  } = {}
): Promise<void> => {
  const empresa = await Empresa.findByPk(
    empresaId,
    {
      attributes: ['id', 'activo'],
      ...opciones,
    }
  );

  if (
    !empresa ||
    empresa.get('activo') !== true
  ) {
    throw new ErrorKpiDefinicion(
      403,
      'La empresa no está habilitada.'
    );
  }
};

/**
 * Crea un indicador personalizado.
 *
 * Seguridad:
 * - Administrador activo, rol 1.
 * - Empresa determinada desde MySQL.
 * - Campos permitidos mediante lista blanca.
 * - Faena opcional de la misma empresa.
 * - Transacción para conservar consistencia.
 *
 * En esta primera versión se crean KPIs manuales.
 */
export const crearKpiDefinicion = async (
  administradorId: number,
  entrada: unknown
): Promise<KpiDefinicion> => {
  if (!idValido(administradorId)) {
    throw new ErrorKpiDefinicion(
      401,
      'Identidad de administrador inválida.'
    );
  }

  if (!esObjeto(entrada)) {
    throw new ErrorKpiDefinicion(
      400,
      'Los datos del KPI deben ser un objeto válido.'
    );
  }

  const camposPermitidos = new Set([
    'nombre',
    'descripcion',
    'unidad',
    'periodicidad',
    'faena_id',
  ]);

  for (const campo of Object.keys(entrada)) {
    if (!camposPermitidos.has(campo)) {
      throw new ErrorKpiDefinicion(
        400,
        `Campo no permitido: ${campo}.`
      );
    }
  }

  const nombre = textoRequerido(
    entrada.nombre,
    'Nombre',
    255
  );

  const descripcion = textoOpcional(
    entrada.descripcion,
    'Descripción',
    5000
  );

  const unidad =
    entrada.unidad === undefined
      ? 'numero'
      : textoRequerido(
          entrada.unidad,
          'Unidad',
          50
        );

  const periodicidad =
    entrada.periodicidad === undefined
      ? 'mensual'
      : entrada.periodicidad;

  if (
    typeof periodicidad !== 'string' ||
    !PERIODICIDADES.includes(
      periodicidad as KpiPeriodicidad
    )
  ) {
    throw new ErrorKpiDefinicion(
      400,
      'Periodicidad de KPI no permitida.'
    );
  }

  const faenaId =
    entrada.faena_id === undefined ||
    entrada.faena_id === null
      ? null
      : entrada.faena_id;

  if (
    faenaId !== null &&
    !idValido(faenaId)
  ) {
    throw new ErrorKpiDefinicion(
      400,
      'Identificador de faena inválido.'
    );
  }

  return sequelize.transaction(
    async (transaction) => {
      const empresaId =
        await obtenerEmpresaAdministrador(
          administradorId,
          { transaction }
        );

      const empresa =
        await Empresa.findByPk(empresaId, {
          attributes: ['id', 'activo'],
          transaction,
        });

      if (
        !empresa ||
        empresa.get('activo') !== true
      ) {
        throw new ErrorKpiDefinicion(
          403,
          'La empresa no está habilitada.'
        );
      }

      if (faenaId !== null) {
        const faena = await Faena.findOne({
          where: {
            id: faenaId,
            empresa_id: empresaId,
            activo: true,
          },
          attributes: ['id'],
          transaction,
        });

        if (!faena) {
          throw new ErrorKpiDefinicion(
            403,
            'Faena no autorizada o inactiva.'
          );
        }
      }

      return KpiDefinicion.create(
        {
          empresa_id: empresaId,
          faena_id: faenaId,
          nombre,
          descripcion,
          unidad,
          periodicidad:
            periodicidad as KpiPeriodicidad,
          tipo_calculo: 'manual',
          criterio_agregacion: 'ultimo',
          formula: null,
        },
        { transaction }
      );
    }
  );
};

/**
 * Lista KPIs exclusivamente de la empresa
 * del administrador autenticado.
 *
 * Nunca acepta empresa_id desde el cliente.
 *
 * El usuario y su empresa se validan nuevamente
 * contra los datos vigentes de MySQL.
 */
export const listarKpiDefiniciones = async (
  administradorId: number
): Promise<KpiDefinicion[]> => {
  if (!idValido(administradorId)) {
    throw new ErrorKpiDefinicion(
      401,
      'Identidad de administrador inválida.'
    );
  }

  const empresaId =
    await obtenerEmpresaAdministrador(
      administradorId
    );

  await verificarEmpresaActiva(empresaId);

  return KpiDefinicion.findAll({
    where: {
      empresa_id: empresaId,
    },
    order: [
      ['fecha_creacion', 'DESC'],
      ['id', 'DESC'],
    ],
  });
};


/**
 * Consulta la configuración de un KPI autorizado.
 *
 * Seguridad:
 * - Administrador identificado mediante JWT.
 * - Empresa obtenida desde MySQL, nunca desde el cliente.
 * - Empresa activa.
 * - Indicador activo y perteneciente a esa empresa.
 * - No modifica datos ni versiones de fórmulas.
 */
export const consultarDetalleKpi = async (
  administradorId: number,
  kpiId: number
): Promise<KpiDefinicion> => {
  if (!idValido(administradorId)) {
    throw new ErrorKpiDefinicion(
      401,
      'Identidad de administrador inválida.'
    );
  }

  if (!idValido(kpiId)) {
    throw new ErrorKpiDefinicion(
      400,
      'Identificador de KPI inválido.'
    );
  }

  const empresaId = await obtenerEmpresaAdministrador(
    administradorId
  );

  await verificarEmpresaActiva(empresaId);

  const kpi = await KpiDefinicion.findOne({
    where: {
      id: kpiId,
      empresa_id: empresaId,
      activo: true,
    },
  });

  if (!kpi) {
    throw new ErrorKpiDefinicion(
      404,
      'KPI no encontrado o no disponible.'
    );
  }

  return kpi;
};
