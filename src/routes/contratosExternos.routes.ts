// src/routes/contratosExternos.routes.ts

import { Router } from 'express';

import {
  validarToken,
  validarTokenExternoPermitido,
  esAdministrador,
} from '../middlewares/validarToken';

import {
  crearContratoExternoHttp,
  obtenerContratosExternosHttp,
} from '../controllers/contratosExternos.controller';

import {
  obtenerResumenContratosExternosHttp,
} from '../controllers/resumenContratosExternos.controller';

import {
  vincularTrabajadorContratoExternoHttp,
} from '../controllers/trabajadoresContratosExternos.controller';

import {
  registrarAcreditacionExternaHttp,
} from '../controllers/acreditacionesExternas.controller';

import {
  revisarAcreditacionExternaHttp,
} from '../controllers/revisionAcreditacionesExternas.controller';

import {
  consultarAcreditacionesExternasHttp,
} from '../controllers/consultaAcreditacionesExternas.controller';

const router = Router();

/**
 * GET /api/contratos-externos
 *
 * Consulta contratos de la mandante.
 * Exclusivo para administradores internos.
 */
router.get(
  '/',
  validarToken,
  esAdministrador,
  obtenerContratosExternosHttp
);

/**
 * GET /api/contratos-externos/resumen-documental
 *
 * Resumen administrativo de contratistas.
 * Exclusivo para la mandante.
 */
router.get(
  '/resumen-documental',
  validarToken,
  esAdministrador,
  obtenerResumenContratosExternosHttp
);

/**
 * POST /api/contratos-externos
 *
 * Crea contratos externos.
 * Exclusivo para administradores internos.
 */
router.post(
  '/',
  validarToken,
  esAdministrador,
  crearContratoExternoHttp
);

/**
 * POST /api/contratos-externos/:contratoId/trabajadores
 *
 * Permite vincular trabajadores de una contratista.
 * El servicio exige rol 4 y vinculación administrativa
 * vigente con la empresa del contrato.
 */
router.post(
  '/:contratoId/trabajadores',
  validarTokenExternoPermitido,
  vincularTrabajadorContratoExternoHttp
);

/**
 * POST /api/contratos-externos/:contratoId/acreditaciones
 *
 * Presentación documental externa.
 * El servicio comprueba la autorización empresarial.
 */
router.post(
  '/:contratoId/acreditaciones',
  validarTokenExternoPermitido,
  registrarAcreditacionExternaHttp
);

/**
 * GET /api/contratos-externos/:contratoId/acreditaciones
 *
 * Consulta documental autorizada para:
 * - Administrador interno de la mandante, rol 1.
 * - Administrador externo de la contratista, rol 4.
 *
 * El servicio comprueba la empresa y el contrato.
 */
router.get(
  '/:contratoId/acreditaciones',
  validarTokenExternoPermitido,
  consultarAcreditacionesExternasHttp
);

/**
 * PATCH /api/contratos-externos/acreditaciones/:acreditacionId/revision
 *
 * Revisión y decisión documental.
 * Exclusiva para administradores internos
 * autorizados de la mandante.
 */
router.patch(
  '/acreditaciones/:acreditacionId/revision',
  validarToken,
  revisarAcreditacionExternaHttp
);

export default router;
