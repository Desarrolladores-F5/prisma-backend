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

import {
  editarAdministradorExternoHttp,
} from '../controllers/edicionAdministradorExterno.controller';

import {
  cambiarEstadoAdministradorExternoHttp,
} from '../controllers/estadoAdministradorExterno.controller';

const router = Router();

/**
 * GET /api/empresas-externas/mis-empresas
 *
 * Consultar empresas autorizadas del administrador externo.
 */
router.get(
  '/mis-empresas',
  validarTokenExternoPermitido,
  consultarMisEmpresasExternasHttp
);

/**
 * POST /api/empresas-externas/administradores
 *
 * Registrar administrador externo con rol global 4.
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
 * Consultar administradores externos de una contratista.
 */
router.get(
  '/administradores/:empresaId',
  validarToken,
  esAdministrador,
  consultarAdministradoresExternosHttp
);

/**
 * PATCH /api/empresas-externas/administradores/:empresaId/:usuarioId
 *
 * Editar nombre, apellido, correo y teléfono.
 *
 * No permite modificar RUT, contraseña, rol o empresa.
 */
router.patch(
  '/administradores/:empresaId/:usuarioId',
  validarToken,
  esAdministrador,
  editarAdministradorExternoHttp
);

/**
 * PATCH /api/empresas-externas/administradores/:empresaId/:usuarioId/estado
 *
 * Activar o desactivar exclusivamente la vinculación
 * del administrador externo con la contratista.
 *
 * Seguridad:
 * - JWT obligatorio.
 * - Administrador interno con rol 1.
 * - Autorización contractual verificada en MySQL.
 * - Solo acepta { activo: boolean }.
 * - No modifica el estado global del usuario.
 * - No elimina usuarios ni documentos históricos.
 */
router.patch(
  '/administradores/:empresaId/:usuarioId/estado',
  validarToken,
  esAdministrador,
  cambiarEstadoAdministradorExternoHttp
);

export default router;
