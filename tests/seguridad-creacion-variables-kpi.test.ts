import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UniqueConstraintError } from 'sequelize';

vi.mock('../src/models', () => ({
  Empresa: {
    findByPk: vi.fn(),
  },
  KpiDefinicion: {
    findOne: vi.fn(),
  },
  KpiVariable: {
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
  KpiVariable,
  sequelize,
} from '../src/models';

import {
  obtenerEmpresaAdministrador,
} from '../src/services/asignacionDocumental.service';

import {
  crearKpiVariable,
} from '../src/services/kpiVariables.service';

describe('Seguridad multiempresa - variables de PRISMA KPIs', () => {
  const administradorId = 10;
  const empresaId = 20;
  const kpiId = 30;
  const transaccion = { id: 'transaccion-variable-kpi' };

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
      activo: true,
    } as any);

    vi.mocked(KpiVariable.create).mockImplementation(
      (async (datos: any) => ({
        id: 100,
        ...datos,
      })) as any
    );
  });

  it('crea una variable manual en un KPI propio', async () => {
    const resultado = await crearKpiVariable(
      administradorId,
      kpiId,
      {
        codigo: 'REALIZADAS',
        nombre: 'Mantenciones realizadas',
        unidad: 'numero',
      }
    );

    expect(resultado.id).toBe(100);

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
      })
    );

    expect(KpiVariable.create).toHaveBeenCalledWith(
      expect.objectContaining({
        kpi_id: kpiId,
        codigo: 'REALIZADAS',
        origen: 'manual',
        configuracion_fuente: null,
      }),
      { transaction: transaccion }
    );
  });

  it('rechaza KPIs ajenos o inactivos', async () => {
    vi.mocked(KpiDefinicion.findOne).mockResolvedValue(null);

    await expect(
      crearKpiVariable(administradorId, 999, {
        codigo: 'AJENA',
        nombre: 'Variable ajena',
      })
    ).rejects.toMatchObject({
      estadoHttp: 404,
    });

    expect(KpiVariable.create).not.toHaveBeenCalled();
  });

  it('rechaza empresas inactivas', async () => {
    vi.mocked(Empresa.findByPk).mockResolvedValue({
      id: empresaId,
      get: vi.fn().mockReturnValue(false),
    } as any);

    await expect(
      crearKpiVariable(administradorId, kpiId, {
        codigo: 'ACTIVA',
        nombre: 'Variable',
      })
    ).rejects.toMatchObject({
      estadoHttp: 403,
    });

    expect(KpiVariable.create).not.toHaveBeenCalled();
  });

  it('rechaza administradores sin autorización', async () => {
    vi.mocked(obtenerEmpresaAdministrador).mockRejectedValue(
      new Error('Administrador sin autorización')
    );

    await expect(
      crearKpiVariable(administradorId, kpiId, {
        codigo: 'SIN_PERMISO',
        nombre: 'Variable',
      })
    ).rejects.toThrow('Administrador sin autorización');

    expect(KpiVariable.create).not.toHaveBeenCalled();
  });

  it('rechaza identificadores inválidos', async () => {
    await expect(
      crearKpiVariable(-1, kpiId, {
        codigo: 'VALIDA',
        nombre: 'Variable',
      })
    ).rejects.toMatchObject({ estadoHttp: 401 });

    await expect(
      crearKpiVariable(administradorId, -1, {
        codigo: 'VALIDA',
        nombre: 'Variable',
      })
    ).rejects.toMatchObject({ estadoHttp: 400 });

    expect(KpiVariable.create).not.toHaveBeenCalled();
  });

  it('rechaza códigos inválidos', async () => {
    await expect(
      crearKpiVariable(administradorId, kpiId, {
        codigo: 'variable minuscula',
        nombre: 'Variable',
      })
    ).rejects.toMatchObject({ estadoHttp: 400 });

    expect(KpiVariable.create).not.toHaveBeenCalled();
  });

  it('rechaza campos no autorizados', async () => {
    await expect(
      crearKpiVariable(administradorId, kpiId, {
        codigo: 'VALIDA',
        nombre: 'Variable',
        origen: 'sistema',
      })
    ).rejects.toMatchObject({ estadoHttp: 400 });

    expect(KpiVariable.create).not.toHaveBeenCalled();
  });

  it('convierte códigos duplicados en conflicto HTTP 409', async () => {
    vi.mocked(KpiVariable.create).mockRejectedValue(
      new UniqueConstraintError({
        message: 'Código duplicado',
        errors: [],
      })
    );

    await expect(
      crearKpiVariable(administradorId, kpiId, {
        codigo: 'REALIZADAS',
        nombre: 'Variable duplicada',
      })
    ).rejects.toMatchObject({
      estadoHttp: 409,
    });
  });
});
