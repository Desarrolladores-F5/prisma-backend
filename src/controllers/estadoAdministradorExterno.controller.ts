// src/controllers/estadoAdministradorExterno.controller.ts

import type { Request, Response } from 'express';

import type {
  RequestConUsuario,
} from '../middlewares/validarToken';

import {
  cambiarEstadoAdministradorExterno,
  ErrorEstadoAdministradorExterno,
} from '../services/estadoAdministradorExterno.service';

import {
  ErrorConsultaAdministradoresExternos,
} from '../services/consultaAdministradoresExternos.service';

const idValido = (valor: unknown): valor is number =>
  typeof valor === 'number' &&
  Number.isSafeInteger(valor) &&
  valor > 0;

const convertirIdRuta = (
  valor: unknown
): number | null => {
  if (
    typeof valor !== 'string' ||
    !/^[1-9]\d*$/.test(valor)
  ) {
    return null;
  }

  const id = Number(valor);

  return idValido(id) ? id : null;
};

/**
 * PATCH /api/empresas-externas/administradores/:empresaId/:usuarioId/estado
 *
 * Permite activar o desactivar exclusivamente la
 * vinculación de un administrador externo con una
 * empresa contratista autorizada.
 *
 * Seguridad:
 * - Requiere JWT validado.
 * - Solo administradores internos, rol 1.
 * - Acepta únicamente { activo: boolean }.
 * - La autorización contractual se verifica en MySQL.
 * - No modifica usuarios.activo.
 * - No permite modificar rol, contraseña ni empresa.
 * - No devuelve credenciales.
 */
export const cambiarEstadoAdministradorExternoHttp = async (
  req: Request,
  res: Response
): Promise<void> => {
  res.setHeader('Cache-Control', 'no-store');

  // La identidad se obtiene del JWT previamente
  // verificado por los middlewares de la ruta.
  const administrador = (req as RequestConUsuario).usuario;

  if (!idValido(administrador?.id)) {
    res.status(401).json({
      mensaje: 'Administrador no autenticado.',
    });
    return;
  }

  const contratistaEmpresaId = convertirIdRuta(
    req.params.empresaId
  );

  const usuarioId = convertirIdRuta(
    req.params.usuarioId
  );

  if (
    contratistaEmpresaId === null ||
    usuarioId === null
  ) {
    res.status(400).json({
      mensaje: 'Identificadores inválidos.',
    });
    return;
  }

  // No permitir parámetros adicionales en la URL.
  if (Object.keys(req.query).length > 0) {
    res.status(400).json({
      mensaje: 'La solicitud contiene parámetros no permitidos.',
    });
    return;
  }

  const body: unknown = req.body;

  if (
    typeof body !== 'object' ||
    body === null ||
    Array.isArray(body)
  ) {
    res.status(400).json({
      mensaje: 'Debe proporcionar un estado válido.',
    });
    return;
  }

  const datos = body as Record<string, unknown>;

  // Lista blanca estricta:
  // solamente se admite la propiedad "activo".
  if (
    Object.keys(datos).length !== 1 ||
    !Object.prototype.hasOwnProperty.call(
      datos,
      'activo'
    ) ||
    typeof datos.activo !== 'boolean'
  ) {
    res.status(400).json({
      mensaje:
        'La solicitud debe contener exclusivamente el campo activo con valor booleano.',
    });
    return;
  }

  try {
    const resultado =
      await cambiarEstadoAdministradorExterno({
        administradorId: administrador.id,
        contratistaEmpresaId,
        usuarioId,
        activo: datos.activo,
      });

    res.status(200).json({
      mensaje: resultado.vinculacionActiva
        ? 'Administrador externo reactivado correctamente.'
        : 'Administrador externo desactivado correctamente.',
      administrador: resultado,
    });
  } catch (error: unknown) {
    if (
      error instanceof ErrorEstadoAdministradorExterno ||
      error instanceof ErrorConsultaAdministradoresExternos
    ) {
      res.status(error.estadoHttp).json({
        mensaje: error.message,
      });
      return;
    }

    // Algunos servicios de autorización utilizan
    // errores tipados con estadoHttp.
    // No exponer detalles de errores desconocidos.
    const errorConEstado = error as {
      estadoHttp?: unknown;
    } | null;

    if (
      errorConEstado &&
      typeof errorConEstado.estadoHttp === 'number' &&
      Number.isInteger(errorConEstado.estadoHttp) &&
      errorConEstado.estadoHttp >= 400 &&
      errorConEstado.estadoHttp < 500
    ) {
      res.status(errorConEstado.estadoHttp).json({
        mensaje: 'Operación no autorizada.',
      });
      return;
    }

    console.error(
      'Error interno al cambiar estado de administrador externo:',
      error
    );

    res.status(500).json({
      mensaje:
        'No fue posible cambiar el estado del administrador externo.',
    });
  }
};
