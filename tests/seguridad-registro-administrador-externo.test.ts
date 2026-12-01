// tests/seguridad-registro-administrador-externo.test.ts

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Op } from 'sequelize';
import bcrypt from 'bcryptjs';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  obtenerEmpresaAdministrador: vi.fn(),
}));

vi.mock('../src/models', () => ({
  sequelize: {
    transaction: mocks.transaction,
  },
  Usuario: {
    create: vi.fn(),
  },
  Empresa: {
    findByPk: vi.fn(),
  },
  Faena: {
    findByPk: vi.fn(),
  },
  ContratoExterno: {
    findAll: vi.fn(),
  },
  UsuarioEmpresaExterna: {
    create: vi.fn(),
  },
}));

vi.mock('../src/services/asignacionDocumental.service', () => ({
  obtenerEmpresaAdministrador: mocks.obtenerEmpresaAdministrador,
}));

import {
  Usuario,
  Empresa,
  Faena,
  ContratoExterno,
  UsuarioEmpresaExterna,
} from '../src/models';

import {
  registrarAdministradorExterno,
  ErrorRegistroAdministradorExterno,
  type SolicitudRegistroAdministradorExterno,
} from '../src/services/registroAdministradorExterno.service';

const transaction = { id: 'transaccion-prisma-prueba' };

const solicitudBase: SolicitudRegistroAdministradorExterno = {
  administradorId: 10,
  contratistaEmpresaId: 3,
  rut: '12345678-9',
  nombre: 'Administrador',
  apellido: 'Externo',
  correo: 'administrador@contratista.test',
  contraseña: 'ClaveSegura123!',
  telefono: '912345678',
};

const empresa = (activo = true) => ({
  get: (campo: string) => {
    if (campo === 'activo') return activo;
    return undefined;
  },
});

const faena = (empresaId = 1, activo = true) => ({
  get: (campo: string) => {
    if (campo === 'empresa_id') return empresaId;
    if (campo === 'activo') return activo;
    return undefined;
  },
});

