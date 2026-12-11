import {
  listarMetasKpiHttp,
} from '../controllers/kpi.controller';

import {
  consultarDetalleKpiHttp,
} from '../controllers/kpi.controller';

import { listarValoresPeriodoKpiHttp } from '../controllers/kpi.controller';
// src/routes/kpi.routes.ts

import { Router } from 'express';

import {
  validarToken,
  esAdministrador,
} from '../middlewares/validarToken';

import {
  crearKpi,
  listarKpis,
  crearVariableKpi,
  listarVariablesKpi,
  configurarFormulaKpiHttp,
  crearPeriodoKpiHttp,
  registrarValorKpiHttp,
  calcularPeriodoKpiHttp,
  crearMetaKpiHttp,
  consultarCumplimientoKpiHttp,
  consultarHistorialKpiHttp,
} from '../controllers/kpi.controller';

const router = Router();

/**
 * GET /api/kpis
 * Lista los indicadores de la empresa autorizada.
 */
router.get(
  '/',
  validarToken,
  esAdministrador,
  listarKpis
);

/**
 * POST /api/kpis
 * Crea un indicador para la empresa autorizada.
 */
router.post(
  '/',
  validarToken,
  esAdministrador,
  crearKpi
);

/**
 * GET /api/kpis/:kpiId/variables
 * Consulta las variables de un KPI autorizado.
 */
router.get(
  '/:kpiId/variables',
  validarToken,
  esAdministrador,
  listarVariablesKpi
);

/**
 * POST /api/kpis/:kpiId/variables
 * Crea una variable manual en un KPI autorizado.
 */
router.post(
  '/:kpiId/variables',
  validarToken,
  esAdministrador,
  crearVariableKpi
);

/**
 * PUT /api/kpis/:kpiId/formula
 * Configura y versiona la fórmula de un KPI autorizado.
 */
router.put(
  '/:kpiId/formula',
  validarToken,
  esAdministrador,
  configurarFormulaKpiHttp
);

/**
 * POST /api/kpis/:kpiId/periodos
 * Crea un período borrador de un KPI autorizado.
 */
router.post(
  '/:kpiId/periodos',
  validarToken,
  esAdministrador,
  crearPeriodoKpiHttp
);

/**
 * POST /api/kpis/:kpiId/periodos/:periodoId/valores
 */
router.post(
  '/:kpiId/periodos/:periodoId/valores',
  validarToken,
  esAdministrador,
  registrarValorKpiHttp
);

/**
 * POST /api/kpis/:kpiId/periodos/:periodoId/calcular
 */
router.post(
  '/:kpiId/periodos/:periodoId/calcular',
  validarToken,
  esAdministrador,
  calcularPeriodoKpiHttp
);

/**
 * POST /api/kpis/:kpiId/metas
 */
router.post(
  '/:kpiId/metas',
  validarToken,
  esAdministrador,
  crearMetaKpiHttp
);

/**
 * GET /api/kpis/:kpiId/metas
 */
router.get(
  '/:kpiId/metas',
  validarToken,
  esAdministrador,
  listarMetasKpiHttp
);

/**
 * GET /api/kpis/:kpiId/periodos/:periodoId/cumplimiento
 */
router.get(
  '/:kpiId/periodos/:periodoId/cumplimiento',
  validarToken,
  esAdministrador,
  consultarCumplimientoKpiHttp
);

/**
 * GET /api/kpis/:kpiId/historial
 */
router.get(
  '/:kpiId/historial',
  validarToken,
  esAdministrador,
  consultarHistorialKpiHttp
);

/**
 * GET /api/kpis/:kpiId/periodos/:periodoId/valores
 */
router.get(
  '/:kpiId/periodos/:periodoId/valores',
  validarToken,
  esAdministrador,
  listarValoresPeriodoKpiHttp
);

/**
 * GET /api/kpis/:kpiId
 * Consulta individual de configuración y fórmula.
 */
router.get(
  '/:kpiId',
  validarToken,
  esAdministrador,
  consultarDetalleKpiHttp
);

export default router;
