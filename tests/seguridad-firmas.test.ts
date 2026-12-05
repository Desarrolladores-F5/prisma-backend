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
  Usuario: {
    findByPk: vi.fn(),
  },
  FirmaDigital: {
    create: vi.fn(),
  },
  RespuestaFormulario: {
    update: vi.fn(),
  },
  RelDocumentoUsuario: {
    findOne: vi.fn(),
    update: vi.fn(),
  },
}));

import {
  Usuario,
  FirmaDigital,
  RelDocumentoUsuario,
} from '../src/models';

import { validarToken } from '../src/middlewares/validarToken';
import { crearFirma } from '../src/controllers/firma_digital.controller';

describe('Seguridad documental - identidad del firmante', () => {
  const secreto = 'clave-exclusiva-pruebas-prisma-segura-2026';
  const secretoAnterior = process.env.JWT_SECRET;

  const app = express();
  app.use(express.json());
  app.post('/api/firmas', validarToken, crearFirma);

  const tokenTrabajador = jwt.sign(
    { id: 12, rol_id: 3 },
    secreto,
    { expiresIn: '1h' }
  );

  const datosFirma = {
    hash_firma: 'hash-de-prueba',
    tipo_firma: 'firma_documento',
    metadata: {
      entidad: 'documento',
      entidad_id: 45,
    },
  };

  beforeEach(() => {
    process.env.JWT_SECRET = secreto;
    vi.resetAllMocks();

    vi.mocked(Usuario.findByPk).mockResolvedValue({
      id: 12,
      rol_id: 3,
      activo: true,
      faena_id: 5,
    } as any);

    vi.mocked(RelDocumentoUsuario.findOne).mockResolvedValue({
      id: 8,
      documento_id: 45,
      usuario_id: 12,
    } as any);

    vi.mocked(FirmaDigital.create).mockImplementation(
      async (datos: any) =>
        ({
          id: 1,
          ...datos,
        }) as any
    );
  });

  afterAll(() => {
    if (secretoAnterior === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = secretoAnterior;
    }
  });

  it('rechaza solicitudes sin token', async () => {
    const respuesta = await request(app)
      .post('/api/firmas')
      .send({
        ...datosFirma,
        firmante_id: 12,
      });

    expect(respuesta.status).toBe(401);
    expect(FirmaDigital.create).not.toHaveBeenCalled();
  });

  it('permite registrar una firma propia autorizada', async () => {
    const respuesta = await request(app)
      .post('/api/firmas')
      .set('Authorization', `Bearer ${tokenTrabajador}`)
      .send({
        ...datosFirma,
        firmante_id: 12,
      });

    expect(respuesta.status).toBe(201);

    expect(RelDocumentoUsuario.findOne).toHaveBeenCalledWith({
      where: {
        documento_id: 45,
        usuario_id: 12,
      },
    });

    expect(FirmaDigital.create).toHaveBeenCalledWith(
      expect.objectContaining({
        firmante_id: 12,
        documento_id: 45,
      })
    );
  });

  it('impide registrar una firma a nombre de otro trabajador', async () => {
    const respuesta = await request(app)
      .post('/api/firmas')
      .set('Authorization', `Bearer ${tokenTrabajador}`)
      .send({
        ...datosFirma,
        firmante_id: 15,
      });

    expect(respuesta.status).toBe(403);
    expect(FirmaDigital.create).not.toHaveBeenCalled();
  });

  it('rechaza firmas sobre entidades sin autorización implementada', async () => {
    const respuesta = await request(app)
      .post('/api/firmas')
      .set('Authorization', `Bearer ${tokenTrabajador}`)
      .send({
        ...datosFirma,
        firmante_id: 12,
        metadata: {
          entidad: 'prueba_seguridad',
          entidad_id: 45,
        },
      });

    expect(respuesta.status).toBe(400);
    expect(FirmaDigital.create).not.toHaveBeenCalled();
  });
});
