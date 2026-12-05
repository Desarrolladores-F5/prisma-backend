// src/controllers/respuesta_formulario.controller.ts


import { Request, Response } from 'express';
import PDFDocument from 'pdfkit';
import fs from 'fs';
import path from 'path';

import {
  RespuestaFormulario,
  Usuario,
  Formulario,
  Faena,
} from '../models';

import {
  avisarRespuestaFormulario,
} from '../services/notificacionesAutomaticas.service';

import {
  obtenerEmpresaAdministradorUsuarios,
  ErrorAutorizacionUsuarioInterno,
} from '../services/autorizacionUsuariosInternos.service';

// ============================================================
// TIPOS Y FUNCIONES AUXILIARES DE SEGURIDAD
// ============================================================

type RolInterno = 1 | 2 | 3;

interface UsuarioAutorizado {
  id: number;
  rolId: RolInterno;
  empresaId: number | null;
}

class ErrorAccesoFormulario extends Error {
  constructor(
    public readonly estadoHttp: number,
    mensaje: string
  ) {
    super(mensaje);
    this.name = 'ErrorAccesoFormulario';
  }
}

const esIdValido = (valor: unknown): valor is number => {
  return (
    typeof valor === 'number' &&
    Number.isSafeInteger(valor) &&
    valor > 0
  );
};

const convertirId = (valor: unknown): number | null => {
  if (
    typeof valor !== 'string' &&
    typeof valor !== 'number'
  ) {
    return null;
  }

  if (
    typeof valor === 'string' &&
    !/^[1-9]\d*$/.test(valor)
  ) {
    return null;
  }

  const numero = Number(valor);

  return esIdValido(numero) ? numero : null;
};

/**
 * Verifica identidad, vigencia y rol directamente en MySQL.
 * Nunca utiliza el rol declarado en el JWT como autorización
 * definitiva.
 *
 * Administrador: acceso a su empresa.
 * Supervisor y trabajador: acceso únicamente a respuestas propias.
 * Administrador externo: sin acceso.
 */
const autorizarLecturaFormulario = async (
  req: Request
): Promise<UsuarioAutorizado> => {
  const usuarioId = convertirId(req.usuario?.id);

  if (!usuarioId) {
    throw new ErrorAccesoFormulario(
      401,
      'Usuario no autenticado.'
    );
  }

  const usuario = await Usuario.findByPk(usuarioId, {
    attributes: [
      'id',
      'rol_id',
      'activo',
      'faena_id',
    ],
  });

  if (!usuario || usuario.activo !== true) {
    throw new ErrorAccesoFormulario(
      403,
      'Usuario sin autorización vigente.'
    );
  }

  const rolId = Number(usuario.rol_id);

  if (![1, 2, 3].includes(rolId)) {
    throw new ErrorAccesoFormulario(
      403,
      'Rol sin autorización para consultar formularios.'
    );
  }

  if (rolId === 1) {
    const empresaId =
      await obtenerEmpresaAdministradorUsuarios(usuarioId);

    return {
      id: usuarioId,
      rolId: 1,
      empresaId,
    };
  }

  return {
    id: usuarioId,
    rolId: rolId as 2 | 3,
    empresaId: null,
  };
};

/**
 * Asociación utilizada para restringir formularios
 * a la empresa real del administrador.
 *
 * RespuestaFormulario -> Formulario -> Faena -> empresa_id
 */
const incluirFormularioEmpresa = (empresaId: number) => ({
  model: Formulario,
  as: 'formulario',
  required: true,
  include: [
    {
      model: Faena,
      as: 'faena',
      required: true,
      where: {
        empresa_id: empresaId,
      },
    },
  ],
});

const incluirUsuarioRespuesta = () => ({
  model: Usuario,
  as: 'usuario',
  attributes: [
    'id',
    'nombre',
    'apellido',
    'firma_imagen_url',
  ],
});

/**
 * Envía errores de autorización sin exponer información
 * interna de Sequelize ni detalles de MySQL.
 */
