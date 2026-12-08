import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.mock('../src/models', () => ({
  Empresa: {
    findByPk: vi.fn(),
  },
  Faena: {
    findOne: vi.fn(),
  },
  KpiDefinicion: {
    create: vi.fn(),
  },
  sequelize: {
    transaction: vi.fn(),
  },
}));

vi.mock('../src/services/asignacionDocumental.service', () => ({
  obtenerEmpresaAdministrador: vi.fn(),
}));

import {
  Empresa,
  Faena,
  KpiDefinicion,
  sequelize,
} from '../src/models';

import {
  obtenerEmpresaAdministrador,
} from '../src/services/asignacionDocumental.service';

import {
  crearKpiDefinicion,
  ErrorKpiDefinicion,
} from '../src/services/kpiDefiniciones.service';

describe('Seguridad multiempresa - creación de PRISMA KPIs', () => {
  const administradorId = 10;
  const empresaId = 20;
  const transaccion = { id: 'transaccion-kpi-prueba' };

  beforeEach(() => {
    vi.resetAllMocks();

    vi.mocked(sequelize.transaction).mockImplementation(
      (async (callback: any) => callback(transaccion)) as any
    );

    vi.mocked(obtenerEmpresaAdministrador)
      .mockResolvedValue(empresaId);

    vi.mocked(Empresa.findByPk).mockResolvedValue({
      id: empresaId,
      get: vi.fn().mockReturnValue(true),
    } as any);

    vi.mocked(Faena.findOne).mockResolvedValue({
      id: 30,
    } as any);

    vi.mocked(KpiDefinicion.create).mockImplementation(
      (async (datos: any) => ({
        id: 100,
        ...datos,
      })) as any
    );
  });

  it('crea un KPI asociado a la empresa real del administrador', async () => {
    const resultado = await crearKpiDefinicion(
      administradorId,
      {
        nombre: 'Cumplimiento de mantenimiento',
        unidad: 'porcentaje',
        periodicidad: 'mensual',
      }
    );

    expect(resultado.id).toBe(100);

    expect(obtenerEmpresaAdministrador).toHaveBeenCalledWith(
      administradorId,
      { transaction: transaccion }
    );

    expect(KpiDefinicion.create).toHaveBeenCalledWith(
      expect.objectContaining({
        empresa_id: empresaId,
        faena_id: null,
        nombre: 'Cumplimiento de mantenimiento',
        unidad: 'porcentaje',
        periodicidad: 'mensual',
        tipo_calculo: 'manual',
        formula: null,
      }),
      { transaction: transaccion }
    );
  });

  it('rechaza empresa_id enviado desde el frontend', async () => {
    await expect(
      crearKpiDefinicion(administradorId, {
        nombre: 'Indicador no autorizado',
        empresa_id: 999,
      })
    ).rejects.toMatchObject({
      estadoHttp: 400,
    });

    expect(KpiDefinicion.create).not.toHaveBeenCalled();
    expect(sequelize.transaction).not.toHaveBeenCalled();
  });

  it('autoriza una faena perteneciente a la empresa', async () => {
    await crearKpiDefinicion(administradorId, {
      nombre: 'Inspecciones realizadas',
      faena_id: 30,
    });

    expect(Faena.findOne).toHaveBeenCalledWith({
      where: {
        id: 30,
        empresa_id: empresaId,
        activo: true,
      },
      attributes: ['id'],
      transaction: transaccion,
    });

    expect(KpiDefinicion.create).toHaveBeenCalledWith(
      expect.objectContaining({
        empresa_id: empresaId,
        faena_id: 30,
      }),
      { transaction: transaccion }
    );
  });

  it('rechaza faenas ajenas o inactivas', async () => {
    vi.mocked(Faena.findOne).mockResolvedValue(null);

    await expect(
      crearKpiDefinicion(administradorId, {
        nombre: 'KPI de faena ajena',
        faena_id: 999,
      })
    ).rejects.toMatchObject({
      estadoHttp: 403,
    });

    expect(KpiDefinicion.create).not.toHaveBeenCalled();
  });

  it('rechaza empresas inactivas', async () => {
    vi.mocked(Empresa.findByPk).mockResolvedValue({
      id: empresaId,
      get: vi.fn().mockReturnValue(false),
    } as any);

    await expect(
      crearKpiDefinicion(administradorId, {
        nombre: 'KPI sin empresa activa',
      })
    ).rejects.toMatchObject({
      estadoHttp: 403,
    });

    expect(KpiDefinicion.create).not.toHaveBeenCalled();
  });

  it('rechaza administradores sin autorización empresarial', async () => {
    vi.mocked(obtenerEmpresaAdministrador).mockRejectedValue(
      new Error('Administrador sin autorización')
    );

    await expect(
      crearKpiDefinicion(administradorId, {
        nombre: 'KPI no autorizado',
      })
    ).rejects.toThrow('Administrador sin autorización');

    expect(KpiDefinicion.create).not.toHaveBeenCalled();
  });

  it('rechaza identificadores de administrador inválidos', async () => {
    await expect(
      crearKpiDefinicion(-1, {
        nombre: 'KPI inválido',
      })
    ).rejects.toBeInstanceOf(ErrorKpiDefinicion);

    expect(obtenerEmpresaAdministrador).not.toHaveBeenCalled();
    expect(KpiDefinicion.create).not.toHaveBeenCalled();
  });

  it('rechaza fórmulas antes de habilitar el motor de cálculo', async () => {
    await expect(
      crearKpiDefinicion(administradorId, {
        nombre: 'KPI con fórmula',
        formula: 'A / B * 100',
      })
    ).rejects.toMatchObject({
      estadoHttp: 400,
    });

    expect(KpiDefinicion.create).not.toHaveBeenCalled();
  });

  it('rechaza periodicidades desconocidas', async () => {
    await expect(
      crearKpiDefinicion(administradorId, {
        nombre: 'KPI inválido',
        periodicidad: 'cada_cinco_minutos',
      })
    ).rejects.toMatchObject({
      estadoHttp: 400,
    });

    expect(KpiDefinicion.create).not.toHaveBeenCalled();
  });

  it('rechaza un nombre vacío', async () => {
    await expect(
      crearKpiDefinicion(administradorId, {
        nombre: '  ',
      })
    ).rejects.toMatchObject({
      estadoHttp: 400,
    });

    expect(KpiDefinicion.create).not.toHaveBeenCalled();
  });
});
