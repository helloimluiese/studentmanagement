import { readFile } from "node:fs/promises";
import mysql from "mysql2/promise";

const url = process.env.MYSQL_URL;
if (!url) throw new Error("MYSQL_URL is required for the release migration.");

const quote = mysql.escapeId;
const open = () => mysql.createConnection({ uri: url, dateStrings: true, jsonStrings: true, supportBigNumbers: true, bigNumberStrings: true });

async function copyBackup(source, database) {
  const backup = `${database.slice(0, 28)}_release_${new Date().toISOString().replace(/\D/g, "").slice(0, 17)}`;
  const writer = await open();
  try {
    const [tables] = await source.query("SELECT TABLE_NAME AS name, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'", [database]);
    if (!tables.length || tables.some(table => table.engine !== "InnoDB")) throw new Error("Cannot take a consistent backup of this database.");
    await writer.query(`CREATE DATABASE ${quote(backup)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    console.log(`Release recovery schema created: ${backup}`);
    await writer.query(`USE ${quote(backup)}`);
    await writer.query("SET FOREIGN_KEY_CHECKS = 0");
    for (const table of tables) {
      const [rows] = await source.query(`SHOW CREATE TABLE ${quote(table.name)}`);
      await writer.query(rows[0]["Create Table"]);
    }

    await source.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await source.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
    await writer.beginTransaction();
    for (const table of tables) {
      const [rows, fields] = await source.query({ sql: `SELECT * FROM ${quote(table.name)}`, rowsAsArray: true });
      const columns = fields.map(field => quote(field.name)).join(", ");
      for (let offset = 0; offset < rows.length; offset += 100) {
        await writer.query(`INSERT INTO ${quote(table.name)} (${columns}) VALUES ?`, [rows.slice(offset, offset + 100)]);
      }
      const [[copied]] = await writer.query(`SELECT COUNT(*) AS total FROM ${quote(table.name)}`);
      if (Number(copied.total) !== rows.length) throw new Error(`Backup verification failed for ${table.name}.`);
    }
    await writer.commit();
    await source.commit();
    console.log(`Verified row counts for ${tables.length} tables in the release recovery schema.`);
  } finally {
    await writer.end();
  }
}

async function loadSql(name) {
  const sql = await readFile(new URL(`../migrations-mysql/${name}`, import.meta.url), "utf8");
  return sql.replace(/^--.*$/gm, "").split(";").map(statement => statement.trim()).filter(Boolean);
}

async function prepare() {
  const db = await open();
  let lock;
  try {
    const [[{ db_name: database }]] = await db.query("SELECT DATABASE() AS db_name");
    if (!database) throw new Error("Select the application database before migrating.");
    lock = `gis_release:${database.slice(0, 48)}`;
    const [[{ acquired }]] = await db.query("SELECT GET_LOCK(?, 25) AS acquired", [lock]);
    if (Number(acquired) !== 1) throw new Error("Another GIS migration is active.");

    const [columns] = await db.query("SELECT TABLE_NAME AS t, COLUMN_NAME AS c, IS_NULLABLE AS nullable FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()");
    const [constraints] = await db.query("SELECT TABLE_NAME AS t, CONSTRAINT_NAME AS c FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE()");
    const tables = new Set(columns.map(row => row.t));
    const schema = new Map(columns.map(row => [`${row.t}.${row.c}`, row.nullable]));
    const keys = new Set(constraints.map(row => `${row.t}.${row.c}`));
    for (const table of ["barangay_registry", "school_aliases", "students_processed", "students_raw", "users"]) {
      if (!tables.has(table)) throw new Error(`Expected baseline table ${table} is missing.`);
    }
    function missingGroup(entries) {
      if (entries.every(Boolean)) return false;
      if (entries.some(Boolean)) throw new Error("Detected a partially applied GIS migration. Verify its schema before continuing.");
      return true;
    }
    const missing = [
      missingGroup([schema.has("barangay_registry.psgc"), schema.has("barangay_registry.region"), keys.has("barangay_registry.barangay_registry_psgc_uidx")]),
      !tables.has("barangay_aliases"),
      !tables.has("student_import_keys"),
      missingGroup(["verification_status", "geographic_scope", "updated_at"].map(column => schema.has(`school_aliases.${column}`))),
      missingGroup([
        ...["school_municipality", "school_province", "reported_school_id", "school_resolution_method", "residence_address", "residence_region", "reported_barangay_code", "barangay_override_id", "source_row_key"].map(column => schema.has(`students_processed.${column}`)),
        keys.has("students_processed.students_processed_source_row_uidx"),
        keys.has("students_processed.students_processed_barangay_override_fk"),
      ]),
      ["municipality", "province"].some(column => schema.get(`students_raw.${column}`) !== "YES"),
      !tables.has("gis_student_confirmations"),
      !schema.has("users.staff_pages"),
    ];
    const statements = (await Promise.all([
      loadSql("001_entity_resolution.sql"), loadSql("002_gis_student_confirmations.sql"), loadSql("003_staff_page_access.sql"),
    ])).flat();
    if (statements.length !== missing.length) throw new Error("Release migration plan does not match checked-in SQL.");
    if (!missing.some(Boolean)) {
      console.log("GIS release schema is current.");
      return;
    }
    await copyBackup(db, database);
    for (const [index, statement] of statements.entries()) {
      if (missing[index]) await db.query(statement);
    }
    console.log(`Applied ${missing.filter(Boolean).length} GIS release migration statements.`);
  } finally {
    if (lock) await db.query("SELECT RELEASE_LOCK(?)", [lock]).catch(() => {});
    await db.end();
  }
}

await prepare().catch(error => {
  console.error("GIS release preparation failed:", error.code || error.message);
  process.exitCode = 1;
});
