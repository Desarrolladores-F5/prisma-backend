// src/controllers/edicionAdministradorExterno.controller.ts

import type { Request, Response } from 'express';

import type {
  RequestConUsuario,
} from '../middlewares/validarToken';

import {
  editarAdministradorExterno,
  ErrorEdicionAdministradorExterno,
} from '../services/edicionAdministradorExterno.service';

import {
  ErrorConsultaAdministradoresExternos,
} from '../services/consultaAdministradoresExternos.service';

const idValido = (valor: unknown): valor is number =>
  typeof valor === 'number' &&
  Number.isSafeInteger(valor) &&
  valor > 0;

const camposPermitidos = new Set([
  'nombre',
  'apellido',
  'correo',
  'telefono',
]);

/**
 * PATCH /api/empresas-externas/administradores/:empresaId/:usuarioId
 *
 * Seguridad:
 * - JWT verificado y administrador interno obligatorio.
 * - Solo permite modificar datos administrativos.
 * - No acepta rol, RUT, contraseña ni empresa en el body.
 * - El servicio comprueba permisos contractuales en MySQL.
 * - No devuelve credenciales.
 */
export const editarAdministradorExternoHttp = async (
  req: Request,
  res: Response
): Promise<void> => {
  const administrador = (req as RequestConUsuario).usuario;

  if (!idValido(administrador?.id)) {
    res.status(401).json({
      mensaje: 'Administrador no autenticado.',
    });
    return;
  }

  // La ruta acepta exclusivamente identificadores enteros.
  const empresaIdTexto = req.params.empresaId;
  const usuarioIdTexto = req.params.usuarioId;

  if (
    typeof empresaIdTexto !== 'string' ||
    !/^[1-9]\d*$/.test(empresaIdTexto) ||
    typeof usuarioIdTexto !== 'string' ||
    !/^[1-9]\d*$/.test(usuarioIdTexto)
  ) {
    res.status(400).json({
      mensaje: 'Identificadores inválidos.',
    });
    return;
  }

  const contratistaEmpresaId = Number(empresaIdTexto);
  const usuarioId = Number(usuarioIdTexto);

  if (
    !idValido(contratistaEmpresaId) ||
    !idValido(usuarioId)
  ) {
    res.status(400).json({
      mensaje: 'Identificadores inválidos.',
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
      mensaje: 'Debe proporcionar datos de edición válidos.',
    });
    return;
  }

  const datos = body as Record<string, unknown>;

  if (
    Object.keys(req.query).length > 0 ||
    Object.keys(datos).some(
      campo => !camposPermitidos.has(campo)
    )
  ) {
    res.status(400).json({
      mensaje: 'La solicitud contiene parámetros no permitidos.',
    });
    return;
  }

  if (
    typeof datos.nombre !== 'string' ||
    typeof datos.apellido !== 'string' ||
    typeof datos.correo !== 'string' ||
    (
      datos.telefono !== undefined &&
      datos.telefono !== null &&
      typeof datos.telefono !== 'string'
    )
  ) {
    res.status(400).json({
      mensaje: 'Los datos de edición son inválidos.',
    });
    return;
  }

  try {
    const resultado = await editarAdministradorExterno({
      administradorId: administrador.id,
      contratistaEmpresaId,
      usuarioId,
      nombre: datos.nombre,
      apellido: datos.apellido,
      correo: datos.correo,
      ...(datos.telefono !== undefined
        ? { telefono: datos.telefono }
        : {}),
    });

    res.setHeader('Cache-Control', 'no-store');

    res.status(200).json({
      mensaje: 'Administrador externo actualizado correctamente.',
      administrador: resultado,
    });
  } catch (error: unknown) {
    if (
      error instanceof ErrorEdicionAdministradorExterno ||
      error instanceof ErrorConsultaAdministradoresExternos
    ) {
      res.status(error.estadoHttp).json({
        mensaje: error.message,
      });
      return;
    }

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

    if (
      error instanceof Error &&
      error.name === 'SequelizeUniqueConstraintError'
    ) {
      res.status(409).json({
        mensaje: 'El correo electrónico ya está registrado.',
      });
      return;
    }

    console.error(
      'Error interno al editar administrador externo:',
      error
    );

    res.status(500).json({
      mensaje: 'No fue posible editar el administrador externo.',
    });
  }
};