const responderError = (
  error: unknown,
  res: Response,
  mensajeInterno: string
): void => {
  if (
    error instanceof ErrorAccesoFormulario ||
    error instanceof ErrorAutorizacionUsuarioInterno
  ) {
    res.status(error.estadoHttp).json({
      mensaje: error.message,
    });
    return;
  }

  console.error(mensajeInterno, error);

  if (!res.headersSent) {
    res.status(500).json({
      mensaje: 'Error interno del servidor.',
    });
  }
};

/**
 * Busca una respuesta individual y comprueba autorización.
 *
 * Un administrador solo puede obtener respuestas asociadas
 * a formularios de faenas de su empresa.
 *
 * Supervisor y trabajador solo pueden obtener respuestas
 * registradas a su nombre.
 */
const buscarRespuestaAutorizada = async (
  id: number,
  usuario: UsuarioAutorizado
): Promise<any> => {
  const incluirFormulario =
    usuario.rolId === 1
      ? incluirFormularioEmpresa(usuario.empresaId!)
      : {
          model: Formulario,
          as: 'formulario',
          required: true,
        };

  const respuesta = await RespuestaFormulario.findByPk(id, {
    include: [
      incluirUsuarioRespuesta(),
      incluirFormulario,
    ],
  });

  if (!respuesta || respuesta.activo !== true) {
    throw new ErrorAccesoFormulario(
      404,
      'Respuesta no encontrada.'
    );
  }

  if (
    usuario.rolId !== 1 &&
    Number(respuesta.usuario_id) !== usuario.id
  ) {
    throw new ErrorAccesoFormulario(
      403,
      'No tienes autorización para consultar esta respuesta.'
    );
  }

  return respuesta;
};

// ============================================================
// 1. CREAR RESPUESTA DE FORMULARIO
// ============================================================

export const crearRespuestaFormulario = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const { formulario_id, respuestas_json } = req.body;

    const usuarioId = convertirId(req.usuario?.id);
    const formularioId = convertirId(formulario_id);

    if (!usuarioId) {
      res.status(401).json({
        mensaje: 'Usuario no autenticado.',
      });
      return;
    }

    if (
      !formularioId ||
      respuestas_json == null ||
      typeof respuestas_json !== 'object' ||
      Array.isArray(respuestas_json)
    ) {
      res.status(400).json({
        mensaje: 'Formulario o respuestas inválidos.',
      });
      return;
    }

    const [usuario, formulario] = await Promise.all([
      Usuario.findByPk(usuarioId),
      Formulario.findByPk(formularioId),
    ]);

    if (
      !usuario ||
      usuario.activo !== true ||
      Number(usuario.rol_id) !== 3
    ) {
      res.status(403).json({
        mensaje:
          'Usuario sin autorización para responder formularios.',
      });
      return;
    }

    if (!formulario || formulario.activo !== true) {
      res.status(404).json({
        mensaje: 'Formulario no encontrado o inactivo.',
      });
      return;
    }

    if (
      formulario.faena_id == null ||
      Number(formulario.faena_id) !== Number(usuario.faena_id)
    ) {
      res.status(403).json({
        mensaje: 'El formulario no corresponde a tu faena.',
      });
      return;
    }

    const nueva = await RespuestaFormulario.create({
      formulario_id: formularioId,
      usuario_id: usuarioId,
      respuestas_json,
    });

    try {
      await avisarRespuestaFormulario({
        respuestaId: nueva.id,
        formularioId,
        trabajadorId: usuarioId,
      });
    } catch (errorNotificacion) {
      console.error(
        'Respuesta registrada, pero falló la notificación:',
        errorNotificacion
      );
    }

    res.status(201).json({
      mensaje: '✅ Respuesta registrada correctamente.',
      id: nueva.id,
    });
  } catch (error) {
    console.error(
      'Error al guardar la respuesta:',
      error
    );

    res.status(500).json({
      mensaje:
        'Error al guardar la respuesta del formulario.',
    });
  }
};

// ============================================================
// 2. OBTENER TODAS LAS RESPUESTAS AUTORIZADAS
// ============================================================

