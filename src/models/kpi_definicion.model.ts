import { DataTypes, Model, Optional, Sequelize } from 'sequelize';

export type KpiPeriodicidad =
  | 'diaria'
  | 'semanal'
  | 'mensual'
  | 'trimestral'
  | 'semestral'
  | 'anual'
  | 'personalizada';

export type KpiTipoCalculo =
  | 'manual'
  | 'calculado'
  | 'automatico';

export type KpiCriterioAgregacion =
  | 'suma'
  | 'promedio'
  | 'ultimo'
  | 'recalcular';

export interface KpiDefinicionAttributes {
  id: number;
  empresa_id: number;
  faena_id: number | null;

  nombre: string;
  descripcion: string | null;
  unidad: string;
  periodicidad: KpiPeriodicidad;

  formula: string | null;
  version_formula: number;

  tipo_calculo: KpiTipoCalculo;
  criterio_agregacion: KpiCriterioAgregacion;

  activo: boolean;
  fecha_creacion: Date;
  fecha_actualizacion: Date;
}

export type KpiDefinicionCreationAttributes = Optional<
  KpiDefinicionAttributes,
  | 'id'
  | 'faena_id'
  | 'descripcion'
  | 'unidad'
  | 'periodicidad'
  | 'formula'
  | 'version_formula'
  | 'tipo_calculo'
  | 'criterio_agregacion'
  | 'activo'
  | 'fecha_creacion'
  | 'fecha_actualizacion'
>;

export class KpiDefinicion
  extends Model<KpiDefinicionAttributes, KpiDefinicionCreationAttributes>
  implements KpiDefinicionAttributes
{
  declare id: number;
  declare empresa_id: number;
  declare faena_id: number | null;

  declare nombre: string;
  declare descripcion: string | null;
  declare unidad: string;
  declare periodicidad: KpiPeriodicidad;

  declare formula: string | null;
  declare version_formula: number;

  declare tipo_calculo: KpiTipoCalculo;
  declare criterio_agregacion: KpiCriterioAgregacion;

  declare activo: boolean;
  declare fecha_creacion: Date;
  declare fecha_actualizacion: Date;
}

export function initKpiDefinicion(sequelize: Sequelize): void {
  KpiDefinicion.init(
    {
      id: {
        type: DataTypes.INTEGER.UNSIGNED,
        autoIncrement: true,
        primaryKey: true,
      },
      empresa_id: {
        type: DataTypes.INTEGER,
        allowNull: false,
      },
      faena_id: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
      },
      nombre: {
        type: DataTypes.STRING(255),
        allowNull: false,
      },
      descripcion: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      unidad: {
        type: DataTypes.STRING(50),
        allowNull: false,
        defaultValue: 'numero',
      },
      periodicidad: {
        type: DataTypes.STRING(30),
        allowNull: false,
        defaultValue: 'mensual',
      },
      formula: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      version_formula: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        defaultValue: 1,
      },
      tipo_calculo: {
        type: DataTypes.STRING(30),
        allowNull: false,
        defaultValue: 'manual',
      },
      criterio_agregacion: {
        type: DataTypes.STRING(30),
        allowNull: false,
        defaultValue: 'recalcular',
      },
      activo: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      fecha_creacion: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
      },
      fecha_actualizacion: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
      },
    },
    {
      sequelize,
      modelName: 'KpiDefinicion',
      tableName: 'kpi_definiciones',
      timestamps: false,
    }
  );
}
