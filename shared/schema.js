/**
 * shared/schema.js — SQL table definitions used by both db_setup.js and
 * the runtime ensureRuntimeTables() guard in server.js.
 *
 * Each entry is a CREATE TABLE IF NOT EXISTS statement so it is safe to
 * run repeatedly at server start-up without dropping data.
 */

const RUNTIME_TABLE_STATEMENTS = [
    `CREATE TABLE IF NOT EXISTS iot_readings (
        id           INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        serial_no    INT UNSIGNED NOT NULL,
        wet_value    INT NOT NULL DEFAULT 0,
        dry_value    INT NOT NULL DEFAULT 0,
        reading_time VARCHAR(100) NOT NULL,
        fetched_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY unique_serial (serial_no)
    )`,

    `CREATE TABLE IF NOT EXISTS iot_history (
        id           INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        wet_value    INT NOT NULL DEFAULT 0,
        dry_value    INT NOT NULL DEFAULT 0,
        recorded_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`,

    `CREATE TABLE IF NOT EXISTS municipal_contacts (
        contact_id       INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        area_name        VARCHAR(180) NOT NULL UNIQUE,
        municipal_number VARCHAR(30)  NOT NULL,
        contact_name     VARCHAR(120) NOT NULL,
        contact_mobile   VARCHAR(30)  NOT NULL,
        updated_at       TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )`,

    `CREATE TABLE IF NOT EXISTS simulation_events (
        event_id      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        bin_id        VARCHAR(20)  NOT NULL,
        location      VARCHAR(120) NOT NULL,
        district      VARCHAR(30)  NOT NULL,
        wet_fill      TINYINT UNSIGNED NOT NULL,
        dry_fill      TINYINT UNSIGNED NOT NULL,
        status        VARCHAR(30)  NOT NULL,
        alert_ref     VARCHAR(20)  NULL,
        alert_type    VARCHAR(80)  NULL,
        alert_status  VARCHAR(20)  NULL,
        source        ENUM('background','manual') NOT NULL DEFAULT 'background',
        event_time    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_sim_bin_time (bin_id, event_time),
        INDEX idx_sim_source_time (source, event_time)
    )`,
];

/**
 * Run all CREATE TABLE IF NOT EXISTS statements against the given pool/connection.
 */
async function ensureRuntimeTables(poolOrConn) {
    for (const sql of RUNTIME_TABLE_STATEMENTS) {
        await poolOrConn.query(sql);
    }
}

module.exports = { RUNTIME_TABLE_STATEMENTS, ensureRuntimeTables };
