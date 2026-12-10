// src/services/kpiResultados.service.ts

import {
  Op,
  UniqueConstraintError,
} from 'sequelize';

import {
  Empresa,
  KpiDefinicion,
  KpiPeriodo,
  KpiVariable,
  KpiValorVariable,
  sequelize,
} from '../models';

import {
  obtenerEmpresaAdministrador,
} from './asignacionDocumental.service';

import {
  evaluarFormulaKpi,
  validarSintaxisFormulaKpi,
  ErrorFormulaKpi,
} from './motorFormulasKpi.service';

export class ErrorKpiResultado extends Error {
  constructor(
    public readonly estadoHttp: number,
    mensaje: string
  ) {
    super(mensaje);
    this.name = 'ErrorKpiResultado';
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

// DECIMAL(20,6): máximo 14 dígitos enteros y 6 decimales.
// Se reciben cadenas para evitar alterar la precisión al ingresar datos.
const validarDecimal = (valor: unknown): string => {
  if (
    typeof valor !== 'string' ||
    !/^-?(?:0|[1-9][0-9]{0,13})(?:\.[0-9]{1,6})?$/.test(valor)
  ) {
    throw new ErrorKpiResultado(
      400,
      'El valor debe ser un decimal válido con máximo 14 dígitos enteros y 6 decimales.'
    );
  }

  if (!Number.isFinite(Number(valor))) {
    throw new ErrorKpiResultado(400, 'Valor numérico inválido.');
  }

  return valor;
};

const validarIdentificadores = (
  administradorId: number,
  kpiId: number,
  periodoId: number
): void => {
  if (!idValido(administradorId)) {
    throw new ErrorKpiResultado(
      401,
      'Identidad de administrador inválida.'
    );
  }

  if (!idValido(kpiId) || !idValido(periodoId)) {
    throw new ErrorKpiResultado(
      400,
      'Identificador KPI o período inválido.'
    );
  }
};

/**
 * Utilizar siempre dentro de una transacción.
 * Bloquea primero el KPI y después el período,
 * manteniendo un orden común entre operaciones.
 */
const obtenerContexto = async (
  administradorId: number,
  kpiId: number,
  periodoId: number,
  transaction: any
): Promise<{
  kpi: KpiDefinicion;
  periodo: KpiPeriodo;
}> => {
  const empresaId = await obtenerEmpresaAdministrador(
    administradorId,
    { transaction }
  );

  const empresa = await Empresa.findByPk(empresaId, {
    attributes: ['id', 'activo'],
    transaction,
  });

  if (!empresa || empresa.get('activo') !== true) {
    throw new ErrorKpiResultado(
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
    transaction,
    lock: transaction.LOCK.UPDATE,
  });

  if (!kpi) {
    throw new ErrorKpiResultado(
      404,
      'KPI no encontrado o no disponible.'
    );
  }

  const periodo = await KpiPeriodo.findOne({
    where: {
      id: periodoId,
      kpi_id: kpiId,
    },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });

  if (!periodo) {
    throw new ErrorKpiResultado(
      404,
      'Período no encontrado o no disponible.'
    );
  }

  return { kpi, periodo };
};

/**
 * Registra un valor manual sin permitir sobrescribir
 * automáticamente valores existentes.
 */
export const registrarValorVariableKpi = async (
  administradorId: number,
  kpiId: number,
  periodoId: number,
  entrada: unknown
): Promise<KpiValorVariable> => {
  validarIdentificadores(administradorId, kpiId, periodoId);

  if (!esObjeto(entrada)) {
    throw new ErrorKpiResultado(400, 'Datos de valor inválidos.');
  }

  for (const campo of Object.keys(entrada)) {
    if (!['variable_id', 'valor'].includes(campo)) {
      throw new ErrorKpiResultado(
        400,
        `Campo no permitido: ${campo}.`
      );
    }
  }

  if (!idValido(entrada.variable_id)) {
    throw new ErrorKpiResultado(
      400,
      'Identificador de variable inválido.'
    );
  }

  const variableId = entrada.variable_id;
  const valor = validarDecimal(entrada.valor);

  try {
    return await sequelize.transaction(async transaction => {
      const { periodo } = await obtenerContexto(
        administradorId,
        kpiId,
        periodoId,
        transaction
      );

      if (periodo.estado !== 'borrador') {
        throw new ErrorKpiResultado(
          409,
          'Solo se pueden registrar valores en períodos borrador.'
        );
      }

      const variable = await KpiVariable.findOne({
        where: {
          id: variableId,
          kpi_id: kpiId,
          origen: 'manual',
          activo: true,
        },
        transaction,
      });

      if (!variable) {
        throw new ErrorKpiResultado(
          404,
          'Variable no encontrada o no disponible.'
        );
      }

      return KpiValorVariable.create(
        {
          kpi_id: kpiId,
          periodo_id: periodoId,
          variable_id: variableId,
          valor,
        },
        { transaction }
      );
    });
  } catch (error) {
    if (error instanceof UniqueConstraintError) {
      throw new ErrorKpiResultado(
        409,
        'Esta variable ya tiene un valor registrado en el período.'
      );
    }

    throw error;
  }
};

/**
 * Calcula un período borrador usando exclusivamente
 * valores almacenados en MySQL.
 *
 * Conserva una instantánea de fórmula y versión
 * para la trazabilidad del resultado histórico.
 */
export const calcularResultadoPeriodoKpi = async (
  administradorId: number,
  kpiId: number,
  periodoId: number
): Promise<KpiPeriodo> => {
  validarIdentificadores(administradorId, kpiId, periodoId);

  return sequelize.transaction(async transaction => {
    const { kpi, periodo } = await obtenerContexto(
      administradorId,
      kpiId,
      periodoId,
      transaction
    );

    if (periodo.estado !== 'borrador') {
      throw new ErrorKpiResultado(
        409,
        'El período no está disponible para calcular.'
      );
    }

    if (
      kpi.tipo_calculo !== 'calculado' ||
      typeof kpi.formula !== 'string' ||
      !kpi.formula.trim()
    ) {
      throw new ErrorKpiResultado(
        409,
        'El KPI no tiene una fórmula calculable configurada.'
      );
    }

    const formula = kpi.formula;
    const version = Number(kpi.version_formula);

    if (
      !Number.isSafeInteger(version) ||
      version < 1 ||
      version > 4294967295
    ) {
      throw new ErrorKpiResultado(
        409,
        'Versión de fórmula inválida.'
      );
    }

    let referencias: string[];

    try {
      referencias = validarSintaxisFormulaKpi(formula);
    } catch (error) {
      if (error instanceof ErrorFormulaKpi) {
        throw new ErrorKpiResultado(
          422,
          `Fórmula no calculable: ${error.message}`
        );
      }

      throw error;
    }

    const variables = await KpiVariable.findAll({
      where: {
        kpi_id: kpiId,
        activo: true,
      },
      transaction,
    });

    const porCodigo = new Map(
      variables.map(variable => [variable.codigo, variable])
    );

    const requeridas = new Set(referencias);

    for (const variable of variables) {
      if (variable.obligatorio) {
        requeridas.add(variable.codigo);
      }
    }

    const valores = await KpiValorVariable.findAll({
      where: {
        kpi_id: kpiId,
        periodo_id: periodoId,
      },
      transaction,
    });

    const porVariable = new Map(
      valores.map(valor => [Number(valor.variable_id), valor])
    );

    const valoresFormula: Record<string, number> =
      Object.create(null);

    for (const codigo of requeridas) {
      const variable = porCodigo.get(codigo);

      if (!variable) {
        throw new ErrorKpiResultado(
          422,
          `Variable requerida inexistente o inactiva: ${codigo}.`
        );
      }

      const registro = porVariable.get(Number(variable.id));

      if (!registro) {
        throw new ErrorKpiResultado(
          409,
          `Falta registrar el valor de ${codigo}.`
        );
      }

      const numero = Number(registro.valor);

      if (!Number.isFinite(numero)) {
        throw new ErrorKpiResultado(
          422,
          `Valor inválido para ${codigo}.`
        );
      }

      valoresFormula[codigo] = numero;
    }

    let resultado: number;

    try {
      resultado = evaluarFormulaKpi(
        formula,
        valoresFormula
      );
    } catch (error) {
      if (error instanceof ErrorFormulaKpi) {
        throw new ErrorKpiResultado(
          422,
          `No se pudo calcular el KPI: ${error.message}`
        );
      }

      throw error;
    }

    // Comprobar compatibilidad con DECIMAL(20,6)
    // antes de guardar el resultado.
    if (
      !Number.isFinite(resultado) ||
      Math.abs(resultado) >= 100000000000000
    ) {
      throw new ErrorKpiResultado(
        422,
        'El resultado excede la precisión permitida.'
      );
    }

    const resultadoRedondeado = Number(resultado.toFixed(6));

    if (
      !Number.isFinite(resultadoRedondeado) ||
      Math.abs(resultadoRedondeado) >= 100000000000000
    ) {
      throw new ErrorKpiResultado(
        422,
        'El resultado redondeado excede la precisión permitida.'
      );
    }

    periodo.resultado = resultadoRedondeado;
    periodo.formula_utilizada = formula;
    periodo.version_formula = version;
    periodo.estado = 'calculado';
    periodo.fecha_calculo = new Date();

    await periodo.save({ transaction });

    return periodo;
  });
};


/**
 * Consulta los valores registrados de un período autorizado.
 * Es de solo lectura y permite consultar períodos borrador,
 * calculados o cerrados.
 */
export const listarValoresPeriodoKpi = async (
  administradorId: number,
  kpiId: number,
  periodoId: number
): Promise<KpiValorVariable[]> => {
  validarIdentificadores(administradorId, kpiId, periodoId);

  return sequelize.transaction(async transaction => {
    await obtenerContexto(
      administradorId,
      kpiId,
      periodoId,
      transaction
    );

    return KpiValorVariable.findAll({
      where: {
        kpi_id: kpiId,
        periodo_id: periodoId,
      },
      attributes: [
        'id',
        'kpi_id',
        'periodo_id',
        'variable_id',
        'valor',
        'fecha_registro',
      ],
      order: [
        ['variable_id', 'ASC'],
        ['id', 'ASC'],
      ],
      transaction,
    });
  });
};
