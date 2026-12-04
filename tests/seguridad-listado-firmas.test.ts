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

const mocks = vi.hoisted(() => ({
  buscarUsuario: vi.fn(),
  listarFirmas: vi.fn(),
  eliminarFirma: vi.fn(),
  obtenerEmpresa: vi.fn(),
}));

vi.mock('../src/models', () => ({
  Usuario: {
    findByPk: mocks.buscarUsuario,
  },
  Faena: {},
  FirmaDigital: {
    findAll: mocks.listarFirmas,
    destroy: mocks.eliminarFirma,
  },
  RespuestaFormulario: {
    update: vi.fn(),
  },
  RelDocumentoUsuario: {
    findOne: vi.fn(),
  },
}));

vi.mock(
  '../src/services/autorizacionUsuariosInternos.service',
  () => ({
    obtenerEmpresaUsuarioInterno: mocks.obtenerEmpresa,

    ErrorAutorizacionUsuarioInterno: class extends Error {
      constructor(
        public readonly estadoHttp: number,
        mensaje: string
      ) {
        super(mensaje);
      }
    },
  })
);

import { validarToken } from '../src/middlewares/validarToken';

import {
  obtenerFirmas,
  eliminarFirma,
} from '../src/controllers/firma_digital.controller';

describe('Seguridad - listado y conservación de firmas', () => {
  const secreto = 'clave-exclusiva-pruebas-prisma-segura-2026';
  const secretoAnterior = process.env.JWT_SECRET;

  const app = express();
  app.use(express.json());

  app.get('/api/firmas', validarToken, obtenerFirmas);
  app.delete('/api/firmas/:id', validarToken, eliminarFirma);

  const token = (id: number, rol_id: number) =>
    jwt.sign(
      { id, rol_id },
      secreto,
      { expiresIn: '1h' }
    );

  const firmaPublica = {
    id: 101,
    firmante_id: 12,
    fecha: '2026-12-04T12:00:00.000Z',
    tipo_firma: 'validacion',
  };

  beforeEach(() => {
    process.env.JWT_SECRET = secreto;
    vi.resetAllMocks();

    mocks.obtenerEmpresa.mockResolvedValue(10);

    mocks.listarFirmas.mockResolvedValue([
      firmaPublica,
    ]);
  });

  afterAll(() => {
    if (secretoAnterior === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = secretoAnterior;
    }
  });

  it('rechaza consultas sin autenticación', async () => {
    const respuesta = await request(app)
      .get('/api/firmas');

    expect(respuesta.status).toBe(401);
    expect(mocks.listarFirmas).not.toHaveBeenCalled();
  });

  it('restringe administradores a firmas de su empresa', async () => {
    mocks.buscarUsuario.mockResolvedValue({
      id: 1,
      rol_id: 1,
      activo: true,
      faena_id: 5,
    });

    const respuesta = await request(app)
      .get('/api/firmas')
      .set('Authorization', `Bearer ${token(1, 1)}`);

    expect(respuesta.status).toBe(200);

    expect(mocks.obtenerEmpresa).toHaveBeenCalledWith(1);

    expect(mocks.listarFirmas).toHaveBeenCalledWith(
      expect.objectContaining({
        attributes: [
          'id',
          'firmante_id',
          'fecha',
          'tipo_firma',
        ],
        include: [
          expect.objectContaining({
            as: 'firmante',
            required: true,
            where: {
              activo: true,
            },
            include: [
              expect.objectContaining({
                as: 'faena',
                required: true,
                where: {
                  empresa_id: 10,
                },
              }),
            ],
          }),
        ],
      })
    );
  });

  it('permite al supervisor consultar únicamente sus firmas', async () => {
    mocks.buscarUsuario.mockResolvedValue({
      id: 8,
      rol_id: 2,
      activo: true,
      faena_id: 5,
    });

    const respuesta = await request(app)
      .get('/api/firmas')
      .set('Authorization', `Bearer ${token(8, 2)}`);

    expect(respuesta.status).toBe(200);

    expect(mocks.listarFirmas).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          firmante_id: 8,
        },
      })
    );

    expect(mocks.obtenerEmpresa).not.toHaveBeenCalled();
  });

  it('permite al trabajador consultar únicamente sus firmas', async () => {
    mocks.buscarUsuario.mockResolvedValue({
      id: 12,
      rol_id: 3,
      activo: true,
      faena_id: 5,
    });

    const respuesta = await request(app)
      .get('/api/firmas')
      .set('Authorization', `Bearer ${token(12, 3)}`);

    expect(respuesta.status).toBe(200);

    expect(mocks.listarFirmas).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          firmante_id: 12,
        },
      })
    );
  });

  it('bloquea usuarios inactivos', async () => {
    mocks.buscarUsuario.mockResolvedValue({
      id: 12,
      rol_id: 3,
      activo: false,
      faena_id: 5,
    });

    const respuesta = await request(app)
      .get('/api/firmas')
      .set('Authorization', `Bearer ${token(12, 3)}`);

    expect(respuesta.status).toBe(403);
    expect(mocks.listarFirmas).not.toHaveBeenCalled();
  });

  it('bloquea roles externos', async () => {
    mocks.buscarUsuario.mockResolvedValue({
      id: 20,
      rol_id: 4,
      activo: true,
      faena_id: 5,
    });

    const respuesta = await request(app)
      .get('/api/firmas')
      .set('Authorization', `Bearer ${token(20, 4)}`);

    expect(respuesta.status).toBe(403);
    expect(mocks.listarFirmas).not.toHaveBeenCalled();
  });

  it('no solicita hashes ni metadatos en el listado', async () => {
    mocks.buscarUsuario.mockResolvedValue({
      id: 12,
      rol_id: 3,
      activo: true,
      faena_id: 5,
    });

    const respuesta = await request(app)
      .get('/api/firmas')
      .set('Authorization', `Bearer ${token(12, 3)}`);

    expect(respuesta.status).toBe(200);

    expect(mocks.listarFirmas).toHaveBeenCalledWith(
      expect.objectContaining({
        attributes: [
          'id',
          'firmante_id',
          'fecha',
          'tipo_firma',
        ],
      })
    );

    expect(respuesta.body[0]).not.toHaveProperty('hash_firma');
    expect(respuesta.body[0]).not.toHaveProperty('metadata');
    expect(respuesta.body[0]).not.toHaveProperty('firma_imagen_url');
  });

  it('impide eliminar físicamente una firma', async () => {
    const respuesta = await request(app)
      .delete('/api/firmas/101')
      .set('Authorization', `Bearer ${token(1, 1)}`);

    expect(respuesta.status).toBe(403);

    expect(mocks.eliminarFirma).not.toHaveBeenCalled();
  });
});
