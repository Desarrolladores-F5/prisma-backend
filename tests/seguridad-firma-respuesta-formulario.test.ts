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
  buscarRespuesta: vi.fn(),
  crearFirma: vi.fn(),
  actualizarRespuesta: vi.fn(),
  transaccion: vi.fn(),
}));

vi.mock('../src/models', () => ({
  sequelize: {
    transaction: mocks.transaccion,
  },
  Usuario: {
    findByPk: mocks.buscarUsuario,
  },
  FirmaDigital: {
    create: mocks.crearFirma,
  },
  RespuestaFormulario: {
    findOne: mocks.buscarRespuesta,
    update: mocks.actualizarRespuesta,
  },
  RelDocumentoUsuario: {
    findOne: vi.fn(),
  },
}));

import { validarToken } from '../src/middlewares/validarToken';
import { crearFirma } from '../src/controllers/firma_digital.controller';

describe('Seguridad - firmas de respuestas de formularios', () => {
  const secreto = 'clave-segura-de-pruebas-formularios-2026';
  const secretoAnterior = process.env.JWT_SECRET;

  const app = express();
  app.use(express.json());
  app.post('/api/firmas', validarToken, crearFirma);

  const tokenTrabajador = jwt.sign(
    { id: 12, rol_id: 3 },
    secreto,
    { expiresIn: '1h' }
  );

  const payload = {
    firmante_id: 12,
    hash_firma: 'hash-ficticio-de-prueba',
    tipo_firma: 'firma_digital',
    metadata: {
      entidad: 'respuesta_formulario',
      entidad_id: 45,
    },
  };

  beforeEach(() => {
    process.env.JWT_SECRET = secreto;
    vi.resetAllMocks();

    mocks.buscarUsuario.mockResolvedValue({
      id: 12,
      rol_id: 3,
      activo: true,
      faena_id: 5,
    });

    mocks.transaccion.mockImplementation(async (callback) =>
      callback({
        id: 'transaccion-ficticia',
        LOCK: {
          UPDATE: 'UPDATE',
        },
      })
    );
  });

  afterAll(() => {
    if (secretoAnterior === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = secretoAnterior;
    }
  });

  it('rechaza firmar una respuesta de otro trabajador', async () => {
    mocks.buscarRespuesta.mockResolvedValue({
      id: 45,
      usuario_id: 99,
      activo: true,
      formulario: {
        id: 7,
        activo: true,
        faena_id: 5,
      },
    });

    const respuesta = await request(app)
      .post('/api/firmas')
      .set('Authorization', `Bearer ${tokenTrabajador}`)
      .send(payload);

    expect(respuesta.status).toBe(403);
    expect(mocks.crearFirma).not.toHaveBeenCalled();
    expect(mocks.actualizarRespuesta).not.toHaveBeenCalled();
  });

  it('rechaza usuarios desactivados', async () => {
    mocks.buscarUsuario.mockResolvedValue({
      id: 12,
      rol_id: 3,
      activo: false,
      faena_id: 5,
    });

    const respuesta = await request(app)
      .post('/api/firmas')
      .set('Authorization', `Bearer ${tokenTrabajador}`)
      .send(payload);

    expect(respuesta.status).toBe(403);
    expect(mocks.crearFirma).not.toHaveBeenCalled();
  });

  it('rechaza identificadores inválidos', async () => {
    const respuesta = await request(app)
      .post('/api/firmas')
      .set('Authorization', `Bearer ${tokenTrabajador}`)
      .send({
        ...payload,
        metadata: {
          entidad: 'respuesta_formulario',
          entidad_id: 'invalido',
        },
      });

    expect(respuesta.status).toBe(400);
    expect(mocks.crearFirma).not.toHaveBeenCalled();
  });

  it('rechaza respuestas sin propietario', async () => {
    mocks.buscarRespuesta.mockResolvedValue({
      id: 45,
      usuario_id: null,
      activo: true,
      formulario: {
        id: 7,
        activo: true,
        faena_id: 5,
      },
    });

    const respuesta = await request(app)
      .post('/api/firmas')
      .set('Authorization', `Bearer ${tokenTrabajador}`)
      .send(payload);

    expect(respuesta.status).toBe(403);
    expect(mocks.crearFirma).not.toHaveBeenCalled();
  });

  it('registra una firma propia y actualiza su estado', async () => {
    mocks.buscarRespuesta.mockResolvedValue({
      id: 45,
      usuario_id: 12,
      activo: true,
      estado_firma: 'sin_firma',
      formulario: {
        id: 7,
        activo: true,
        faena_id: 5,
      },
    });

    mocks.crearFirma.mockResolvedValue({
      id: 101,
      firmante_id: 12,
    });

    mocks.actualizarRespuesta.mockResolvedValue([1]);

    const respuesta = await request(app)
      .post('/api/firmas')
      .set('Authorization', `Bearer ${tokenTrabajador}`)
      .send(payload);

    expect(respuesta.status).toBe(201);
    expect(mocks.crearFirma).toHaveBeenCalledOnce();
    expect(mocks.actualizarRespuesta).toHaveBeenCalledOnce();
    expect(mocks.transaccion).toHaveBeenCalledOnce();

    const opcionesFirma = mocks.crearFirma.mock.calls[0][1];
    const opcionesActualizacion =
      mocks.actualizarRespuesta.mock.calls[0][1];

    expect(opcionesFirma.transaction).toBeDefined();
    expect(opcionesActualizacion.transaction).toBe(
      opcionesFirma.transaction
    );
  });

  it('rechaza el registro si falla la actualización de la respuesta', async () => {
    mocks.buscarRespuesta.mockResolvedValue({
      id: 45,
      usuario_id: 12,
      activo: true,
      estado_firma: 'sin_firma',
      formulario: {
        id: 7,
        activo: true,
        faena_id: 5,
      },
    });

    mocks.crearFirma.mockResolvedValue({
      id: 101,
      firmante_id: 12,
    });

    mocks.actualizarRespuesta.mockResolvedValue([0]);

    mocks.transaccion.mockImplementation(async (callback) => {
      const transaction = {
        id: 'transaccion-ficticia',
        LOCK: { UPDATE: 'UPDATE' },
      };

      return callback(transaction);
    });

    const respuesta = await request(app)
      .post('/api/firmas')
      .set('Authorization', `Bearer ${tokenTrabajador}`)
      .send(payload);

    expect(respuesta.status).toBe(500);
    expect(mocks.crearFirma).toHaveBeenCalledOnce();
    expect(mocks.actualizarRespuesta).toHaveBeenCalledOnce();
    expect(mocks.transaccion).toHaveBeenCalledOnce();
  });

});
