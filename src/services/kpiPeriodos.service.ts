// src/services/kpiPeriodos.service.ts

import {
  Op,
  UniqueConstraintError,
} from 'sequelize';

import {
  Empresa,
  KpiDefinicion,
  KpiPeriodo,
  sequelize,
} from '../models';

import {
  obtenerEmpresaAdministrador,
} from './asignacionDocumental.service';

export class ErrorKpiPeriodo extends Error {
  constructor(
    public readonly estadoHttp: number,
    mensaje: string
  ) {
    super(mensaje);
    this.name = 'ErrorKpiPeriodo';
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
 * Valida fechas DATEONLY sin permitir normalizaciones
 * automáticas de JavaScript (por ejemplo, 30 de febrero).
 *
 * Se utiliza el rango de años válido de MySQL DATE.
 */
const validarFecha = (valor: unknown): string => {
  if (
    typeof valor !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(valor)
  ) {
    throw new ErrorKpiPeriodo(
      400,
      'La fecha debe utilizar el formato YYYY-MM-DD.'
    );
  }

  const [anio, mes, dia] = valor.split('-').map(Number);

  if (
    anio < 1000 ||
    anio > 9999 ||
    mes < 1 ||
    mes > 12 ||
    dia < 1 ||
    dia > 31
  ) {
    throw new ErrorKpiPeriodo(
      400,
      'Fecha de período inválida.'
    );
  }

  const fecha = new Date(0);
  fecha.setUTCFullYear(anio, mes - 1, dia);
  fecha.setUTCHours(0, 0, 0, 0);

  if (
    fecha.getUTCFullYear() !== anio ||
    fecha.getUTCMonth() !== mes - 1 ||
    fecha.getUTCDate() !== dia
  ) {
    throw new ErrorKpiPeriodo(
      400,
      'Fecha de período inválida.'
    );
  }

  return valor;
};

export interface CrearPeriodoKpiEntrada {
  periodo_inicio: string;
  periodo_fin: string;
}

/**
 * Registra un período en estado borrador.
 *
 * Seguridad:
 * - La empresa se obtiene desde el administrador autenticado.
 * - No se acepta empresa_id del cliente.
 * - Solo se utilizan KPIs activos de la empresa.
 * - Se bloquea la fila del KPI para serializar la creación.
 * - Se impiden períodos superpuestos.
 * - El cliente no controla resultado, fórmula, versión ni estado.
 */
export const crearKpiPeriodo = async (
  administradorId: number,
  kpiId: number,
  entrada: unknown
): Promise<KpiPeriodo> => {
  if (!idValido(administradorId)) {
    throw new ErrorKpiPeriodo(
      401,
      'Identidad de administrador inválida.'
    );
  }

  if (!idValido(kpiId)) {
    throw new ErrorKpiPeriodo(
      400,
      'Identificador de KPI inválido.'
    );
  }

  if (!esObjeto(entrada)) {
    throw new ErrorKpiPeriodo(
      400,
      'Datos de período inválidos.'
    );
  }

  const camposPermitidos = new Set([
    'periodo_inicio',
    'periodo_fin',
  ]);

  for (const campo of Object.keys(entrada)) {
    if (!camposPermitidos.has(campo)) {
      throw new ErrorKpiPeriodo(
        400,
        `Campo no permitido: ${campo}.`
      );
    }
  }

  const inicio = validarFecha(entrada.periodo_inicio);
  const fin = validarFecha(entrada.periodo_fin);

  if (fin < inicio) {
    throw new ErrorKpiPeriodo(
      400,
      'La fecha final no puede ser anterior a la inicial.'
    );
  }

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
          throw new ErrorKpiPeriodo(
            403,
            'Empresa no habilitada.'
          );
        }

        /*
         * Todas las solicitudes que creen períodos
         * de este KPI deben adquirir primero este bloqueo.
         */
        const kpi = await KpiDefinicion.findOne({
          where: {
            id: kpiId,
            empresa_id: empresaId,
            activo: true,
          },
          attributes: ['id'],
          transaction,
          lock: transaction.LOCK.UPDATE,
        });

        if (!kpi) {
          throw new ErrorKpiPeriodo(
            404,
            'KPI no encontrado o no disponible.'
          );
        }

        /*
         * Dos intervalos se superponen cuando:
         *
         * existente.inicio <= nuevo.fin
         * Y
         * existente.fin >= nuevo.inicio
         *
         * La lectura bloqueante evita usar una
         * instantánea antigua bajo REPEATABLE READ.
         */
        const existente = await KpiPeriodo.findOne({
          where: {
            kpi_id: kpiId,
            periodo_inicio: {
              [Op.lte]: fin,
            },
            periodo_fin: {
              [Op.gte]: inicio,
            },
          },
          attributes: ['id'],
          transaction,
          lock: transaction.LOCK.UPDATE,
        });

        if (existente) {
          throw new ErrorKpiPeriodo(
            409,
            'Ya existe un período que se superpone con las fechas indicadas.'
          );
        }

        return KpiPeriodo.create(
          {
            kpi_id: kpiId,
            periodo_inicio: inicio,
            periodo_fin: fin,
            resultado: null,
            formula_utilizada: null,
            version_formula: 1,
            estado: 'borrador',
            fecha_calculo: null,
          },
          { transaction }
        );
      }
    );
  } catch (error) {
    if (error instanceof UniqueConstraintError) {
      throw new ErrorKpiPeriodo(
        409,
        'Ya existe un período con las fechas indicadas.'
      );
    }

    throw error;
  }
};
