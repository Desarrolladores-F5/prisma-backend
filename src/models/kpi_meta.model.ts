import { DataTypes, Model, Optional, Sequelize } from 'sequelize';

export type KpiCriterioMeta =
  | 'mayor_igual'
  | 'menor_igual'
  | 'igual';

export interface KpiMetaAttributes {
  id: number;
  kpi_id: number;

  valor_objetivo: string;
  criterio: KpiCriterioMeta;

  fecha_inicio: string;
  fecha_fin: string | null;

  fecha_creacion: Date;
}

export type KpiMetaCreationAttributes = Optional<
  KpiMetaAttributes,
  | 'id'
  | 'criterio'
  | 'fecha_fin'
  | 'fecha_creacion'
>;

export class KpiMeta
  extends Model<KpiMetaAttributes, KpiMetaCreationAttributes>
  implements KpiMetaAttributes
{
  declare id: number;
  declare kpi_id: number;

  declare valor_objetivo: string;
  declare criterio: KpiCriterioMeta;

  declare fecha_inicio: string;
  declare fecha_fin: string | null;

  declare fecha_creacion: Date;
}

export function initKpiMeta(sequelize: Sequelize): void {
  KpiMeta.init(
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

      valor_objetivo: {
        type: DataTypes.DECIMAL(20, 6),
        allowNull: false,
        validate: {
          isDecimal: true,
        },
      },

      criterio: {
        type: DataTypes.STRING(30),
        allowNull: false,
        defaultValue: 'mayor_igual',
        validate: {
          isIn: [['mayor_igual', 'menor_igual', 'igual']],
        },
      },

      fecha_inicio: {
        type: DataTypes.DATEONLY,
        allowNull: false,
      },

      fecha_fin: {
        type: DataTypes.DATEONLY,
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
      modelName: 'KpiMeta',
      tableName: 'kpi_metas',
      timestamps: false,
    }
  );
}
