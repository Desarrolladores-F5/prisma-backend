// src/controllers/kpi.controller.ts

import type { Response } from 'express';

import type {
  RequestConUsuario,
} from '../middlewares/validarToken';

import {
  crearKpiDefinicion,
  listarKpiDefiniciones,
  ErrorKpiDefinicion,
} from '../services/kpiDefiniciones.service';

import {
  crearKpiVariable,
  listarKpiVariables,
  ErrorKpiVariable,
} from '../services/kpiVariables.service';

import {
  configurarFormulaKpi,
  ErrorConfiguracionFormulaKpi,
} from '../services/configuracionFormulaKpi.service';

import {
  ErrorAsignacionDocumental,
} from '../services/asignacionDocumental.service';

import {
  registrarValorVariableKpi,
  calcularResultadoPeriodoKpi,
  ErrorKpiResultado,
} from '../services/kpiResultados.service';

import {
  crearKpiPeriodo,
  ErrorKpiPeriodo,
} from '../services/kpiPeriodos.service';

/**
 * Obtiene el ID del usuario autenticado.
 * Nunca utiliza datos enviados por el cliente.
 */
const obtenerAdministradorId = (
  req: RequestConUsuario
): number | null => {
  const id = req.usuario?.id;

  if (
    typeof id !== 'number' ||
    !Number.isSafeInteger(id) ||
    id <= 0
  ) {
    return null;
  }

  return id;
};

/**
 * Valida un identificador de KPI recibido por URL.
 */
const obtenerIdKpi = (
  valor: unknown
): number | null => {
  if (
    typeof valor !== 'string' ||
    !/^[1-9][0-9]*$/.test(valor)
  ) {
    return null;
  }

  const id = Number(valor);

  if (
    !Number.isSafeInteger(id) ||
    id <= 0
  ) {
    return null;
  }

  return id;
};

/**
 * Maneja errores conocidos sin exponer información interna.
 */
const manejarErrorKpi = (
  error: unknown,
  res: Response,
  operacion: string
): void => {
  if (
    error instanceof ErrorKpiDefinicion ||
    error instanceof ErrorKpiVariable ||
    error instanceof ErrorKpiPeriodo ||
    error instanceof ErrorKpiResultado ||
    error instanceof ErrorConfiguracionFormulaKpi ||
    error instanceof ErrorAsignacionDocumental
  ) {
    res.status(error.estadoHttp).json({
      mensaje: error.message,
    });
    return;
  }

  console.error(
    `Error interno al ${operacion} KPI:`,
    error
  );

  res.status(500).json({
    mensaje: 'Error interno al procesar la solicitud KPI.',
  });
};

/**
 * POST /api/kpis
 *
 * Crea un KPI para la empresa del administrador.
 */
export const crearKpi = async (
  req: RequestConUsuario,
  res: Response
): Promise<void> => {
  const administradorId = obtenerAdministradorId(req);

  if (administradorId === null) {
    res.status(401).json({
      mensaje: 'Identidad de usuario inválida.',
    });
    return;
  }

  try {
    const nuevoKpi = await crearKpiDefinicion(
      administradorId,
      req.body
    );

    res.status(201).json({
      mensaje: 'KPI creado correctamente.',
      kpi: {
        id: nuevoKpi.id,
        nombre: nuevoKpi.nombre,
        descripcion: nuevoKpi.descripcion,
        empresa_id: nuevoKpi.empresa_id,
        faena_id: nuevoKpi.faena_id,
        unidad: nuevoKpi.unidad,
        periodicidad: nuevoKpi.periodicidad,
        tipo_calculo: nuevoKpi.tipo_calculo,
        criterio_agregacion: nuevoKpi.criterio_agregacion,
        activo: nuevoKpi.activo,
      },
    });
  } catch (error: unknown) {
    manejarErrorKpi(error, res, 'crear');
  }
};

/**
 * GET /api/kpis
 *
 * Lista los KPIs de la empresa autorizada.
 */
export const listarKpis = async (
  req: RequestConUsuario,
  res: Response
): Promise<void> => {
  const administradorId = obtenerAdministradorId(req);

  if (administradorId === null) {
    res.status(401).json({
      mensaje: 'Identidad de usuario inválida.',
    });
    return;
  }

  try {
    const indicadores = await listarKpiDefiniciones(
      administradorId
    );

    res.status(200).json({
      total: indicadores.length,
      kpis: indicadores.map((kpi) => ({
        id: kpi.id,
        nombre: kpi.nombre,
        descripcion: kpi.descripcion,
        empresa_id: kpi.empresa_id,
        faena_id: kpi.faena_id,
        unidad: kpi.unidad,
        periodicidad: kpi.periodicidad,
        tipo_calculo: kpi.tipo_calculo,
        criterio_agregacion: kpi.criterio_agregacion,
        activo: kpi.activo,
        fecha_creacion: kpi.fecha_creacion,
      })),
    });
  } catch (error: unknown) {
    manejarErrorKpi(error, res, 'consultar');
  }
};

