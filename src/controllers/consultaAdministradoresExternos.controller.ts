// src/controllers/consultaAdministradoresExternos.controller.ts

import type { Request, Response } from 'express';

import type {
  RequestConUsuario,
} from '../middlewares/validarToken';

import {
  consultarAdministradoresExternos,
  ErrorConsultaAdministradoresExternos,
} from '../services/consultaAdministradoresExternos.service';

import {
  ErrorAsignacionDocumental,
} from '../services/asignacionDocumental.service';

/**
 * GET /api/empresas-externas/administradores/:empresaId
 *
 * Consulta exclusivamente los administradores externos
 * de una contratista autorizada para la mandante.
 *
 * Seguridad:
 * - Autenticación JWT.
 * - Rol interno 1 en el middleware de la ruta.
 * - Autorización empresarial verificada por el servicio.
 * - Usuarios externos exclusivamente con rol 4.
 * - Sin información de contraseñas ni hashes.
 */
export async function consultarAdministradoresExternosHttp(
  req: Request,
  res: Response
): Promise<void> {
  const usuarioId = (req as RequestConUsuario).usuario?.id;

  if (
    typeof usuarioId !== 'number' ||
    !Number.isSafeInteger(usuarioId) ||
    usuarioId <= 0
  ) {
    res.status(401).json({
      mensaje: 'Administrador no autenticado.',
    });
    return;
  }

  const empresaParam = req.params.empresaId;

  if (
    typeof empresaParam !== 'string' ||
    !/^[1-9]\d*$/.test(empresaParam)
  ) {
    res.status(400).json({
      mensaje: 'Identificador de empresa inválido.',
    });
    return;
  }

  const empresaId = Number(empresaParam);

  if (
    !Number.isSafeInteger(empresaId) ||
    empresaId <= 0
  ) {
    res.status(400).json({
      mensaje: 'Identificador de empresa inválido.',
    });
    return;
  }

  if (Object.keys(req.query).length > 0) {
    res.status(400).json({
      mensaje: 'Esta consulta no admite parámetros adicionales.',
    });
    return;
  }

  try {
    const resultado = await consultarAdministradoresExternos(
      usuarioId,
      empresaId
    );

    res.setHeader('Cache-Control', 'no-store');

    res.status(200).json(resultado);
  } catch (error: unknown) {
    if (
      error instanceof ErrorConsultaAdministradoresExternos ||
      error instanceof ErrorAsignacionDocumental
    ) {
      res.status(error.estadoHttp).json({
        mensaje: error.message,
      });
      return;
    }

    console.error(
      'Error al consultar administradores externos:',
      error
    );

    res.status(500).json({
      mensaje: 'No fue posible consultar los administradores externos.',
    });
  }
}
