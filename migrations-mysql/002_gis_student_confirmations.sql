CREATE TABLE IF NOT EXISTS gis_student_confirmations (
  student_id INT NOT NULL,
  dimension VARCHAR(8) NOT NULL,
  requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY gis_student_confirmation_uidx (student_id, dimension),
  CONSTRAINT gis_student_confirmation_student_fk FOREIGN KEY (student_id)
    REFERENCES students_processed (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
