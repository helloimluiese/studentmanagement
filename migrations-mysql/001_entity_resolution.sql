ALTER TABLE barangay_registry
  ADD COLUMN psgc VARCHAR(20) NULL,
  ADD COLUMN region VARCHAR(100) NULL,
  ADD UNIQUE KEY barangay_registry_psgc_uidx (psgc);

CREATE TABLE barangay_aliases (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  barangay_registry_id INT NOT NULL,
  alias_name VARCHAR(255) NOT NULL,
  normalized_alias VARCHAR(255) NOT NULL,
  geographic_scope VARCHAR(255) NOT NULL,
  verification_status VARCHAR(30) NOT NULL DEFAULT 'pending',
  source VARCHAR(100) NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY barangay_alias_scope_uidx (normalized_alias, geographic_scope),
  CONSTRAINT barangay_aliases_registry_fk FOREIGN KEY (barangay_registry_id) REFERENCES barangay_registry(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE student_import_keys (
  student_number VARCHAR(255) NOT NULL PRIMARY KEY
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE school_aliases
  ADD COLUMN verification_status VARCHAR(30) NOT NULL DEFAULT 'pending',
  ADD COLUMN geographic_scope VARCHAR(255) NULL,
  ADD COLUMN updated_at DATETIME NULL;

ALTER TABLE students_processed
  MODIFY COLUMN municipality VARCHAR(255) NULL DEFAULT NULL,
  MODIFY COLUMN province VARCHAR(255) NULL DEFAULT NULL,
  ADD COLUMN school_municipality VARCHAR(255) NULL,
  ADD COLUMN school_province VARCHAR(255) NULL,
  ADD COLUMN reported_school_id VARCHAR(255) NULL,
  ADD COLUMN school_resolution_method VARCHAR(30) NULL,
  ADD COLUMN residence_address TEXT NULL,
  ADD COLUMN residence_region VARCHAR(100) NULL,
  ADD COLUMN reported_barangay_code VARCHAR(20) NULL,
  ADD COLUMN barangay_override_id INT NULL,
  ADD COLUMN source_row_key VARCHAR(64) NULL,
  ADD UNIQUE KEY students_processed_source_row_uidx (source_row_key),
  ADD CONSTRAINT students_processed_barangay_override_fk FOREIGN KEY (barangay_override_id) REFERENCES barangay_registry(id) ON DELETE SET NULL;

ALTER TABLE students_raw
  MODIFY COLUMN municipality VARCHAR(255) NULL DEFAULT NULL,
  MODIFY COLUMN province VARCHAR(255) NULL DEFAULT NULL;
