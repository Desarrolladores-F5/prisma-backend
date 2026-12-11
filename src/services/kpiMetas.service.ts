// src/services/kpiMetas.service.ts

import { Op, type Transaction } from 'sequelize';

import {
  Empresa,
  KpiDefinicion,
  KpiPeriodo,
  KpiMeta,
  sequelize,
} from '../models';

import {
  obtenerEmpresaAdministrador,
} from './asignacionDocumental.service';

import type {
  KpiCriterioMeta,
} from '../models/kpi_meta.model';

import {
  consultarDetalleKpi,
} from './kpiDefiniciones.service';

export class ErrorKpiMeta extends Error {
  constructor(
    public readonly estadoHttp: number,
    mensaje: string
  ) {
    super(mensaje);
    this.name = 'ErrorKpiMeta';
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

const validarFecha = (valor: unknown): string => {
  if (
    typeof valor !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(valor)
  ) {
    throw new ErrorKpiMeta(
      400,
      'La fecha debe utilizar YYYY-MM-DD.'
    );
  }

  const [anio, mes, dia] = valor.split('-').map(Number);

  if (anio < 1000 || anio > 9999) {
    throw new ErrorKpiMeta(400, 'Año inválido.');
  }

  const fecha = new Date(0);
  fecha.setUTCFullYear(anio, mes - 1, dia);
  fecha.setUTCHours(0, 0, 0, 0);

  if (
    fecha.getUTCFullYear() !== anio ||
    fecha.getUTCMonth() + 1 !== mes ||
    fecha.getUTCDate() !== dia
  ) {
    throw new ErrorKpiMeta(400, 'Fecha inválida.');
  }

  return valor;
};

const validarObjetivo = (valor: unknown): string => {
  if (
    typeof valor !== 'string' ||
    !/^-?(?:0|[1-9][0-9]{0,13})(?:\.[0-9]{1,6})?$/.test(valor) ||
    !Number.isFinite(Number(valor))
  ) {
    throw new ErrorKpiMeta(
      400,
      'La meta debe ser una cadena decimal válida, con hasta 14 dígitos enteros y 6 decimales.'
    );
  }

  return valor;
};

/**
 * Identifica la empresa desde MySQL y bloquea
 * el KPI para serializar operaciones de metas.
 */
const obtenerKpiAutorizado = async (
  administradorId: number,
  kpiId: number,
  transaction: Transaction
): Promise<KpiDefinicion> => {
  const empresaId = await obtenerEmpresaAdministrador(
    administradorId,
    { transaction }
  );

  const empresa = await Empresa.findByPk(empresaId, {
    attributes: ['id', 'activo'],
    transaction,
  });

  if (!empresa || empresa.get('activo') !== true) {
    throw new ErrorKpiMeta(403, 'Empresa no habilitada.');
  }

  const kpi = await KpiDefinicion.findOne({
    where: {
      id: kpiId,
      empresa_id: empresaId,
      activo: true,
    },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });

  if (!kpi) {
    throw new ErrorKpiMeta(
      404,
      'KPI no encontrado o no disponible.'
    );
  }

  return kpi;
};

/**
 * Crea una meta.
 *
 * No permite vigencias superpuestas dentro de un KPI.
 * Una fecha_fin NULL representa vigencia abierta.
 */
export const crearMetaKpi = async (
  administradorId: number,
  kpiId: number,
  entrada: unknown
): Promise<KpiMeta> => {
  if (!idValido(administradorId)) {
    throw new ErrorKpiMeta(401, 'Administrador inválido.');
  }

  if (!idValido(kpiId)) {
    throw new ErrorKpiMeta(400, 'KPI inválido.');
  }

  if (!esObjeto(entrada)) {
    throw new ErrorKpiMeta(400, 'Datos de meta inválidos.');
  }

  const permitidos = new Set([
    'valor_objetivo',
    'criterio',
    'fecha_inicio',
    'fecha_fin',
  ]);

  for (const campo of Object.keys(entrada)) {
    if (!permitidos.has(campo)) {
      throw new ErrorKpiMeta(
        400,
        `Campo no permitido: ${campo}.`
      );
    }
  }

  const valorObjetivo = validarObjetivo(
    entrada.valor_objetivo
  );

  const criterios = [
    'mayor_igual',
    'menor_igual',
    'igual',
  ] as const;

  const criterio = entrada.criterio ?? 'mayor_igual';

  if (
    typeof criterio !== 'string' ||
    !criterios.some(valor => valor === criterio)
  ) {
    throw new ErrorKpiMeta(400, 'Criterio de meta inválido.');
  }

  const criterioValidado = criterio as KpiCriterioMeta;

  const inicio = validarFecha(entrada.fecha_inicio);

  const fin =
    entrada.fecha_fin === undefined ||
    entrada.fecha_fin === null
      ? null
      : validarFecha(entrada.fecha_fin);

  if (fin !== null && fin < inicio) {
    throw new ErrorKpiMeta(
      400,
      'La fecha final no puede ser anterior a la inicial.'
    );
  }

  return sequelize.transaction(async transaction => {
    await obtenerKpiAutorizado(
      administradorId,
      kpiId,
      transaction
    );

    const existente = await KpiMeta.findOne({
      where: {
        kpi_id: kpiId,
        fecha_inicio: {
          [Op.lte]: fin ?? '9999-12-31',
        },
        [Op.or]: [
          { fecha_fin: null },
          {
            fecha_fin: {
              [Op.gte]: inicio,
            },
          },
        ],
      },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (existente) {
      throw new ErrorKpiMeta(
        409,
        'Ya existe una meta con vigencia superpuesta.'
      );
    }

    return KpiMeta.create(
      {
        kpi_id: kpiId,
        valor_objetivo: valorObjetivo,
        criterio: criterioValidado,
        fecha_inicio: inicio,
        fecha_fin: fin,
      },
      { transaction }
    );
  });
};

export interface CumplimientoKpi {
  kpi_id: number;
  periodo_id: number;
  meta_id: number;
  resultado: number;
  valor_objetivo: number;
  criterio: KpiCriterioMeta;
  cumple: boolean;
  brecha: number;
  version_formula: number;
}

/**
 * Consulta el cumplimiento de un período calculado.
 *
 * La meta debe cubrir completamente el período.
 * No modifica resultados ni metas históricas.
 */
export const consultarCumplimientoKpi = async (
  administradorId: number,
  kpiId: number,
  periodoId: number
): Promise<CumplimientoKpi> => {
  if (!idValido(administradorId)) {
    throw new ErrorKpiMeta(401, 'Administrador inválido.');
  }

  if (!idValido(kpiId) || !idValido(periodoId)) {
    throw new ErrorKpiMeta(
      400,
      'Identificador KPI o período inválido.'
    );
  }

  return sequelize.transaction(async transaction => {
    await obtenerKpiAutorizado(
      administradorId,
      kpiId,
      transaction
    );

    const periodo = await KpiPeriodo.findOne({
      where: {
        id: periodoId,
        kpi_id: kpiId,
      },
      transaction,
    });

    if (!periodo) {
      throw new ErrorKpiMeta(
        404,
        'Período no encontrado o no disponible.'
      );
    }

    if (
      !['calculado', 'cerrado'].includes(periodo.estado) ||
      periodo.resultado === null
    ) {
      throw new ErrorKpiMeta(
        409,
        'El período aún no tiene resultado calculado.'
      );
    }

    const metas = await KpiMeta.findAll({
      where: {
        kpi_id: kpiId,
        fecha_inicio: {
          [Op.lte]: periodo.periodo_inicio,
        },
        [Op.or]: [
          { fecha_fin: null },
          {
            fecha_fin: {
              [Op.gte]: periodo.periodo_fin,
            },
          },
        ],
      },
      transaction,
    });

    if (metas.length !== 1) {
      throw new ErrorKpiMeta(
        409,
        'No existe una meta única que cubra todo el período.'
      );
    }

    const meta = metas[0];
    const resultado = Number(periodo.resultado);
    const objetivo = Number(meta.valor_objetivo);

    if (
      !Number.isFinite(resultado) ||
      !Number.isFinite(objetivo)
    ) {
      throw new ErrorKpiMeta(
        422,
        'Resultado o meta numéricamente inválidos.'
      );
    }

    let cumple: boolean;

    switch (meta.criterio) {
      case 'mayor_igual':
        cumple = resultado >= objetivo;
        break;
      case 'menor_igual':
        cumple = resultado <= objetivo;
        break;
      case 'igual':
        cumple = resultado === objetivo;
        break;
      default:
        throw new ErrorKpiMeta(
          422,
          'Criterio de meta inválido.'
        );
    }

    return {
      kpi_id: kpiId,
      periodo_id: periodoId,
      meta_id: Number(meta.id),
      resultado,
      valor_objetivo: objetivo,
      criterio: meta.criterio,
      cumple,
      brecha: Number((resultado - objetivo).toFixed(6)),
      version_formula: Number(periodo.version_formula),
    };
  });
};


/**
 * Recupera las metas históricas y vigentes de un KPI.
 * La empresa y el KPI son autorizados desde MySQL.
 */
export const listarMetasKpi = async (
  administradorId: number,
  kpiId: number
): Promise<KpiMeta[]> => {
  if (!idValido(administradorId)) {
    throw new ErrorKpiMeta(401, 'Administrador inválido.');
  }

  if (!idValido(kpiId)) {
    throw new ErrorKpiMeta(400, 'KPI inválido.');
  }

  await consultarDetalleKpi(administradorId, kpiId);

  return KpiMeta.findAll({
    where: {
      kpi_id: kpiId,
    },
    order: [
      ['fecha_inicio', 'DESC'],
      ['id', 'DESC'],
    ],
  });
};
