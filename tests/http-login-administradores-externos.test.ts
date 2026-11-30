// tests/http-login-administradores-externos.test.ts

import express from 'express';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { Op } from 'sequelize';

vi.mock('../src/models', () => ({
  Usuario: {
    findOne: vi.fn(),
  },
  UsuarioEmpresaExterna: {
    findAll: vi.fn(),
  },
  Empresa: {
    findOne: vi.fn(),
  },
}));

import {
  Usuario,
  UsuarioEmpresaExterna,
  Empresa,
} from '../src/models';

import authRoutes from '../src/routes/auth.routes';

const app = express();

app.use(express.json());
app.use('/api/auth', authRoutes);

const JWT_SECRET_PRUEBA =
  'prisma-pruebas-login-externo-clave-segura-2026';

const password = 'PasswordPrueba123!';
const passwordHash = bcrypt.hashSync(password, 4);

const jwtSecretAnterior = process.env.JWT_SECRET;

function usuario(
  id: number,
  rolId: number,
  activo = true
) {
  return {
    id,
    nombre: `Usuario ${id}`,
    correo: `usuario${id}@prisma.test`,
    contraseña_hash: passwordHash,
    rol_id: rolId,
    faena_id: null,
    activo,
  };
}

async function iniciarSesion(
  correo = 'usuario10@prisma.test',
  contraseña = password
) {
  return request(app)
    .post('/api/auth/login')
    .send({ correo, contraseña });
}

describe('HTTP - Login exclusivo de administradores externos', () => {
  beforeAll(() => {
    process.env.JWT_SECRET = JWT_SECRET_PRUEBA;
  });

  afterAll(() => {
    if (jwtSecretAnterior === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = jwtSecretAnterior;
    }
  });

  beforeEach(() => {
    vi.resetAllMocks();

    vi.mocked(Usuario.findOne).mockResolvedValue(
      usuario(10, 4) as any
    );

    vi.mocked(UsuarioEmpresaExterna.findAll)
      .mockResolvedValue([
        {
          empresa_id: 3,
          perfil: 'administrador_externo',
          activo: true,
        },
      ] as any);

    vi.mocked(Empresa.findOne).mockResolvedValue({
      id: 3,
      activo: true,
    } as any);
  });

  it.each([1, 2, 3])(
    'mantiene el acceso del rol interno %i',
    async rolId => {
      vi.mocked(Usuario.findOne).mockResolvedValue(
        usuario(10, rolId) as any
      );

      const respuesta = await iniciarSesion();

      expect(respuesta.status).toBe(200);
      expect(respuesta.body.token).toEqual(
        expect.any(String)
      );

      expect(
        jwt.verify(
          respuesta.body.token,
          JWT_SECRET_PRUEBA
        )
      ).toMatchObject({
        id: 10,
        rol_id: rolId,
      });

      expect(UsuarioEmpresaExterna.findAll)
        .not.toHaveBeenCalled();
    }
  );

  it('autoriza un administrador externo con empresa activa', async () => {
    const respuesta = await iniciarSesion();

    expect(respuesta.status).toBe(200);
    expect(respuesta.body.token).toEqual(
      expect.any(String)
    );

    expect(
      jwt.verify(
        respuesta.body.token,
        JWT_SECRET_PRUEBA
      )
    ).toMatchObject({
      id: 10,
      rol_id: 4,
    });

    expect(UsuarioEmpresaExterna.findAll)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            usuario_id: 10,
            activo: true,
            perfil: 'administrador_externo',
          },
        })
      );

    expect(Empresa.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: {
            [Op.in]: [3],
          },
          activo: true,
        },
      })
    );
  });

  it('rechaza trabajador externo sin perfil administrativo', async () => {
    vi.mocked(UsuarioEmpresaExterna.findAll)
      .mockResolvedValue([]);

    const respuesta = await iniciarSesion();

    expect(respuesta.status).toBe(403);
    expect(respuesta.body.token).toBeUndefined();
    expect(Empresa.findOne).not.toHaveBeenCalled();
  });

  it('rechaza externo sin vinculaciones activas', async () => {
    vi.mocked(UsuarioEmpresaExterna.findAll)
      .mockResolvedValue([]);

    const respuesta = await iniciarSesion();

    expect(respuesta.status).toBe(403);
    expect(respuesta.body.token).toBeUndefined();
  });

  it('rechaza externo vinculado solamente a empresas inactivas', async () => {
    vi.mocked(Empresa.findOne).mockResolvedValue(null);

    const respuesta = await iniciarSesion();

    expect(respuesta.status).toBe(403);
    expect(respuesta.body.token).toBeUndefined();
  });

  it('permite administradores distintos de una misma empresa', async () => {
    for (const id of [10, 11]) {
      vi.mocked(Usuario.findOne).mockResolvedValue(
        usuario(id, 4) as any
      );

      const respuesta = await iniciarSesion(
        `usuario${id}@prisma.test`
      );

      expect(respuesta.status).toBe(200);

      expect(
        jwt.verify(
          respuesta.body.token,
          JWT_SECRET_PRUEBA
        )
      ).toMatchObject({
        id,
        rol_id: 4,
      });
    }

    expect(UsuarioEmpresaExterna.findAll)
      .toHaveBeenCalledTimes(2);
  });

  it('rechaza usuarios desactivados', async () => {
    vi.mocked(Usuario.findOne).mockResolvedValue(
      usuario(10, 4, false) as any
    );

    const respuesta = await iniciarSesion();

    expect(respuesta.status).toBe(403);
    expect(respuesta.body.token).toBeUndefined();
  });

  it('rechaza contraseñas incorrectas', async () => {
    const respuesta = await iniciarSesion(
      'usuario10@prisma.test',
      'ClaveIncorrecta'
    );

    expect(respuesta.status).toBe(401);
    expect(respuesta.body.token).toBeUndefined();
  });

  it('rechaza usuarios inexistentes', async () => {
    vi.mocked(Usuario.findOne).mockResolvedValue(null);

    const respuesta = await iniciarSesion();

    expect(respuesta.status).toBe(401);
    expect(respuesta.body.token).toBeUndefined();
  });

  it('exige correo y contraseña', async () => {
    const respuesta = await request(app)
      .post('/api/auth/login')
      .send({ correo: 'usuario10@prisma.test' });

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.token).toBeUndefined();
  });
});
