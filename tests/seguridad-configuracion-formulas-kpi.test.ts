// tests/seguridad-configuracion-formulas-kpi.test.ts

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
  KpiVariable: {
    findAll: vi.fn(),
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
  KpiDefinicion,
  KpiVariable,
  sequelize,
} from '../src/models';

import {
  obtenerEmpresaAdministrador,
} from '../src/services/asignacionDocumental.service';

import {
  configurarFormulaKpi,
} from '../src/services/configuracionFormulaKpi.service';

describe('Seguridad - configuración de fórmulas KPI', () => {
  const administradorId = 10;
  const empresaId = 20;
  const kpiId = 30;

  const transaction = {
    LOCK: { UPDATE: 'UPDATE' },
  };

  let kpi: any;

  beforeEach(() => {
    vi.resetAllMocks();

    kpi = {
      id: kpiId,
      empresa_id: empresaId,
      activo: true,
      formula: null,
      version_formula: 1,
      tipo_calculo: 'manual',
      criterio_agregacion: 'ultimo',
      save: vi.fn().mockResolvedValue(undefined),
    };

    vi.mocked(sequelize.transaction).mockImplementation(
      (async (callback: any) =>
        callback(transaction)) as any
    );

    vi.mocked(obtenerEmpresaAdministrador)
      .mockResolvedValue(empresaId);

    vi.mocked(Empresa.findByPk).mockResolvedValue({
      get: vi.fn().mockReturnValue(true),
    } as any);

    vi.mocked(KpiDefinicion.findOne)
      .mockResolvedValue(kpi);

    vi.mocked(KpiVariable.findAll).mockResolvedValue([
      { codigo: 'REALIZADAS' },
      { codigo: 'PROGRAMADAS' },
    ] as any);
  });

  const formula =
    '(REALIZADAS / PROGRAMADAS) * 100';

  it('configura la primera fórmula autorizada', async () => {
    const resultado = await configurarFormulaKpi(
      administradorId,
      kpiId,
      { formula }
    );

    expect(resultado.formula).toBe(formula);
    expect(resultado.version_formula).toBe(1);
    expect(resultado.tipo_calculo).toBe('calculado');
    expect(resultado.criterio_agregacion).toBe('recalcular');

    expect(obtenerEmpresaAdministrador).toHaveBeenCalledWith(
      administradorId,
      { transaction }
    );

    expect(KpiDefinicion.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: kpiId,
          empresa_id: empresaId,
          activo: true,
        },
        lock: 'UPDATE',
      })
    );

    expect(kpi.save).toHaveBeenCalled();
  });

  it('incrementa la versión al modificar la fórmula', async () => {
    kpi.formula = 'REALIZADAS + PROGRAMADAS';
    kpi.version_formula = 3;

    await configurarFormulaKpi(
      administradorId,
      kpiId,
      { formula }
    );

    expect(kpi.version_formula).toBe(4);
    expect(kpi.formula).toBe(formula);
  });

  it('conserva la versión si la fórmula no cambia', async () => {
    kpi.formula = formula;
    kpi.version_formula = 5;

    await configurarFormulaKpi(
      administradorId,
      kpiId,
      { formula }
    );

    expect(kpi.version_formula).toBe(5);
  });

  it('rechaza KPIs ajenos o inactivos', async () => {
    vi.mocked(KpiDefinicion.findOne)
      .mockResolvedValue(null);

    await expect(
      configurarFormulaKpi(administradorId, 999, {
        formula,
      })
    ).rejects.toMatchObject({
      estadoHttp: 404,
    });

    expect(kpi.save).not.toHaveBeenCalled();
  });

  it('rechaza empresas inactivas', async () => {
    vi.mocked(Empresa.findByPk).mockResolvedValue({
      get: vi.fn().mockReturnValue(false),
    } as any);

    await expect(
      configurarFormulaKpi(administradorId, kpiId, {
        formula,
      })
    ).rejects.toMatchObject({
      estadoHttp: 403,
    });
  });

  it('rechaza variables que no pertenecen al KPI', async () => {
    await expect(
      configurarFormulaKpi(administradorId, kpiId, {
        formula: 'REALIZADAS + VARIABLE_AJENA',
      })
    ).rejects.toMatchObject({
      estadoHttp: 400,
    });

    expect(kpi.save).not.toHaveBeenCalled();
  });

  it('rechaza campos controlados por el cliente', async () => {
    await expect(
      configurarFormulaKpi(administradorId, kpiId, {
        formula,
        empresa_id: 999,
      })
    ).rejects.toMatchObject({
      estadoHttp: 400,
    });

    expect(kpi.save).not.toHaveBeenCalled();
  });

  it('rechaza fórmulas sintácticamente inválidas', async () => {
    await expect(
      configurarFormulaKpi(administradorId, kpiId, {
        formula: 'REALIZADAS +',
      })
    ).rejects.toMatchObject({
      estadoHttp: 400,
    });

    expect(kpi.save).not.toHaveBeenCalled();
  });

  it('permite configurar una fórmula sin calcularla', async () => {
    const resultado = await configurarFormulaKpi(
      administradorId,
      kpiId,
      {
        formula: 'REALIZADAS / 0',
      }
    );

    expect(resultado.formula).toBe('REALIZADAS / 0');
    expect(resultado.tipo_calculo).toBe('calculado');
    expect(kpi.save).toHaveBeenCalled();
  });

  it('rechaza identificadores inválidos', async () => {
    await expect(
      configurarFormulaKpi(-1, kpiId, { formula })
    ).rejects.toMatchObject({
      estadoHttp: 401,
    });

    await expect(
      configurarFormulaKpi(administradorId, -1, { formula })
    ).rejects.toMatchObject({
      estadoHttp: 400,
    });
  });
});