/**
 * POST /api/kpis/:kpiId/variables
 *
 * Crea una variable manual en un KPI autorizado.
 */
export const crearVariableKpi = async (
  req: RequestConUsuario,
  res: Response
): Promise<void> => {
  const administradorId = obtenerAdministradorId(req);

  if (administradorId === null) {
    res.status(401).json({
      mensaje: 'Identidad de usuario inválida.',
    });
    return;
  }

  const kpiId = obtenerIdKpi(req.params.kpiId);

  if (kpiId === null) {
    res.status(400).json({
      mensaje: 'Identificador de KPI inválido.',
    });
    return;
  }

  try {
    const variable = await crearKpiVariable(
      administradorId,
      kpiId,
      req.body
    );

    res.status(201).json({
      mensaje: 'Variable KPI creada correctamente.',
      variable: {
        id: variable.id,
        kpi_id: variable.kpi_id,
        codigo: variable.codigo,
        nombre: variable.nombre,
        descripcion: variable.descripcion,
        unidad: variable.unidad,
        origen: variable.origen,
        obligatorio: variable.obligatorio,
        activo: variable.activo,
        fecha_creacion: variable.fecha_creacion,
      },
    });
  } catch (error: unknown) {
    manejarErrorKpi(error, res, 'crear variable de');
  }
};

/**
 * GET /api/kpis/:kpiId/variables
 *
 * Lista las variables de un KPI autorizado.
 */
export const listarVariablesKpi = async (
  req: RequestConUsuario,
  res: Response
): Promise<void> => {
  const administradorId = obtenerAdministradorId(req);

  if (administradorId === null) {
    res.status(401).json({
      mensaje: 'Identidad de usuario inválida.',
    });
    return;
  }

  const kpiId = obtenerIdKpi(req.params.kpiId);

  if (kpiId === null) {
    res.status(400).json({
      mensaje: 'Identificador de KPI inválido.',
    });
    return;
  }

  try {
    const variables = await listarKpiVariables(
      administradorId,
      kpiId
    );

    res.status(200).json({
      kpi_id: kpiId,
      total: variables.length,
      variables: variables.map((variable) => ({
        id: variable.id,
        kpi_id: variable.kpi_id,
        codigo: variable.codigo,
        nombre: variable.nombre,
        descripcion: variable.descripcion,
        unidad: variable.unidad,
        origen: variable.origen,
        obligatorio: variable.obligatorio,
        activo: variable.activo,
        fecha_creacion: variable.fecha_creacion,
      })),
    });
  } catch (error: unknown) {
    manejarErrorKpi(error, res, 'consultar variables de');
  }
};

/**
 * PUT /api/kpis/:kpiId/formula
 *
 * Configura la fórmula de un KPI autorizado.
 *
 * El servicio verifica:
 * - Administrador activo.
 * - Empresa autorizada desde MySQL.
 * - Pertenencia del KPI.
 * - Variables existentes y activas.
 * - Sintaxis matemática permitida.
 * - Versionado y bloqueo transaccional.
 */
export const configurarFormulaKpiHttp = async (
  req: RequestConUsuario,
  res: Response
): Promise<void> => {
  const administradorId = obtenerAdministradorId(req);

  if (administradorId === null) {
    res.status(401).json({
      mensaje: 'Identidad de usuario inválida.',
    });
    return;
  }

  const kpiId = obtenerIdKpi(req.params.kpiId);

  if (kpiId === null) {
    res.status(400).json({
      mensaje: 'Identificador de KPI inválido.',
    });
    return;
  }

  try {
    const kpi = await configurarFormulaKpi(
      administradorId,
      kpiId,
      req.body
    );

    res.status(200).json({
      mensaje: 'Fórmula KPI configurada correctamente.',
      kpi: {
        id: kpi.id,
        nombre: kpi.nombre,
        empresa_id: kpi.empresa_id,
        faena_id: kpi.faena_id,
        formula: kpi.formula,
        version_formula: kpi.version_formula,
        tipo_calculo: kpi.tipo_calculo,
        criterio_agregacion: kpi.criterio_agregacion,
        fecha_actualizacion: kpi.fecha_actualizacion,
      },
    });
  } catch (error: unknown) {
    manejarErrorKpi(error, res, 'configurar fórmula de');
  }
};


/**
 * POST /api/kpis/:kpiId/periodos
 *
 * Crea un período borrador en un KPI autorizado.
 *
 * La empresa se obtiene desde la identidad autenticada.
 * El servicio valida fechas, pertenencia y concurrencia.
 */