describe('Seguridad - Registro de administradores externos', () => {
  beforeEach(() => {
    vi.resetAllMocks();

    mocks.transaction.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) =>
        callback(transaction)
    );

    mocks.obtenerEmpresaAdministrador.mockResolvedValue(1);

    vi.mocked(Empresa.findByPk).mockResolvedValue(
      empresa(true) as any
    );

    vi.mocked(ContratoExterno.findAll).mockResolvedValue([
      {
        id: 50,
        faena_id: 5,
      },
    ] as any);

    vi.mocked(Faena.findByPk).mockResolvedValue(
      faena(1, true) as any
    );

    vi.mocked(Usuario.create).mockResolvedValue({
      id: 100,
    } as any);

    vi.mocked(UsuarioEmpresaExterna.create).mockResolvedValue({
      id: 200,
    } as any);
  });

  it('crea exclusivamente un administrador externo autorizado', async () => {
    const resultado = await registrarAdministradorExterno(
      solicitudBase
    );

    expect(resultado).toEqual({
      usuarioId: 100,
      empresaId: 3,
      rolId: 4,
      perfil: 'administrador_externo',
    });

    expect(mocks.obtenerEmpresaAdministrador)
      .toHaveBeenCalledWith(10, { transaction });

    expect(ContratoExterno.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          mandante_empresa_id: 1,
          contratista_empresa_id: 3,
          estado: {
            [Op.in]: ['pendiente', 'activo'],
          },
        },
        transaction,
      })
    );

    expect(Usuario.create).toHaveBeenCalledWith(
      expect.objectContaining({
        rol_id: 4,
        activo: true,
      }),
      { transaction }
    );

    expect(UsuarioEmpresaExterna.create).toHaveBeenCalledWith(
      {
        usuario_id: 100,
        empresa_id: 3,
        perfil: 'administrador_externo',
        activo: true,
      },
      { transaction }
    );
  });

  it('almacena un hash y nunca la contraseña en texto plano', async () => {
    await registrarAdministradorExterno(solicitudBase);

    const datos = vi.mocked(Usuario.create).mock.calls[0][0];

    expect(datos.contraseña_hash)
      .not.toBe(solicitudBase.contraseña);

    expect(
      bcrypt.compareSync(
        solicitudBase.contraseña,
        datos.contraseña_hash
      )
    ).toBe(true);

    expect(datos.salt).toEqual(expect.any(String));
  });

  it('rechaza identificadores inválidos', async () => {
    await expect(
      registrarAdministradorExterno({
        ...solicitudBase,
        contratistaEmpresaId: -1,
      })
    ).rejects.toBeInstanceOf(
      ErrorRegistroAdministradorExterno
    );

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('rechaza contraseñas demasiado cortas', async () => {
    await expect(
      registrarAdministradorExterno({
        ...solicitudBase,
        contraseña: '12345',
      })
    ).rejects.toMatchObject({
      estadoHttp: 400,
    });

    expect(Usuario.create).not.toHaveBeenCalled();
  });

  it('rechaza administradores internos sin autorización', async () => {
    mocks.obtenerEmpresaAdministrador.mockRejectedValue(
      new Error('Administrador no autorizado')
    );

    await expect(
      registrarAdministradorExterno(solicitudBase)
    ).rejects.toThrow('Administrador no autorizado');

    expect(Usuario.create).not.toHaveBeenCalled();
  });

  it('rechaza registrar administradores para la propia mandante', async () => {
    await expect(
      registrarAdministradorExterno({
        ...solicitudBase,
        contratistaEmpresaId: 1,
      })
    ).rejects.toMatchObject({
      estadoHttp: 403,
    });

    expect(Usuario.create).not.toHaveBeenCalled();
  });

  it('rechaza contratistas inactivas', async () => {
    vi.mocked(Empresa.findByPk).mockImplementation(
      async (id) =>
        empresa(Number(id) !== 3) as any
    );

    await expect(
      registrarAdministradorExterno(solicitudBase)
    ).rejects.toMatchObject({
      estadoHttp: 403,
    });

    expect(Usuario.create).not.toHaveBeenCalled();
  });

  it('rechaza contratistas sin contratos habilitados', async () => {
    vi.mocked(ContratoExterno.findAll).mockResolvedValue([]);

    await expect(
      registrarAdministradorExterno(solicitudBase)
    ).rejects.toMatchObject({
      estadoHttp: 403,
    });

    expect(Usuario.create).not.toHaveBeenCalled();
  });

  it('rechaza contratos cuya faena pertenece a otra mandante', async () => {
    vi.mocked(Faena.findByPk).mockResolvedValue(
      faena(99, true) as any
    );

    await expect(
      registrarAdministradorExterno(solicitudBase)
    ).rejects.toMatchObject({
      estadoHttp: 403,
    });

    expect(Usuario.create).not.toHaveBeenCalled();
  });

  it('permite registrar administradores distintos en la misma empresa', async () => {
    vi.mocked(Usuario.create)
      .mockResolvedValueOnce({ id: 100 } as any)
      .mockResolvedValueOnce({ id: 101 } as any);

    const primero = await registrarAdministradorExterno(
      solicitudBase
    );

    const segundo = await registrarAdministradorExterno({
      ...solicitudBase,
      rut: '98765432-1',
      correo: 'segundo@contratista.test',
    });

    expect(primero.empresaId).toBe(3);
    expect(segundo.empresaId).toBe(3);

    expect(primero.usuarioId).toBe(100);
    expect(segundo.usuarioId).toBe(101);

    expect(UsuarioEmpresaExterna.create)
      .toHaveBeenCalledTimes(2);
  });

  it('rechaza conflictos de RUT o correo duplicados', async () => {
    const error = new Error('Duplicado');
    error.name = 'SequelizeUniqueConstraintError';

    vi.mocked(Usuario.create).mockRejectedValue(error);

    await expect(
      registrarAdministradorExterno(solicitudBase)
    ).rejects.toMatchObject({
      estadoHttp: 409,
    });
  });

  it('propaga fallas de vinculación para revertir la transacción', async () => {
    vi.mocked(UsuarioEmpresaExterna.create)
      .mockRejectedValue(new Error('Error de vinculación'));

    await expect(
      registrarAdministradorExterno(solicitudBase)
    ).rejects.toThrow('Error de vinculación');

    expect(Usuario.create).toHaveBeenCalledWith(
      expect.anything(),
      { transaction }
    );

    expect(UsuarioEmpresaExterna.create).toHaveBeenCalledWith(
      expect.anything(),
      { transaction }
    );
  });
});
