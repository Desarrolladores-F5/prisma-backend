// tests/http-registro-administradores-externos.test.ts

import jwt from 'jsonwebtoken';
import request from 'supertest';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.mock('../src/services/registroAdministradorExterno.service', () => ({
  registrarAdministradorExterno: vi.fn(),
  ErrorRegistroAdministradorExterno: class extends Error {
    constructor(
      public readonly estadoHttp: number,
      mensaje: string
    ) {
      super(mensaje);
      this.name = 'ErrorRegistroAdministradorExterno';
    }
  },
}));

import app from '../src/app';

import {
  registrarAdministradorExterno,
  ErrorRegistroAdministradorExterno,
} from '../src/services/registroAdministradorExterno.service';

const ruta = '/api/empresas-externas/administradores';

const datosValidos = {
  contratistaEmpresaId: 3,
  rut: '12345678-9',
  nombre: 'Administrador',
  apellido: 'Externo',
  correo: 'administrador@contratista.test',
  contraseña: 'ClaveSegura123!',
  telefono: '912345678',
};

function generarToken(rolId: number): string {
  return jwt.sign(
    {
      id: 10,
      rol_id: rolId,
    },
    process.env.JWT_SECRET!,
    { expiresIn: '5m' }
  );
}

describe('HTTP - Registro de administradores externos', () => {
  beforeEach(() => {
    vi.resetAllMocks();

    vi.mocked(registrarAdministradorExterno)
      .mockResolvedValue({
        usuarioId: 100,
        empresaId: 3,
        rolId: 4,
        perfil: 'administrador_externo',
      });
  });

  it('rechaza solicitudes sin autenticación', async () => {
    const respuesta = await request(app)
      .post(ruta)
      .send(datosValidos);

    expect(respuesta.status).toBe(401);
    expect(registrarAdministradorExterno)
      .not.toHaveBeenCalled();
  });

  it.each([2, 3, 4])(
    'rechaza al usuario de rol %i',
    async rolId => {
      const respuesta = await request(app)
        .post(ruta)
        .set('Authorization', `Bearer ${generarToken(rolId)}`)
        .send(datosValidos);

      expect(respuesta.status).toBe(403);
      expect(registrarAdministradorExterno)
        .not.toHaveBeenCalled();
    }
  );

  it('permite solicitar el registro al administrador interno', async () => {
    const respuesta = await request(app)
      .post(ruta)
      .set('Authorization', `Bearer ${generarToken(1)}`)
      .send(datosValidos);

    expect(respuesta.status).toBe(201);

    expect(respuesta.body).toMatchObject({
      usuarioId: 100,
      empresaId: 3,
      rolId: 4,
      perfil: 'administrador_externo',
    });

    expect(respuesta.body).not.toHaveProperty('contraseña');
    expect(respuesta.body).not.toHaveProperty('contraseña_hash');
    expect(respuesta.body).not.toHaveProperty('salt');

    expect(registrarAdministradorExterno)
      .toHaveBeenCalledWith({
        administradorId: 10,
        ...datosValidos,
      });
  });

  it.each([
    ['administradorId', 999],
    ['rol_id', 1],
    ['perfil', 'trabajador'],
    ['mandante_empresa_id', 999],
  ])(
    'rechaza el campo no permitido %s',
    async (campo, valor) => {
      const respuesta = await request(app)
        .post(ruta)
        .set('Authorization', `Bearer ${generarToken(1)}`)
        .send({
          ...datosValidos,
          [campo]: valor,
        });

      expect(respuesta.status).toBe(400);
      expect(registrarAdministradorExterno)
        .not.toHaveBeenCalled();
    }
  );

  it('rechaza identificadores de empresa inválidos', async () => {
    const respuesta = await request(app)
      .post(ruta)
      .set('Authorization', `Bearer ${generarToken(1)}`)
      .send({
        ...datosValidos,
        contratistaEmpresaId: -3,
      });

    expect(respuesta.status).toBe(400);
    expect(registrarAdministradorExterno)
      .not.toHaveBeenCalled();
  });

  it('rechaza parámetros de consulta', async () => {
    const respuesta = await request(app)
      .post(`${ruta}?administradorId=999`)
      .set('Authorization', `Bearer ${generarToken(1)}`)
      .send(datosValidos);

    expect(respuesta.status).toBe(400);
    expect(registrarAdministradorExterno)
      .not.toHaveBeenCalled();
  });

  it('propaga errores de autorización del servicio', async () => {
    vi.mocked(registrarAdministradorExterno)
      .mockRejectedValue(
        new ErrorRegistroAdministradorExterno(
          403,
          'Contratista no autorizada.'
        )
      );

    const respuesta = await request(app)
      .post(ruta)
      .set('Authorization', `Bearer ${generarToken(1)}`)
      .send(datosValidos);

    expect(respuesta.status).toBe(403);
    expect(respuesta.body.token).toBeUndefined();
  });

  it('no expone información interna ante errores inesperados', async () => {
    vi.mocked(registrarAdministradorExterno)
      .mockRejectedValue(new Error('Error interno de prueba'));

    const respuesta = await request(app)
      .post(ruta)
      .set('Authorization', `Bearer ${generarToken(1)}`)
      .send(datosValidos);

    expect(respuesta.status).toBe(500);
    expect(respuesta.body).not.toHaveProperty('error');
    expect(respuesta.body).not.toHaveProperty('stack');
  });
});
