import { DataTypes, Model, Optional, Sequelize } from 'sequelize';

export type KpiOrigenVariable = 'manual' | 'sistema';

export interface KpiVariableAttributes {
  id: number;
  kpi_id: number;
  codigo: string;
  nombre: string;
  descripcion: string | null;
  unidad: string | null;
  origen: KpiOrigenVariable;
  configuracion_fuente: Record<string, unknown> | null;
  obligatorio: boolean;
  activo: boolean;
  fecha_creacion: Date;
}

export type KpiVariableCreationAttributes = Optional<
  KpiVariableAttributes,
  | 'id'
  | 'descripcion'
  | 'unidad'
  | 'origen'
  | 'configuracion_fuente'
  | 'obligatorio'
  | 'activo'
  | 'fecha_creacion'
>;

export class KpiVariable
  extends Model<KpiVariableAttributes, KpiVariableCreationAttributes>
  implements KpiVariableAttributes
{
  declare id: number;
  declare kpi_id: number;
  declare codigo: string;
  declare nombre: string;
  declare descripcion: string | null;
  declare unidad: string | null;
  declare origen: KpiOrigenVariable;
  declare configuracion_fuente: Record<string, unknown> | null;
  declare obligatorio: boolean;
  declare activo: boolean;
  declare fecha_creacion: Date;
}

export function initKpiVariable(sequelize: Sequelize): void {
  KpiVariable.init(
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
      codigo: {
        type: DataTypes.STRING(50),
        allowNull: false,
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
        allowNull: true,
      },
      origen: {
        type: DataTypes.STRING(30),
        allowNull: false,
        defaultValue: 'manual',
        validate: {
          isIn: [['manual', 'sistema']],
        },
      },
      configuracion_fuente: {
        type: DataTypes.JSON,
        allowNull: true,
      },
      obligatorio: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true,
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
    },
    {
      sequelize,
      modelName: 'KpiVariable',
      tableName: 'kpi_variables',
      timestamps: false,
    }
  );
}
