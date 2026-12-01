// src/routes/empresasExternas.routes.ts

import { Router } from 'express';

import {
  validarToken,
  validarTokenExternoPermitido,
  esAdministrador,
} from '../middlewares/validarToken';

import {
  consultarMisEmpresasExternasHttp,
} from '../controllers/misEmpresasExternas.controller';

import {
  registrarAdministradorExternoHttp,
} from '../controllers/registroAdministradorExterno.controller';

import {
  consultarAdministradoresExternosHttp,
} from '../controllers/consultaAdministradoresExternos.controller';

const router = Router();

/**
 * GET /api/empresas-externas/mis-empresas
 *
 * Empresas autorizadas del administrador externo.
 */
router.get(
  '/mis-empresas',
  validarTokenExternoPermitido,
  consultarMisEmpresasExternasHttp
);

/**
 * POST /api/empresas-externas/administradores
 *
 * Registrar un administrador externo con rol 4.
 */
router.post(
  '/administradores',
  validarToken,
  esAdministrador,
  registrarAdministradorExternoHttp
);

/**
 * GET /api/empresas-externas/administradores/:empresaId
 *
 * Listar los administradores externos de una contratista.
 *
 * Seguridad:
 * - JWT obligatorio.
 * - Administrador interno, rol 1.
 * - Autorización contractual comprobada en MySQL.
 * - Usuarios externos exclusivamente con rol 4.
 */
router.get(
  '/administradores/:empresaId',
  validarToken,
  esAdministrador,
  consultarAdministradoresExternosHttp
);

export default router;
