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

const router = Router();

/**
 * GET /api/empresas-externas/mis-empresas
 *
 * Permite consultar exclusivamente las empresas
 * administradas por el usuario externo autenticado.
 *
 * El servicio comprueba:
 * - Rol global 4 vigente.
 * - Perfil administrador_externo.
 * - Vinculaciones activas.
 * - Empresas activas.
 */
router.get(
  '/mis-empresas',
  validarTokenExternoPermitido,
  consultarMisEmpresasExternasHttp
);

/**
 * POST /api/empresas-externas/administradores
 *
 * Registra administradores de contratistas o subcontratistas.
 *
 * Seguridad:
 * - JWT obligatorio.
 * - Solamente administrador interno de rol 1.
 * - Autorización vigente comprobada en MySQL.
 * - Relación contractual obligatoria con la mandante.
 * - Rol externo 4 y perfil administrador_externo fijos.
 * - Creación transaccional de usuario y vinculación.
 */
router.post(
  '/administradores',
  validarToken,
  esAdministrador,
  registrarAdministradorExternoHttp
);

export default router;
