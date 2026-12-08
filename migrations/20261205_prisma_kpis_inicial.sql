-- PRISMA KPIs - Migracion inicial
--
-- IMPORTANTE:
-- No ejecutar automaticamente en produccion.
-- Primera ejecucion autorizada:
-- prisma_test_empresas_externas.
--
-- Crea cinco tablas independientes.
-- No modifica ni elimina tablas existentes.
--
-- Las operaciones de autorizacion multiempresa,
-- calculo de formulas y auditoria seran implementadas
-- y probadas posteriormente en el backend.

-- =====================================================
-- 1. DEFINICIONES DE KPIs
-- =====================================================

CREATE TABLE kpi_definiciones (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    empresa_id INT NOT NULL,
    faena_id INT UNSIGNED NULL,

    nombre VARCHAR(255) NOT NULL,
    descripcion TEXT NULL,
    unidad VARCHAR(50) NOT NULL DEFAULT 'numero',
    periodicidad VARCHAR(30) NOT NULL DEFAULT 'mensual',

    formula TEXT NULL,
    version_formula INT UNSIGNED NOT NULL DEFAULT 1,

    tipo_calculo VARCHAR(30) NOT NULL DEFAULT 'manual',
    criterio_agregacion VARCHAR(30) NOT NULL DEFAULT 'recalcular',

    activo TINYINT(1) NOT NULL DEFAULT 1,
    fecha_creacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    fecha_actualizacion DATETIME NOT NULL
        DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    UNIQUE KEY uq_kpi_id_empresa (id, empresa_id),

    INDEX idx_kpi_empresa (empresa_id),
    INDEX idx_kpi_empresa_faena (empresa_id, faena_id),

    CONSTRAINT fk_kpi_empresa
        FOREIGN KEY (empresa_id)
        REFERENCES empresas(id)
        ON DELETE RESTRICT,

    CONSTRAINT fk_kpi_faena_empresa
        FOREIGN KEY (empresa_id, faena_id)
        REFERENCES faenas(empresa_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT chk_kpi_periodicidad
        CHECK (periodicidad IN (
            'diaria', 'semanal', 'mensual',
            'trimestral', 'semestral',
            'anual', 'personalizada'
        )),

    CONSTRAINT chk_kpi_tipo_calculo
        CHECK (tipo_calculo IN (
            'manual', 'calculado', 'automatico'
        )),

    CONSTRAINT chk_kpi_agregacion
        CHECK (criterio_agregacion IN (
            'suma', 'promedio', 'ultimo',
            'recalcular'
        )),

    CONSTRAINT chk_kpi_activo
        CHECK (activo IN (0, 1))

) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;

-- =====================================================
-- 2. VARIABLES DE KPIs
-- =====================================================

CREATE TABLE kpi_variables (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    kpi_id INT UNSIGNED NOT NULL,

    codigo VARCHAR(50) NOT NULL,
    nombre VARCHAR(255) NOT NULL,
    descripcion TEXT NULL,

    unidad VARCHAR(50) NULL,
    origen VARCHAR(30) NOT NULL DEFAULT 'manual',
    configuracion_fuente JSON NULL,

    obligatorio TINYINT(1) NOT NULL DEFAULT 1,
    activo TINYINT(1) NOT NULL DEFAULT 1,

    fecha_creacion DATETIME NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    UNIQUE KEY uq_kpi_variable_codigo
        (kpi_id, codigo),

    UNIQUE KEY uq_kpi_variable_id
        (id, kpi_id),

    CONSTRAINT fk_kpi_variable_definicion
        FOREIGN KEY (kpi_id)
        REFERENCES kpi_definiciones(id)
        ON DELETE RESTRICT,

    CONSTRAINT chk_kpi_variable_origen
        CHECK (origen IN ('manual', 'sistema')),

    CONSTRAINT chk_kpi_variable_obligatoria
        CHECK (obligatorio IN (0, 1)),

    CONSTRAINT chk_kpi_variable_activa
        CHECK (activo IN (0, 1))

) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;

-- =====================================================
-- 3. PERIODOS Y RESULTADOS
-- =====================================================

CREATE TABLE kpi_periodos (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    kpi_id INT UNSIGNED NOT NULL,

    periodo_inicio DATE NOT NULL,
    periodo_fin DATE NOT NULL,

    resultado DECIMAL(20,6) NULL,

    formula_utilizada TEXT NULL,
    version_formula INT UNSIGNED NOT NULL DEFAULT 1,

    estado VARCHAR(30) NOT NULL DEFAULT 'borrador',

    fecha_calculo DATETIME NULL,
    fecha_creacion DATETIME NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    UNIQUE KEY uq_kpi_periodo
        (kpi_id, periodo_inicio, periodo_fin),

    UNIQUE KEY uq_kpi_periodo_id
        (id, kpi_id),

    CONSTRAINT fk_kpi_periodo_definicion
        FOREIGN KEY (kpi_id)
        REFERENCES kpi_definiciones(id)
        ON DELETE RESTRICT,

    CONSTRAINT chk_kpi_periodo_fechas
        CHECK (periodo_fin >= periodo_inicio),

    CONSTRAINT chk_kpi_periodo_estado
        CHECK (estado IN (
            'borrador', 'calculado', 'cerrado'
        ))

) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;

-- =====================================================
-- 4. VALORES DE VARIABLES POR PERIODO
-- =====================================================

CREATE TABLE kpi_valores_variables (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,

    kpi_id INT UNSIGNED NOT NULL,
    periodo_id INT UNSIGNED NOT NULL,
    variable_id INT UNSIGNED NOT NULL,

    valor DECIMAL(20,6) NOT NULL,

    fecha_registro DATETIME NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    UNIQUE KEY uq_kpi_valor_periodo_variable
        (periodo_id, variable_id),

    INDEX idx_kpi_valor_periodo
        (periodo_id, kpi_id),

    INDEX idx_kpi_valor_variable
        (variable_id, kpi_id),

    CONSTRAINT fk_kpi_valor_periodo
        FOREIGN KEY (periodo_id, kpi_id)
        REFERENCES kpi_periodos(id, kpi_id)
        ON DELETE RESTRICT,

    CONSTRAINT fk_kpi_valor_variable
        FOREIGN KEY (variable_id, kpi_id)
        REFERENCES kpi_variables(id, kpi_id)
        ON DELETE RESTRICT

) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;

-- =====================================================
-- 5. METAS POR KPI
-- =====================================================

CREATE TABLE kpi_metas (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    kpi_id INT UNSIGNED NOT NULL,

    valor_objetivo DECIMAL(20,6) NOT NULL,
    criterio VARCHAR(30) NOT NULL DEFAULT 'mayor_igual',

    fecha_inicio DATE NOT NULL,
    fecha_fin DATE NULL,

    fecha_creacion DATETIME NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    INDEX idx_kpi_meta_vigencia
        (kpi_id, fecha_inicio, fecha_fin),

    CONSTRAINT fk_kpi_meta_definicion
        FOREIGN KEY (kpi_id)
        REFERENCES kpi_definiciones(id)
        ON DELETE RESTRICT,

    CONSTRAINT chk_kpi_meta_criterio
        CHECK (criterio IN (
            'mayor_igual', 'menor_igual', 'igual'
        )),

    CONSTRAINT chk_kpi_meta_fechas
        CHECK (
            fecha_fin IS NULL
            OR fecha_fin >= fecha_inicio
        )

) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;
