// src/services/kpiHistorial.service.ts

import {
  Empresa,
  KpiDefinicion,
  KpiPeriodo,
} from '../models';

import {
  obtenerEmpresaAdministrador,
} from './asignacionDocumental.service';

export class ErrorKpiHistorial extends Error {
  constructor(
    public readonly estadoHttp: number,
    mensaje: string
  ) {
    super(mensaje);
    this.name = 'ErrorKpiHistorial';
  }
}

const idValido = (valor: unknown): valor is number =>
  typeof valor === 'number' &&
  Number.isSafeInteger(valor) &&
  valor > 0;

const enteroPositivo = (
  valor: unknown,
  defecto: number,
  maximo: number,
  campo: string
): number => {
  if (valor === undefined) return defecto;

  if (
    typeof valor !== 'string' ||
    !/^[1-9][0-9]*$/.test(valor)
  ) {
    throw new ErrorKpiHistorial(
      400,
      `${campo} debe ser un entero positivo.`
    );
  }

  const numero = Number(valor);

  if (!Number.isSafeInteger(numero) || numero > maximo) {
    throw new ErrorKpiHistorial(
      400,
      `${campo} está fuera del rango permitido.`
    );
  }

  return numero;
};

export const consultarHistorialKpi = async (
  administradorId: number,
  kpiId: number,
  opciones: {
    pagina?: unknown;
    limite?: unknown;
  } = {}
) => {
  if (!idValido(administradorId)) {
    throw new ErrorKpiHistorial(
      401,
      'Administrador inválido.'
    );
  }

  if (!idValido(kpiId)) {
    throw new ErrorKpiHistorial(
      400,
      'Identificador de KPI inválido.'
    );
  }

  const pagina = enteroPositivo(
    opciones.pagina,
    1,
    100000,
    'pagina'
  );

  const limite = enteroPositivo(
    opciones.limite,
    20,
    100,
    'limite'
  );

  const offset = (pagina - 1) * limite;

  const empresaId = await obtenerEmpresaAdministrador(
    administradorId
  );

  const empresa = await Empresa.findByPk(empresaId, {
    attributes: ['id', 'activo'],
  });

  if (!empresa || empresa.get('activo') !== true) {
    throw new ErrorKpiHistorial(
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
    attributes: [
      'id',
      'nombre',
      'unidad',
      'periodicidad',
    ],
  });

  if (!kpi) {
    throw new ErrorKpiHistorial(
      404,
      'KPI no encontrado o no disponible.'
    );
  }

  const { count, rows } = await KpiPeriodo.findAndCountAll({
    where: { kpi_id: kpiId },
    attributes: [
      'id',
      'kpi_id',
      'periodo_inicio',
      'periodo_fin',
      'resultado',
      'estado',
      'formula_utilizada',
      'version_formula',
      'fecha_calculo',
      'fecha_creacion',
    ],
    order: [
      ['periodo_inicio', 'DESC'],
      ['id', 'DESC'],
    ],
    limit: limite,
    offset,
  });

  return {
    kpi: {
      id: kpi.id,
      nombre: kpi.nombre,
      unidad: kpi.unidad,
      periodicidad: kpi.periodicidad,
    },
    total: count,
    pagina,
    limite,
    total_paginas: Math.ceil(count / limite),
    periodos: rows.map(periodo => ({
      id: periodo.id,
      kpi_id: periodo.kpi_id,
      periodo_inicio: periodo.periodo_inicio,
      periodo_fin: periodo.periodo_fin,
      resultado: periodo.resultado,
      estado: periodo.estado,
      formula_utilizada: periodo.formula_utilizada,
      version_formula: periodo.version_formula,
      fecha_calculo: periodo.fecha_calculo,
      fecha_creacion: periodo.fecha_creacion,
    })),
  };
};