export const crearPeriodoKpiHttp = async (
  req: RequestConUsuario,
  res: Response
): Promise<void> => {
  const administradorId = obtenerAdministradorId(req);

  if (administradorId === null) {
    res.status(401).json({
      mensaje: 'Identidad de usuario inválida.',
    });
    return;
  }

  const kpiId = obtenerIdKpi(req.params.kpiId);

  if (kpiId === null) {
    res.status(400).json({
      mensaje: 'Identificador de KPI inválido.',
    });
    return;
  }

  try {
    const periodo = await crearKpiPeriodo(
      administradorId,
      kpiId,
      req.body
    );

    res.status(201).json({
      mensaje: 'Período KPI creado correctamente.',
      periodo: {
        id: periodo.id,
        kpi_id: periodo.kpi_id,
        periodo_inicio: periodo.periodo_inicio,
        periodo_fin: periodo.periodo_fin,
        resultado: periodo.resultado,
        formula_utilizada: periodo.formula_utilizada,
        version_formula: periodo.version_formula,
        estado: periodo.estado,
        fecha_calculo: periodo.fecha_calculo,
        fecha_creacion: periodo.fecha_creacion,
      },
    });
  } catch (error: unknown) {
    manejarErrorKpi(error, res, 'crear período de');
  }
};


/**
 * Valida el identificador de período recibido por URL.
 */
const obtenerIdPeriodoKpi = (
  valor: unknown
): number | null => obtenerIdKpi(valor);

/**
 * POST /api/kpis/:kpiId/periodos/:periodoId/valores
 *
 * Registra un valor manual en un período borrador.
 */
export const registrarValorKpiHttp = async (
  req: RequestConUsuario,
  res: Response
): Promise<void> => {
  const administradorId = obtenerAdministradorId(req);

  if (administradorId === null) {
    res.status(401).json({
      mensaje: 'Identidad de usuario inválida.',
    });
    return;
  }

  const kpiId = obtenerIdKpi(req.params.kpiId);
  const periodoId = obtenerIdPeriodoKpi(req.params.periodoId);

  if (kpiId === null || periodoId === null) {
    res.status(400).json({
      mensaje: 'Identificador KPI o período inválido.',
    });
    return;
  }

  try {
    const valor = await registrarValorVariableKpi(
      administradorId,
      kpiId,
      periodoId,
      req.body
    );

    res.status(201).json({
      mensaje: 'Valor de variable registrado correctamente.',
      valor: {
        id: valor.id,
        kpi_id: valor.kpi_id,
        periodo_id: valor.periodo_id,
        variable_id: valor.variable_id,
        valor: valor.valor,
        fecha_registro: valor.fecha_registro,
      },
    });
  } catch (error: unknown) {
    manejarErrorKpi(error, res, 'registrar valor de');
  }
};

/**
 * POST /api/kpis/:kpiId/periodos/:periodoId/calcular
 *
 * Calcula el período con valores guardados en MySQL.
 * No acepta resultados numéricos del cliente.
 */
export const calcularPeriodoKpiHttp = async (
  req: RequestConUsuario,
  res: Response
): Promise<void> => {
  const administradorId = obtenerAdministradorId(req);

  if (administradorId === null) {
    res.status(401).json({
      mensaje: 'Identidad de usuario inválida.',
    });
    return;
  }

  const kpiId = obtenerIdKpi(req.params.kpiId);
  const periodoId = obtenerIdPeriodoKpi(req.params.periodoId);

  if (kpiId === null || periodoId === null) {
    res.status(400).json({
      mensaje: 'Identificador KPI o período inválido.',
    });
    return;
  }

  if (
    req.body !== undefined &&
    (
      typeof req.body !== 'object' ||
      req.body === null ||
      Array.isArray(req.body) ||
      Object.keys(req.body).length !== 0
    )
  ) {
    res.status(400).json({
      mensaje: 'El cálculo no admite datos enviados por el cliente.',
    });
    return;
  }

  try {
    const periodo = await calcularResultadoPeriodoKpi(
      administradorId,
      kpiId,
      periodoId
    );

    res.status(200).json({
      mensaje: 'Resultado KPI calculado correctamente.',
      periodo: {
        id: periodo.id,
        kpi_id: periodo.kpi_id,
        periodo_inicio: periodo.periodo_inicio,
        periodo_fin: periodo.periodo_fin,
        resultado: periodo.resultado,
        formula_utilizada: periodo.formula_utilizada,
        version_formula: periodo.version_formula,
        estado: periodo.estado,
        fecha_calculo: periodo.fecha_calculo,
      },
    });
  } catch (error: unknown) {
    manejarErrorKpi(error, res, 'calcular resultado de');
  }
};
