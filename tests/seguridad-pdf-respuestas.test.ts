
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterAll,
} from 'vitest';

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';

vi.mock('../src/models', () => ({
  RespuestaFormulario: {
    findByPk: vi.fn(),
    findAll: vi.fn(),
  },
  Usuario: {
    findByPk: vi.fn(),
  },
  Formulario: {},
  Faena: {},
}));

vi.mock(
  '../src/services/autorizacionUsuariosInternos.service',
  () => ({
    obtenerEmpresaAdministradorUsuarios: vi.fn(),
    ErrorAutorizacionUsuarioInterno: class extends Error {
      constructor(
        public readonly estadoHttp: number,
        mensaje: string
      ) {
        super(mensaje);
        this.name = 'ErrorAutorizacionUsuarioInterno';
      }
    },
  })
);

vi.mock('pdfkit', () => ({
  default: vi.fn(),
}));

import PDFDocument from 'pdfkit';

import {
  Usuario,
  RespuestaFormulario,
} from '../src/models';

import {
  obtenerEmpresaAdministradorUsuarios,
} from '../src/services/autorizacionUsuariosInternos.service';

import {
  validarToken,
} from '../src/middlewares/validarToken';

import {
  descargarPDFRespuesta,
} from '../src/controllers/respuesta_formulario.controller';

describe('Seguridad - descarga PDF de respuestas', () => {
  const secreto =
    'clave-exclusiva-pruebas-prisma-pdf';

  const secretoAnterior = process.env.JWT_SECRET;

  const app = express();

  app.get(
    '/api/respuestas-formulario/pdf/:id',
    validarToken,
    descargarPDFRespuesta
  );

  const crearToken = (
    id: number,
    rolId: number
  ): string =>
    jwt.sign(
      { id, rol_id: rolId },
      secreto,
      { expiresIn: '1h' }
    );

  const tokenTrabajador = crearToken(12, 3);
  const tokenAdministrador = crearToken(1, 1);
  const tokenExterno = crearToken(30, 4);

  const respuestaBase = {
    id: 25,
    usuario_id: 15,
    activo: true,
    estado_firma: 'pendiente',
    respuestas_json: { conforme: true },
    fecha_respuesta: new Date(),
    usuario: {
      nombre: 'Usuario',
      apellido: 'Prueba',
    },
    formulario: {
      id: 8,
      nombre: 'Formulario de prueba',
    },
  };

  beforeEach(() => {
    process.env.JWT_SECRET = secreto;
    vi.resetAllMocks();

    vi.mocked(Usuario.findByPk).mockResolvedValue({
      id: 12,
      rol_id: 3,
      activo: true,
      faena_id: 10,
    } as any);
  });

  afterAll(() => {
    if (secretoAnterior === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = secretoAnterior;
    }
  });

  it('rechaza descargas sin token', async () => {
    const respuesta = await request(app)
      .get('/api/respuestas-formulario/pdf/25');

    expect(respuesta.status).toBe(401);

    expect(
      Usuario.findByPk
    ).not.toHaveBeenCalled();

    expect(
      RespuestaFormulario.findByPk
    ).not.toHaveBeenCalled();

    expect(PDFDocument).not.toHaveBeenCalled();
  });

  it('impide descargar el PDF de otro trabajador', async () => {
    vi.mocked(
      RespuestaFormulario.findByPk
    ).mockResolvedValueOnce(
      respuestaBase as any
    );

    const respuesta = await request(app)
      .get('/api/respuestas-formulario/pdf/25')
      .set(
        'Authorization',
        `Bearer ${tokenTrabajador}`
      );

    expect(respuesta.status).toBe(403);
    expect(PDFDocument).not.toHaveBeenCalled();
  });

  it('rechaza usuarios desactivados', async () => {
    vi.mocked(
      Usuario.findByPk
    ).mockResolvedValueOnce({
      id: 12,
      rol_id: 3,
      activo: false,
      faena_id: 10,
    } as any);

    const respuesta = await request(app)
      .get('/api/respuestas-formulario/pdf/25')
      .set(
        'Authorization',
        `Bearer ${tokenTrabajador}`
      );

    expect(respuesta.status).toBe(403);

    expect(
      RespuestaFormulario.findByPk
    ).not.toHaveBeenCalled();

    expect(PDFDocument).not.toHaveBeenCalled();
  });

  it('impide descargar PDF a administradores externos', async () => {
    vi.mocked(
      Usuario.findByPk
    ).mockResolvedValueOnce({
      id: 30,
      rol_id: 4,
      activo: true,
      faena_id: 10,
    } as any);

    const respuesta = await request(app)
      .get('/api/respuestas-formulario/pdf/25')
      .set(
        'Authorization',
        `Bearer ${tokenExterno}`
      );

    expect(respuesta.status).toBe(403);
    expect(PDFDocument).not.toHaveBeenCalled();
  });

  it('no confia en el rol administrativo declarado en el token', async () => {
    const tokenAlterado = crearToken(12, 1);

    vi.mocked(
      RespuestaFormulario.findByPk
    ).mockResolvedValueOnce(
      respuestaBase as any
    );

    const respuesta = await request(app)
      .get('/api/respuestas-formulario/pdf/25')
      .set(
        'Authorization',
        `Bearer ${tokenAlterado}`
      );

    expect(respuesta.status).toBe(403);

    expect(
      obtenerEmpresaAdministradorUsuarios
    ).not.toHaveBeenCalled();

    expect(PDFDocument).not.toHaveBeenCalled();
  });

  it('restringe los PDF administrativos a la empresa autorizada', async () => {
    vi.mocked(
      Usuario.findByPk
    ).mockResolvedValueOnce({
      id: 1,
      rol_id: 1,
      activo: true,
      faena_id: 10,
    } as any);

    vi.mocked(
      obtenerEmpresaAdministradorUsuarios
    ).mockResolvedValueOnce(100);

    // Simula una respuesta de otra empresa:
    // el INNER JOIN empresarial no encuentra coincidencia.
    vi.mocked(
      RespuestaFormulario.findByPk
    ).mockResolvedValueOnce(null);

    const respuesta = await request(app)
      .get('/api/respuestas-formulario/pdf/25')
      .set(
        'Authorization',
        `Bearer ${tokenAdministrador}`
      );

    expect(respuesta.status).toBe(404);

    expect(
      RespuestaFormulario.findByPk
    ).toHaveBeenCalledWith(
      25,
      expect.objectContaining({
        include: expect.arrayContaining([
          expect.objectContaining({
            as: 'formulario',
            required: true,
            include: expect.arrayContaining([
              expect.objectContaining({
                as: 'faena',
                required: true,
                where: {
                  empresa_id: 100,
                },
              }),
            ]),
          }),
        ]),
      })
    );

    expect(PDFDocument).not.toHaveBeenCalled();
  });
});
