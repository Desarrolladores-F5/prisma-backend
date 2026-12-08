// tests/validacion-sintaxis-formulas-kpi.test.ts

import { describe, expect, it } from 'vitest';

import {
  validarSintaxisFormulaKpi,
  evaluarFormulaKpi,
  ErrorFormulaKpi,
} from '../src/services/motorFormulasKpi.service';

describe('PRISMA KPIs - validación sintáctica independiente', () => {
  it('identifica las variables utilizadas', () => {
    expect(
      validarSintaxisFormulaKpi(
        '(REALIZADAS / PROGRAMADAS) * 100'
      )
    ).toEqual(['REALIZADAS', 'PROGRAMADAS']);
  });

  it('elimina variables repetidas', () => {
    expect(
      validarSintaxisFormulaKpi('TOTAL + TOTAL - META')
    ).toEqual(['TOTAL', 'META']);
  });

  it('permite expresiones sin variables', () => {
    expect(
      validarSintaxisFormulaKpi('(10 + 20) / 2')
    ).toEqual([]);
  });

  it('acepta sintaxis sin evaluar divisiones', () => {
    expect(
      validarSintaxisFormulaKpi(
        'REALIZADAS / (PROGRAMADAS - PROGRAMADAS)'
      )
    ).toEqual(['REALIZADAS', 'PROGRAMADAS']);
  });

  it('rechaza división por cero durante el cálculo', () => {
    expect(() =>
      evaluarFormulaKpi(
        'REALIZADAS / (PROGRAMADAS - PROGRAMADAS)',
        {
          REALIZADAS: 10,
          PROGRAMADAS: 5,
        }
      )
    ).toThrow('No se permite dividir por cero.');
  });

  it('rechaza fórmulas incompletas', () => {
    expect(() =>
      validarSintaxisFormulaKpi('REALIZADAS +')
    ).toThrow(ErrorFormulaKpi);
  });

  it('rechaza paréntesis incorrectos', () => {
    expect(() =>
      validarSintaxisFormulaKpi('(REALIZADAS + META')
    ).toThrow(ErrorFormulaKpi);
  });

  it('rechaza instrucciones JavaScript', () => {
    expect(() =>
      validarSintaxisFormulaKpi('process.exit(1)')
    ).toThrow(ErrorFormulaKpi);
  });

  it('rechaza llamadas a funciones', () => {
    expect(() =>
      validarSintaxisFormulaKpi('SUMA(10,20)')
    ).toThrow(ErrorFormulaKpi);
  });

  it('respeta el límite de longitud', () => {
    expect(() =>
      validarSintaxisFormulaKpi('1+'.repeat(600) + '1')
    ).toThrow(ErrorFormulaKpi);
  });
});