export const obtenerRespuestasFormulario = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const usuario = await autorizarLecturaFormulario(req);

    const respuestas =
      usuario.rolId === 1
        ? await RespuestaFormulario.findAll({
            where: {
              activo: true,
            },
            include: [
              incluirUsuarioRespuesta(),
              incluirFormularioEmpresa(usuario.empresaId!),
            ],
            order: [['fecha_respuesta', 'DESC']],
          })
        : await RespuestaFormulario.findAll({
            where: {
              usuario_id: usuario.id,
              activo: true,
            },
            include: [
              incluirUsuarioRespuesta(),
            ],
            order: [['fecha_respuesta', 'DESC']],
          });

    res.json(respuestas);
  } catch (error) {
    responderError(
      error,
      res,
      'Error al obtener respuestas de formularios:'
    );
  }
};

// ============================================================
// 3. OBTENER RESPUESTAS POR FORMULARIO
// ============================================================

export const obtenerRespuestasPorFormulario = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const usuario = await autorizarLecturaFormulario(req);

    const formularioId = convertirId(
      req.query.formulario_id
    );

    if (!formularioId) {
      res.status(400).json({
        mensaje: 'Debes proporcionar un formulario_id válido.',
      });
      return;
    }

    const respuestas =
      usuario.rolId === 1
        ? await RespuestaFormulario.findAll({
            where: {
              formulario_id: formularioId,
              activo: true,
            },
            include: [
              incluirUsuarioRespuesta(),
              incluirFormularioEmpresa(usuario.empresaId!),
            ],
            order: [['fecha_respuesta', 'DESC']],
          })
        : await RespuestaFormulario.findAll({
            where: {
              formulario_id: formularioId,
              usuario_id: usuario.id,
              activo: true,
            },
            include: [
              incluirUsuarioRespuesta(),
            ],
            order: [['fecha_respuesta', 'DESC']],
          });

    res.json(respuestas);
  } catch (error) {
    responderError(
      error,
      res,
      'Error al consultar respuestas por formulario:'
    );
  }
};

// ============================================================
// 4. OBTENER RESPUESTA POR ID
// ============================================================

export const obtenerRespuestaPorId = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const usuario = await autorizarLecturaFormulario(req);

    const respuestaId = convertirId(req.params.id);

    if (!respuestaId) {
      res.status(400).json({
        mensaje: 'ID de respuesta inválido.',
      });
      return;
    }

    const respuesta = await buscarRespuestaAutorizada(
      respuestaId,
      usuario
    );

    res.json(respuesta);
  } catch (error) {
    responderError(
      error,
      res,
      'Error al consultar una respuesta:'
    );
  }
};

// ============================================================
// 5. OBTENER MIS RESPUESTAS
// ============================================================

export const obtenerMisRespuestasFormulario = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    // La ruta ya utiliza validarToken.
    // No verificamos nuevamente el JWT ni usamos claves alternativas.
    const usuario = await autorizarLecturaFormulario(req);

    const respuestas = await RespuestaFormulario.findAll({
      where: {
        usuario_id: usuario.id,
        activo: true,
      },
      include: [
        incluirUsuarioRespuesta(),
      ],
      order: [['fecha_respuesta', 'DESC']],
    });

    res.json(respuestas);
  } catch (error) {
    responderError(
      error,
      res,
      'Error al consultar respuestas propias:'
    );
  }
};

// ============================================================
// 6. DESCARGAR PDF DE UNA RESPUESTA AUTORIZADA
// ============================================================

