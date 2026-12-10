// tests/seguridad-consulta-valores-kpi.test.ts

import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.mock('../src/models', () => ({
  Empresa: { findByPk: vi.fn() },
  KpiDefinicion: { findOne: vi.fn() },
  KpiPeriodo: { findOne: vi.fn() },
  KpiValorVariable: { findAll: vi.fn() },
  sequelize: { transaction: vi.fn() },
}));

vi.mock('../src/services/asignacionDocumental.service', () => ({
  obtenerEmpresaAdministrador: vi.fn(),
}));

import {
  Empresa,
  KpiDefinicion,
  KpiPeriodo,
  KpiValorVariable,
  sequelize,
} from '../src/models';

import {
  obtenerEmpresaAdministrador,
} from '../src/services/asignacionDocumental.service';

import {
  listarValoresPeriodoKpi,
} from '../src/services/kpiResultados.service';

describe('Seguridad - consulta de valores KPI', () => {
  beforeEach(() => {
    vi.resetAllMocks();

    vi.mocked(sequelize.transaction).mockImplementation(
      (async (callback: any) =>
        callback({
          LOCK: { UPDATE: 'UPDATE' },
        })) as any
    );

    vi.mocked(obtenerEmpresaAdministrador)
      .mockResolvedValue(5);

    vi.mocked(Empresa.findByPk).mockResolvedValue({
      get: vi.fn().mockReturnValue(true),
    } as any);

    vi.mocked(KpiDefinicion.findOne).mockResolvedValue({
      id: 20,
      empresa_id: 5,
      activo: true,
    } as any);

    vi.mocked(KpiPeriodo.findOne).mockResolvedValue({
      id: 30,
      kpi_id: 20,
      estado: 'borrador',
    } as any);

    vi.mocked(KpiValorVariable.findAll).mockResolvedValue([
      {
        id: 100,
        kpi_id: 20,
        periodo_id: 30,
        variable_id: 40,
        valor: '45.000000',
      },
    ] as any);
  });

  it('consulta valores de un período propio', async () => {
    const valores = await listarValoresPeriodoKpi(
      10, 20, 30
    );

    expect(valores).toHaveLength(1);
    expect(valores[0].valor).toBe('45.000000');

    expect(KpiValorVariable.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          kpi_id: 20,
          periodo_id: 30,
        },
      })
    );
  });

  it('permite consultar un período sin valores', async () => {
    vi.mocked(KpiValorVariable.findAll).mockResolvedValue([]);

    const valores = await listarValoresPeriodoKpi(
      10, 20, 30
    );

    expect(valores).toEqual([]);
  });

  it('bloquea indicadores de otra empresa', async () => {
    vi.mocked(KpiDefinicion.findOne).mockResolvedValue(null);

    await expect(
      listarValoresPeriodoKpi(10, 20, 30)
    ).rejects.toMatchObject({ estadoHttp: 404 });

    expect(KpiValorVariable.findAll).not.toHaveBeenCalled();
  });

  it('bloquea períodos que no pertenecen al KPI', async () => {
    vi.mocked(KpiPeriodo.findOne).mockResolvedValue(null);

    await expect(
      listarValoresPeriodoKpi(10, 20, 30)
    ).rejects.toMatchObject({ estadoHttp: 404 });

    expect(KpiValorVariable.findAll).not.toHaveBeenCalled();
  });

  it('rechaza empresas inactivas', async () => {
    vi.mocked(Empresa.findByPk).mockResolvedValue({
      get: vi.fn().mockReturnValue(false),
    } as any);

    await expect(
      listarValoresPeriodoKpi(10, 20, 30)
    ).rejects.toMatchObject({ estadoHttp: 403 });
  });

  it('rechaza identificadores inválidos', async () => {
    await expect(
      listarValoresPeriodoKpi(-1, 20, 30)
    ).rejects.toMatchObject({ estadoHttp: 401 });

    await expect(
      listarValoresPeriodoKpi(10, -1, 30)
    ).rejects.toMatchObject({ estadoHttp: 400 });

    await expect(
      listarValoresPeriodoKpi(10, 20, -1)
    ).rejects.toMatchObject({ estadoHttp: 400 });
  });
});
