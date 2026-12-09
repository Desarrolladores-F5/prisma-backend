// tests/seguridad-resultados-kpi.test.ts

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UniqueConstraintError } from 'sequelize';

vi.mock('../src/models', () => ({
  Empresa: { findByPk: vi.fn() },
  KpiDefinicion: { findOne: vi.fn() },
  KpiPeriodo: { findOne: vi.fn() },
  KpiVariable: { findOne: vi.fn(), findAll: vi.fn() },
  KpiValorVariable: {
    create: vi.fn(),
    findAll: vi.fn(),
  },
  sequelize: { transaction: vi.fn() },
}));

vi.mock('../src/services/asignacionDocumental.service', () => ({
  obtenerEmpresaAdministrador: vi.fn(),
}));

import {
  Empresa,
  KpiDefinicion,
  KpiPeriodo,
  KpiVariable,
  KpiValorVariable,
  sequelize,
} from '../src/models';

import {
  obtenerEmpresaAdministrador,
} from '../src/services/asignacionDocumental.service';

import {
  registrarValorVariableKpi,
  calcularResultadoPeriodoKpi,
} from '../src/services/kpiResultados.service';

describe('Seguridad - valores y resultados KPI', () => {
  const tx = { LOCK: { UPDATE: 'UPDATE' } };

  const entrada = {
    variable_id: 40,
    valor: '45.000000',
  };

  let periodo: any;

  beforeEach(() => {
    vi.resetAllMocks();

    periodo = {
      id: 30,
      kpi_id: 20,
      estado: 'borrador',
      resultado: null,
      save: vi.fn().mockResolvedValue(undefined),
    };

    vi.mocked(sequelize.transaction).mockImplementation(
      (async (callback: any) => callback(tx)) as any
    );

    vi.mocked(obtenerEmpresaAdministrador).mockResolvedValue(5);

    vi.mocked(Empresa.findByPk).mockResolvedValue({
      get: vi.fn().mockReturnValue(true),
    } as any);

    vi.mocked(KpiDefinicion.findOne).mockResolvedValue({
      id: 20,
      empresa_id: 5,
      activo: true,
      formula: '(REALIZADAS / PROGRAMADAS) * 100',
      version_formula: 2,
      tipo_calculo: 'calculado',
    } as any);

    vi.mocked(KpiPeriodo.findOne).mockResolvedValue(
      periodo as any
    );

    vi.mocked(KpiVariable.findOne).mockResolvedValue({
      id: 40,
      kpi_id: 20,
      activo: true,
    } as any);

    vi.mocked(KpiVariable.findAll).mockResolvedValue([
      {
        id: 40,
        codigo: 'REALIZADAS',
        obligatorio: true,
      },
      {
        id: 41,
        codigo: 'PROGRAMADAS',
        obligatorio: true,
      },
    ] as any);

    vi.mocked(KpiValorVariable.findAll).mockResolvedValue([
      { variable_id: 40, valor: '45.000000' },
      { variable_id: 41, valor: '50.000000' },
    ] as any);

    vi.mocked(KpiValorVariable.create).mockImplementation(
      (async (datos: any) => ({
        id: 100,
        ...datos,
      })) as any
    );
  });

  it('registra un valor manual en período borrador', async () => {
    const resultado = await registrarValorVariableKpi(
      10, 20, 30, entrada
    );

    expect(resultado.valor).toBe('45.000000');

    expect(KpiValorVariable.create).toHaveBeenCalledWith(
      expect.objectContaining({
        kpi_id: 20,
        periodo_id: 30,
        variable_id: 40,
        valor: '45.000000',
      }),
      { transaction: tx }
    );

    expect(KpiDefinicion.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 20,
          empresa_id: 5,
          activo: true,
        },
        lock: 'UPDATE',
      })
    );
  });

  it('rechaza valores con precisión incorrecta', async () => {
    for (const valor of [
      '1.1234567',
      '100000000000000',
      '1e5',
      'NaN',
      45,
    ]) {
      await expect(
        registrarValorVariableKpi(10, 20, 30, {
          variable_id: 40,
          valor,
        })
      ).rejects.toMatchObject({ estadoHttp: 400 });
    }

    expect(KpiValorVariable.create).not.toHaveBeenCalled();
  });

  it('rechaza campos internos del cliente', async () => {
    await expect(
      registrarValorVariableKpi(10, 20, 30, {
        ...entrada,
        kpi_id: 999,
      })
    ).rejects.toMatchObject({ estadoHttp: 400 });
  });

  it('impide acceder a KPIs ajenos', async () => {
    vi.mocked(KpiDefinicion.findOne).mockResolvedValue(null);

    await expect(
      registrarValorVariableKpi(10, 20, 30, entrada)
    ).rejects.toMatchObject({ estadoHttp: 404 });

    expect(KpiValorVariable.create).not.toHaveBeenCalled();
  });

  it('rechaza registrar valores en períodos calculados', async () => {
    periodo.estado = 'calculado';

    await expect(
      registrarValorVariableKpi(10, 20, 30, entrada)
    ).rejects.toMatchObject({ estadoHttp: 409 });
  });

  it('rechaza variables ajenas o inactivas', async () => {
    vi.mocked(KpiVariable.findOne).mockResolvedValue(null);

    await expect(
      registrarValorVariableKpi(10, 20, 30, entrada)
    ).rejects.toMatchObject({ estadoHttp: 404 });
  });

  it('rechaza valores duplicados', async () => {
    vi.mocked(KpiValorVariable.create).mockRejectedValue(
      new UniqueConstraintError({
        message: 'Valor duplicado',
        errors: [],
      })
    );

    await expect(
      registrarValorVariableKpi(10, 20, 30, entrada)
    ).rejects.toMatchObject({ estadoHttp: 409 });
  });

  it('calcula 90 y conserva la versión de fórmula', async () => {
    const calculado = await calcularResultadoPeriodoKpi(
      10, 20, 30
    );

    expect(calculado.resultado).toBe(90);
    expect(calculado.estado).toBe('calculado');
    expect(calculado.version_formula).toBe(2);
    expect(calculado.formula_utilizada).toBe(
      '(REALIZADAS / PROGRAMADAS) * 100'
    );
    expect(calculado.fecha_calculo).toBeInstanceOf(Date);

    expect(periodo.save).toHaveBeenCalledWith({
      transaction: tx,
    });
  });

  it('impide calcular si faltan valores obligatorios', async () => {
    vi.mocked(KpiValorVariable.findAll).mockResolvedValue([
      { variable_id: 40, valor: '45' },
    ] as any);

    await expect(
      calcularResultadoPeriodoKpi(10, 20, 30)
    ).rejects.toMatchObject({ estadoHttp: 409 });

    expect(periodo.save).not.toHaveBeenCalled();
  });

  it('rechaza división por cero sin guardar resultado', async () => {
    vi.mocked(KpiValorVariable.findAll).mockResolvedValue([
      { variable_id: 40, valor: '45' },
      { variable_id: 41, valor: '0' },
    ] as any);

    await expect(
      calcularResultadoPeriodoKpi(10, 20, 30)
    ).rejects.toMatchObject({ estadoHttp: 422 });

    expect(periodo.save).not.toHaveBeenCalled();
  });

  it('impide recalcular un período ya calculado', async () => {
    periodo.estado = 'calculado';

    await expect(
      calcularResultadoPeriodoKpi(10, 20, 30)
    ).rejects.toMatchObject({ estadoHttp: 409 });

    expect(periodo.save).not.toHaveBeenCalled();
  });
});