export const descargarPDFRespuesta = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const usuario = await autorizarLecturaFormulario(req);

    const respuestaId = convertirId(req.params.id);

    if (!respuestaId) {
      res.status(400).json({
        mensaje: 'ID de respuesta inválido.',
      });
      return;
    }

    const respuesta = await buscarRespuestaAutorizada(
      respuestaId,
      usuario
    );

    const doc = new PDFDocument({
      margin: 50,
    });

    doc.on('error', (error: Error) => {
      console.error(
        'Error al generar PDF de formulario:',
        error
      );

      if (!res.headersSent) {
        res.status(500).json({
          mensaje: 'Error al generar el PDF.',
        });
      } else {
        res.destroy(error);
      }
    });

    res.setHeader(
      'Content-Type',
      'application/pdf'
    );

    res.setHeader(
      'Content-Disposition',
      `attachment; filename="respuesta_formulario_${respuesta.id}.pdf"`
    );

    res.setHeader(
      'Cache-Control',
      'no-store'
    );

    doc.pipe(res);

    const nombreFormulario =
      respuesta.formulario?.nombre ||
      'Formulario sin nombre';

    const nombreUsuario = [
      respuesta.usuario?.nombre,
      respuesta.usuario?.apellido,
    ]
      .filter(Boolean)
      .join(' ') || 'Usuario no disponible';

    doc
      .fontSize(18)
      .text(nombreFormulario, {
        align: 'center',
      })
      .moveDown(1.5);

    doc
      .fontSize(12)
      .text(`ID Respuesta: ${respuesta.id}`)
      .text(`Usuario: ${nombreUsuario}`)
      .text(
        `Fecha: ${
          respuesta.fecha_respuesta
            ? new Date(respuesta.fecha_respuesta)
                .toLocaleString('es-CL')
            : 'No disponible'
        }`
      )
      .moveDown();

    doc
      .fontSize(14)
      .text('Respuestas:', {
        underline: true,
      })
      .moveDown(0.5);

    doc.fontSize(12);

    const respuestasJson =
      respuesta.respuestas_json &&
      typeof respuesta.respuestas_json === 'object' &&
      !Array.isArray(respuesta.respuestas_json)
        ? respuesta.respuestas_json
        : {};

    for (
      const [pregunta, valor]
      of Object.entries(respuestasJson)
    ) {
      let textoRespuesta: string;

      if (typeof valor === 'boolean') {
        textoRespuesta = valor ? 'Sí' : 'No';
      } else if (
        valor !== null &&
        typeof valor === 'object'
      ) {
        textoRespuesta = JSON.stringify(valor);
      } else {
        textoRespuesta = String(valor ?? '');
      }

      doc.text(
        `• ${pregunta}: ${textoRespuesta}`
      );
    }

    // --------------------------------------------------------
    // IMAGEN DE FIRMA
    // --------------------------------------------------------
    // Se incluye únicamente cuando la respuesta registra
    // estado firmado.
    //
    // La imagen es una representación visual. No sustituye
    // la validación de una firma electrónica registrada.
    // --------------------------------------------------------

    if (
      respuesta.estado_firma === 'firmado' &&
      respuesta.usuario?.firma_imagen_url
    ) {
      const rutaImagen =
        respuesta.usuario.firma_imagen_url;

      if (typeof rutaImagen === 'string') {
        const directorioProyecto = path.resolve(
          __dirname,
          '../..'
        );

        const firmaPath = path.resolve(
          directorioProyecto,
          rutaImagen.replace(/^[/\\]+/, '')
        );

        const rutaRelativa = path.relative(
          directorioProyecto,
          firmaPath
        );

        const dentroDelProyecto =
          rutaRelativa !== '..' &&
          !rutaRelativa.startsWith(`..${path.sep}`) &&
          !path.isAbsolute(rutaRelativa);

        if (
          dentroDelProyecto &&
          fs.existsSync(firmaPath)
        ) {
          try {
            doc.moveDown(2);

            doc
              .fontSize(12)
              .text(nombreUsuario, {
                align: 'center',
              })
              .moveDown(0.5);

            doc.image(firmaPath, {
              fit: [220, 75],
              align: 'center',
            });
          } catch (errorImagen) {
            console.error(
              'No fue posible insertar la imagen de firma:',
              errorImagen
            );
          }
        }
      }
    }

    doc.end();
  } catch (error) {
    responderError(
      error,
      res,
      'Error al descargar PDF de formulario:'
    );
  }
};
