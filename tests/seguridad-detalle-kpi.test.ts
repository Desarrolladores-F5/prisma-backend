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
  KpiDefinicion: {
    findOne: vi.fn(),
  },
}));

vi.mock(
  '../src/services/asignacionDocumental.service',
  () => ({
    obtenerEmpresaAdministrador: vi.fn(),
  })
);

import {
  Empresa,
  KpiDefinicion,
} from '../src/models';

import {
  obtenerEmpresaAdministrador,
} from '../src/services/asignacionDocumental.service';

import {
  consultarDetalleKpi,
} from '../src/services/kpiDefiniciones.service';

describe('Seguridad - detalle individual KPI', () => {
  beforeEach(() => {
    vi.resetAllMocks();

    vi.mocked(obtenerEmpresaAdministrador)
      .mockResolvedValue(5);

    vi.mocked(Empresa.findByPk)
      .mockResolvedValue({
        get: vi.fn().mockReturnValue(true),
      } as any);

    vi.mocked(KpiDefinicion.findOne)
      .mockResolvedValue({
        id: 20,
        empresa_id: 5,
        nombre: 'Cumplimiento de capacitaciones',
        formula: '(REALIZADAS / PROGRAMADAS) * 100',
        version_formula: 1,
        activo: true,
      } as any);
  });

  it('recupera la fórmula del KPI autorizado', async () => {
    const kpi = await consultarDetalleKpi(10, 20);

    expect(kpi.formula).toBe(
      '(REALIZADAS / PROGRAMADAS) * 100'
    );

    expect(kpi.version_formula).toBe(1);

    expect(KpiDefinicion.findOne)
      .toHaveBeenCalledWith({
        where: {
          id: 20,
          empresa_id: 5,
          activo: true,
        },
      });
  });

  it('rechaza identidades inválidas', async () => {
    await expect(
      consultarDetalleKpi(0, 20)
    ).rejects.toMatchObject({
      estadoHttp: 401,
    });

    expect(KpiDefinicion.findOne)
      .not.toHaveBeenCalled();
  });

  it('rechaza identificadores KPI inválidos', async () => {
    await expect(
      consultarDetalleKpi(10, -1)
    ).rejects.toMatchObject({
      estadoHttp: 400,
    });

    expect(KpiDefinicion.findOne)
      .not.toHaveBeenCalled();
  });

  it('rechaza empresas inactivas', async () => {
    vi.mocked(Empresa.findByPk)
      .mockResolvedValue({
        get: vi.fn().mockReturnValue(false),
      } as any);

    await expect(
      consultarDetalleKpi(10, 20)
    ).rejects.toMatchObject({
      estadoHttp: 403,
    });

    expect(KpiDefinicion.findOne)
      .not.toHaveBeenCalled();
  });

  it('rechaza indicadores ajenos o inexistentes', async () => {
    vi.mocked(KpiDefinicion.findOne)
      .mockResolvedValue(null);

    await expect(
      consultarDetalleKpi(10, 20)
    ).rejects.toMatchObject({
      estadoHttp: 404,
    });
  });

  it('no modifica la fórmula ni su versión', async () => {
    const kpi = await consultarDetalleKpi(10, 20);

    expect(kpi.version_formula).toBe(1);
    expect(kpi.formula).toBe(
      '(REALIZADAS / PROGRAMADAS) * 100'
    );

    expect(KpiDefinicion.findOne)
      .toHaveBeenCalledTimes(1);
  });
});
