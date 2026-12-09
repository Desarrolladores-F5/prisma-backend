import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UniqueConstraintError } from 'sequelize';

vi.mock('../src/models', () => ({
  Empresa: {
    findByPk: vi.fn(),
  },
  KpiDefinicion: {
    findOne: vi.fn(),
  },
  KpiPeriodo: {
    findOne: vi.fn(),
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
  KpiDefinicion,
  KpiPeriodo,
  sequelize,
} from '../src/models';

import {
  obtenerEmpresaAdministrador,
} from '../src/services/asignacionDocumental.service';

import {
  crearKpiPeriodo,
} from '../src/services/kpiPeriodos.service';

describe('Seguridad multiempresa - períodos PRISMA KPIs', () => {
  const administradorId = 10;
  const empresaId = 20;
  const kpiId = 30;

  const transaccion = {
    LOCK: { UPDATE: 'UPDATE' },
  };

  const entrada = {
    periodo_inicio: '2026-12-01',
    periodo_fin: '2026-12-31',
  };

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

    vi.mocked(KpiDefinicion.findOne).mockResolvedValue({
      id: kpiId,
      empresa_id: empresaId,
    } as any);

    vi.mocked(KpiPeriodo.findOne).mockResolvedValue(null);

    vi.mocked(KpiPeriodo.create).mockImplementation(
      (async (datos: any) => ({
        id: 100,
        ...datos,
      })) as any
    );
  });

  it('crea un período borrador de un KPI propio', async () => {
    const resultado = await crearKpiPeriodo(
      administradorId,
      kpiId,
      entrada
    );

    expect(resultado.id).toBe(100);
    expect(resultado.estado).toBe('borrador');
    expect(resultado.resultado).toBeNull();

    expect(obtenerEmpresaAdministrador).toHaveBeenCalledWith(
      administradorId,
      { transaction: transaccion }
    );

    expect(KpiDefinicion.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: kpiId,
          empresa_id: empresaId,
          activo: true,
        },
        transaction: transaccion,
        lock: 'UPDATE',
      })
    );

    expect(KpiPeriodo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        kpi_id: kpiId,
        periodo_inicio: entrada.periodo_inicio,
        periodo_fin: entrada.periodo_fin,
        estado: 'borrador',
        resultado: null,
        formula_utilizada: null,
        version_formula: 1,
        fecha_calculo: null,
      }),
      { transaction: transaccion }
    );
  });

  it('rechaza un KPI ajeno o inactivo', async () => {
    vi.mocked(KpiDefinicion.findOne).mockResolvedValue(null);

    await expect(
      crearKpiPeriodo(administradorId, kpiId, entrada)
    ).rejects.toMatchObject({ estadoHttp: 404 });

    expect(KpiPeriodo.create).not.toHaveBeenCalled();
  });

  it('rechaza una empresa deshabilitada', async () => {
    vi.mocked(Empresa.findByPk).mockResolvedValue({
      get: vi.fn().mockReturnValue(false),
    } as any);

    await expect(
      crearKpiPeriodo(administradorId, kpiId, entrada)
    ).rejects.toMatchObject({ estadoHttp: 403 });
  });

  it('rechaza administradores sin autorización', async () => {
    vi.mocked(obtenerEmpresaAdministrador).mockRejectedValue(
      new Error('Administrador no autorizado')
    );

    await expect(
      crearKpiPeriodo(administradorId, kpiId, entrada)
    ).rejects.toThrow('Administrador no autorizado');

    expect(KpiPeriodo.create).not.toHaveBeenCalled();
  });

  it('rechaza identificadores inválidos', async () => {
    await expect(
      crearKpiPeriodo(-1, kpiId, entrada)
    ).rejects.toMatchObject({ estadoHttp: 401 });

    await expect(
      crearKpiPeriodo(administradorId, -1, entrada)
    ).rejects.toMatchObject({ estadoHttp: 400 });
  });

  it('rechaza fechas inexistentes y formatos inválidos', async () => {
    for (const fecha of [
      '2026-02-30',
      '2026-13-01',
      '2026-2-1',
      '2026-00-10',
      '0000-01-01',
    ]) {
      await expect(
        crearKpiPeriodo(administradorId, kpiId, {
          ...entrada,
          periodo_inicio: fecha,
        })
      ).rejects.toMatchObject({ estadoHttp: 400 });
    }

    expect(KpiPeriodo.create).not.toHaveBeenCalled();
  });

  it('rechaza fechas invertidas', async () => {
    await expect(
      crearKpiPeriodo(administradorId, kpiId, {
        periodo_inicio: '2026-12-31',
        periodo_fin: '2026-12-01',
      })
    ).rejects.toMatchObject({ estadoHttp: 400 });

    expect(KpiPeriodo.create).not.toHaveBeenCalled();
  });

  it('rechaza campos internos enviados por el cliente', async () => {
    for (const campo of [
      'empresa_id',
      'resultado',
      'estado',
      'version_formula',
      'formula_utilizada',
    ]) {
      await expect(
        crearKpiPeriodo(administradorId, kpiId, {
          ...entrada,
          [campo]: 123,
        })
      ).rejects.toMatchObject({ estadoHttp: 400 });
    }

    expect(KpiPeriodo.create).not.toHaveBeenCalled();
  });

  it('rechaza intervalos superpuestos', async () => {
    vi.mocked(KpiPeriodo.findOne).mockResolvedValue({
      id: 200,
    } as any);

    await expect(
      crearKpiPeriodo(administradorId, kpiId, entrada)
    ).rejects.toMatchObject({ estadoHttp: 409 });

    expect(KpiPeriodo.create).not.toHaveBeenCalled();
  });

  it('busca superposiciones bajo bloqueo transaccional', async () => {
    await crearKpiPeriodo(administradorId, kpiId, entrada);

    expect(KpiPeriodo.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          kpi_id: kpiId,
        }),
        transaction: transaccion,
        lock: 'UPDATE',
      })
    );
  });

  it('convierte períodos duplicados en conflicto 409', async () => {
    vi.mocked(KpiPeriodo.create).mockRejectedValue(
      new UniqueConstraintError({
        message: 'Período duplicado',
        errors: [],
      })
    );

    await expect(
      crearKpiPeriodo(administradorId, kpiId, entrada)
    ).rejects.toMatchObject({ estadoHttp: 409 });
  });
});
