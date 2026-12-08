import { DataTypes, Model, Optional, Sequelize } from 'sequelize';

export type KpiEstadoPeriodo =
  | 'borrador'
  | 'calculado'
  | 'cerrado';

export interface KpiPeriodoAttributes {
  id: number;
  kpi_id: number;

  periodo_inicio: string;
  periodo_fin: string;

  resultado: number | null;

  formula_utilizada: string | null;
  version_formula: number;

  estado: KpiEstadoPeriodo;

  fecha_calculo: Date | null;
  fecha_creacion: Date;
}

export type KpiPeriodoCreationAttributes = Optional<
  KpiPeriodoAttributes,
  | 'id'
  | 'resultado'
  | 'formula_utilizada'
  | 'version_formula'
  | 'estado'
  | 'fecha_calculo'
  | 'fecha_creacion'
>;

export class KpiPeriodo
  extends Model<KpiPeriodoAttributes, KpiPeriodoCreationAttributes>
  implements KpiPeriodoAttributes
{
  declare id: number;
  declare kpi_id: number;

  declare periodo_inicio: string;
  declare periodo_fin: string;

  declare resultado: number | null;

  declare formula_utilizada: string | null;
  declare version_formula: number;

  declare estado: KpiEstadoPeriodo;

  declare fecha_calculo: Date | null;
  declare fecha_creacion: Date;
}

export function initKpiPeriodo(sequelize: Sequelize): void {
  KpiPeriodo.init(
    {
      id: {
        type: DataTypes.INTEGER.UNSIGNED,
        autoIncrement: true,
        primaryKey: true,
      },
      kpi_id: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
      },
      periodo_inicio: {
        type: DataTypes.DATEONLY,
        allowNull: false,
      },
      periodo_fin: {
        type: DataTypes.DATEONLY,
        allowNull: false,
        validate: {
          esFechaFinalValida(
            this: KpiPeriodo,
            value: string
          ) {
            if (
              this.periodo_inicio &&
              value < this.periodo_inicio
            ) {
              throw new Error(
                'La fecha final no puede ser anterior a la inicial'
              );
            }
          },
        },
      },
      resultado: {
        type: DataTypes.DECIMAL(20, 6),
        allowNull: true,
        get(this: KpiPeriodo) {
          const valor = this.getDataValue('resultado');
          return valor === null ? null : Number(valor);
        },
      },
      formula_utilizada: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      version_formula: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        defaultValue: 1,
      },
      estado: {
        type: DataTypes.STRING(30),
        allowNull: false,
        defaultValue: 'borrador',
        validate: {
          isIn: [['borrador', 'calculado', 'cerrado']],
        },
      },
      fecha_calculo: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      fecha_creacion: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
      },
    },
    {
      sequelize,
      modelName: 'KpiPeriodo',
      tableName: 'kpi_periodos',
      timestamps: false,
    }
  );
}
