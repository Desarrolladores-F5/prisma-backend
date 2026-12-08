// src/services/configuracionFormulaKpi.service.ts

import {
  Empresa,
  KpiDefinicion,
  KpiVariable,
  sequelize,
} from '../models';

import {
  obtenerEmpresaAdministrador,
} from './asignacionDocumental.service';

import {
  validarSintaxisFormulaKpi,
  ErrorFormulaKpi,
} from './motorFormulasKpi.service';

export class ErrorConfiguracionFormulaKpi extends Error {
  constructor(
    public readonly estadoHttp: number,
    mensaje: string
  ) {
    super(mensaje);
    this.name = 'ErrorConfiguracionFormulaKpi';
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
 * Configura una fórmula personalizada para un KPI.
 *
 * Seguridad:
 * - Identidad administrativa verificada contra MySQL.
 * - Empresa obtenida desde la sesión autenticada.
 * - KPI activo y perteneciente a esa empresa.
 * - Variables existentes y activas dentro del KPI.
 * - Expresión evaluada mediante motor controlado.
 * - Actualización transaccional y bloqueo del KPI.
 * - Incremento de versión al cambiar la fórmula.
 */
export const configurarFormulaKpi = async (
  administradorId: number,
  kpiId: number,
  entrada: unknown
): Promise<KpiDefinicion> => {
  if (!idValido(administradorId)) {
    throw new ErrorConfiguracionFormulaKpi(
      401,
      'Identidad de administrador inválida.'
    );
  }

  if (!idValido(kpiId)) {
    throw new ErrorConfiguracionFormulaKpi(
      400,
      'Identificador de KPI inválido.'
    );
  }

  if (!esObjeto(entrada)) {
    throw new ErrorConfiguracionFormulaKpi(
      400,
      'Los datos de la fórmula son inválidos.'
    );
  }

  const camposPermitidos = new Set(['formula']);

  for (const campo of Object.keys(entrada)) {
    if (!camposPermitidos.has(campo)) {
      throw new ErrorConfiguracionFormulaKpi(
        400,
        `Campo no permitido: ${campo}.`
      );
    }
  }

  if (
    typeof entrada.formula !== 'string' ||
    !entrada.formula.trim() ||
    entrada.formula.length > 1000
  ) {
    throw new ErrorConfiguracionFormulaKpi(
      400,
      'La fórmula debe contener entre 1 y 1000 caracteres.'
    );
  }

  const formula = entrada.formula.trim();

  return sequelize.transaction(async (transaction) => {
    const empresaId = await obtenerEmpresaAdministrador(
      administradorId,
      { transaction }
    );

    const empresa = await Empresa.findByPk(empresaId, {
      attributes: ['id', 'activo'],
      transaction,
    });

    if (!empresa || empresa.get('activo') !== true) {
      throw new ErrorConfiguracionFormulaKpi(
        403,
        'La empresa no está habilitada.'
      );
    }

    // Bloquear el registro durante la configuración para
    // evitar actualizaciones simultáneas de la versión.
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
      throw new ErrorConfiguracionFormulaKpi(
        404,
        'KPI no encontrado o no disponible.'
      );
    }

    const variables = await KpiVariable.findAll({
      where: {
        kpi_id: kpiId,
        activo: true,
      },
      attributes: ['codigo'],
      transaction,
    });

    const codigosPermitidos = new Set(
      variables.map(variable => variable.codigo)
    );

    // Validar sintaxis sin calcular valores ficticios.
    let referencias: string[];

    try {
      referencias = validarSintaxisFormulaKpi(formula);
    } catch (error) {
      if (error instanceof ErrorFormulaKpi) {
        throw new ErrorConfiguracionFormulaKpi(
          400,
          `Fórmula inválida: ${error.message}`
        );
      }

      throw error;
    }

    // Verificar que todas las variables pertenezcan
    // al KPI y estén activas.
    for (const codigo of referencias) {
      if (!codigosPermitidos.has(codigo)) {
        throw new ErrorConfiguracionFormulaKpi(
          400,
          `La variable ${codigo} no existe o está inactiva en este KPI.`
        );
      }
    }

    const cambioFormula = kpi.formula !== formula;

    if (cambioFormula) {
      const versionActual = Number(kpi.version_formula);

      if (
        !Number.isSafeInteger(versionActual) ||
        versionActual < 1 ||
        versionActual >= 4294967295
      ) {
        throw new ErrorConfiguracionFormulaKpi(
          409,
          'La versión actual de la fórmula es inválida.'
        );
      }

      // La primera fórmula utiliza versión 1.
      // Las modificaciones posteriores incrementan versión.
      kpi.version_formula = kpi.formula === null
        ? versionActual
        : versionActual + 1;

      kpi.formula = formula;
    }

    kpi.tipo_calculo = 'calculado';
    kpi.criterio_agregacion = 'recalcular';
    kpi.fecha_actualizacion = new Date();

    await kpi.save({ transaction });

    return kpi;
  });
};
