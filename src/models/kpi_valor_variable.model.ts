import { DataTypes, Model, Optional, Sequelize } from 'sequelize';

export interface KpiValorVariableAttributes {
  id: number;

  kpi_id: number;
  periodo_id: number;
  variable_id: number;

  valor: string;

  fecha_registro: Date;
}

export type KpiValorVariableCreationAttributes = Optional<
  KpiValorVariableAttributes,
  'id' | 'fecha_registro'
>;

export class KpiValorVariable
  extends Model<
    KpiValorVariableAttributes,
    KpiValorVariableCreationAttributes
  >
  implements KpiValorVariableAttributes
{
  declare id: number;

  declare kpi_id: number;
  declare periodo_id: number;
  declare variable_id: number;

  declare valor: string;

  declare fecha_registro: Date;
}

export function initKpiValorVariable(sequelize: Sequelize): void {
  KpiValorVariable.init(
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

      periodo_id: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
      },

      variable_id: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
      },

      valor: {
        type: DataTypes.DECIMAL(20, 6),
        allowNull: false,
        validate: {
          isDecimal: true,
        },
      },

      fecha_registro: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
      },
    },
    {
      sequelize,
      modelName: 'KpiValorVariable',
      tableName: 'kpi_valores_variables',
      timestamps: false,
    }
  );
}
