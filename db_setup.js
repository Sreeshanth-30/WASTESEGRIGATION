/**
 * db_setup.js  — SmartWaste database initialiser
 *
 * Run once:  node db_setup.js
 *
 * Credentials: root / SREEbass_12  — adjust DB_PASS below if needed.
 */
const mysql = require('mysql2/promise');

const DB_HOST = 'localhost';
const DB_USER = 'root';
const DB_PASS = 'SREEbass_12';          // ← Change if your MySQL root password differs
const DB_NAME = 'wastesegrigation';

async function main() {
  let conn;
  try {
  // Step 1 — connect without selecting a database so we can create it
  conn = await mysql.createConnection({ host: DB_HOST, user: DB_USER, password: DB_PASS });
  console.log('✅ Connected to MySQL server');

  await conn.query(`CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\`
                    CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await conn.query(`USE \`${DB_NAME}\``);
  console.log(`✅ Using database: ${DB_NAME}`);

  // ─────────────────────────── TABLES ───────────────────────────
  // Reset existing schema safely, including legacy tables with FK links.
  await conn.query(`SET FOREIGN_KEY_CHECKS = 0`);
  const [existingTables] = await conn.query(`
    SELECT table_name AS name
    FROM information_schema.tables
    WHERE table_schema = ?
  `, [DB_NAME]);

  for (const t of existingTables) {
    await conn.query(`DROP TABLE IF EXISTS \`${t.name}\``);
  }
  await conn.query(`SET FOREIGN_KEY_CHECKS = 1`);

  await conn.query(`
    CREATE TABLE bins (
      bin_id        VARCHAR(20)  NOT NULL PRIMARY KEY,
      location      VARCHAR(120) NOT NULL,
      district      ENUM('North','South','East','West','Central') NOT NULL,
      wet_fill      TINYINT UNSIGNED NOT NULL DEFAULT 0,
      dry_fill      TINYINT UNSIGNED NOT NULL DEFAULT 0,
      status        ENUM('Operational','Critical','Warning','Maintenance','High Volume','Pickup Soon','Optimal') NOT NULL DEFAULT 'Operational',
      municipal_number VARCHAR(30)  NOT NULL UNIQUE,
      municipal_member  VARCHAR(120) NOT NULL,
      municipal_mobile  VARCHAR(30)  NOT NULL,
      last_updated  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);
  console.log('✅ Table bins created');

  await conn.query(`
    CREATE TABLE alerts (
      alert_id    INT UNSIGNED   NOT NULL AUTO_INCREMENT PRIMARY KEY,
      alert_ref   VARCHAR(20)    NOT NULL,
      bin_id      VARCHAR(20)    NOT NULL,
      alert_type  VARCHAR(80)    NOT NULL,
      status      ENUM('Active','Investigating','Queued','Resolved') NOT NULL DEFAULT 'Active',
      created_at  TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (bin_id) REFERENCES bins(bin_id) ON DELETE CASCADE
    )
  `);
  console.log('✅ Table alerts created');

  await conn.query(`
    CREATE TABLE municipal_contacts (
      contact_id       INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      area_name        VARCHAR(180) NOT NULL UNIQUE,
      municipal_number VARCHAR(30)  NOT NULL,
      contact_name     VARCHAR(120) NOT NULL,
      contact_mobile   VARCHAR(30)  NOT NULL,
      updated_at       TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);
  console.log('✅ Table municipal_contacts created');

  await conn.query(`
    CREATE TABLE simulation_events (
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
    )
  `);
  console.log('✅ Table simulation_events created');

  // ─────────────────────────── IOT READINGS TABLE ───────────────────────────
  await conn.query(`
    CREATE TABLE iot_readings (
      id           INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      serial_no    INT UNSIGNED NOT NULL,
      wet_value    INT NOT NULL DEFAULT 0,
      dry_value    INT NOT NULL DEFAULT 0,
      reading_time VARCHAR(100) NOT NULL,
      fetched_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY unique_serial (serial_no)
    )
  `);
  console.log('✅ Table iot_readings created');

  // ─────────────────────────── IOT HISTORY TABLE ───────────────────────────
  await conn.query(`
    CREATE TABLE iot_history (
      id           INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      wet_value    INT NOT NULL DEFAULT 0,
      dry_value    INT NOT NULL DEFAULT 0,
      recorded_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  console.log('✅ Table iot_history created');

  // ─────────────────────────── SEED DATA ───────────────────────────
  const bins = [
    // [ bin_id, location, district, wet_fill, dry_fill, status ]
    ['BIN-0429', 'Downtown Central Park', 'Central', 24, 68, 'Operational'],
    ['BIN-0812', 'North Industrial Plaza', 'North', 92, 15, 'Critical'],
    ['BIN-1102', 'University Campus West', 'West', 45, 78, 'Pickup Soon'],
    ['BIN-0955', 'Harbor View Pier', 'South', 12, 8, 'Optimal'],
    ['BIN-1288', 'East Mall Entrance', 'East', 31, 22, 'Operational'],
    ['BIN-0041', 'South Gateway St.', 'South', 0, 0, 'Maintenance'],
    ['BIN-0332', 'City Hall Square', 'Central', 84, 42, 'High Volume'],
    ['BIN-0552', 'Transit Hub B', 'North', 19, 36, 'Optimal'],
    // additional bins
    ['BIN-0921', 'Central Plaza, A', 'Central', 25, 92, 'Critical'],
    ['BIN-0844', 'Market St. Bus Stop', 'East', 65, 40, 'Operational'],
    ['BIN-1012', 'Riverside Park South', 'South', 82, 15, 'Warning'],
    // North cluster
    ['BIN-N001', 'North Bus Depot', 'North', 55, 30, 'Operational'],
    ['BIN-N002', 'North Residential Ave', 'North', 44, 60, 'Operational'],
    ['BIN-N003', 'North Market Square', 'North', 70, 50, 'Warning'],
    ['BIN-N004', 'North School Zone', 'North', 20, 15, 'Optimal'],
    ['BIN-N005', 'North Cemetery Road', 'North', 5, 8, 'Optimal'],
    // South cluster
    ['BIN-S001', 'South Beach Promenade', 'South', 35, 45, 'Operational'],
    ['BIN-S002', 'South Industrial Belt', 'South', 60, 70, 'Warning'],
    ['BIN-S003', 'South Residential Block C', 'South', 22, 18, 'Optimal'],
    ['BIN-S004', 'South Train Station', 'South', 88, 55, 'Critical'],
    ['BIN-S005', 'South Sports Complex', 'South', 40, 30, 'Operational'],
    // East cluster
    ['BIN-E001', 'East Tech Park', 'East', 50, 40, 'Operational'],
    ['BIN-E002', 'East Flyover Rd.', 'East', 91, 85, 'Critical'],
    ['BIN-E003', 'East Residential Sector', 'East', 33, 27, 'Operational'],
    ['BIN-E004', 'East Business Hub', 'East', 72, 68, 'Warning'],
    ['BIN-E005', 'East Market Lane', 'East', 15, 20, 'Optimal'],
    // West cluster
    ['BIN-W001', 'West Golf Course', 'West', 10, 12, 'Optimal'],
    ['BIN-W002', 'West Heritage District', 'West', 38, 42, 'Operational'],
    ['BIN-W003', 'West Hospital Road', 'West', 55, 60, 'Operational'],
    ['BIN-W004', 'West Suburban Block', 'West', 80, 75, 'Critical'],
    ['BIN-W005', 'West Stadium Exit', 'West', 65, 55, 'Warning'],
    // Central cluster
    ['BIN-C001', 'Central Botanical Garden', 'Central', 18, 25, 'Optimal'],
    ['BIN-C002', 'Central Railway Terminal', 'Central', 78, 82, 'High Volume'],
    ['BIN-C003', 'Central Shopping Mall', 'Central', 62, 70, 'Warning'],
    ['BIN-C004', 'Central Office District', 'Central', 48, 55, 'Operational'],
    ['BIN-C005', 'Central Amphitheatre', 'Central', 30, 35, 'Operational'],
  ];

  const municipalNames = [
    'Asha Menon', 'Rahul Nair', 'Meera Das', 'Arun Kumar', 'Nisha Varma',
    'Vivek Menon', 'Anita Paul', 'Rohit Singh', 'Divya Raj', 'Sandeep R',
  ];

  const binsWithMunicipal = bins.map((bin, idx) => {
    const municipalNumber = `MUN-${String(idx + 1).padStart(4, '0')}`;
    const municipalMember = municipalNames[idx % municipalNames.length];
    const municipalMobile = `+1415555${String(1000 + idx).padStart(4, '0')}`;
    return [...bin, municipalNumber, municipalMember, municipalMobile];
  });

  await conn.query(
    `INSERT INTO bins (bin_id, location, district, wet_fill, dry_fill, status, municipal_number, municipal_member, municipal_mobile) VALUES ?`,
    [binsWithMunicipal]
  );
  console.log(`✅ Inserted ${bins.length} bins`);

  const alerts = [
    // [ alert_ref, bin_id, alert_type, status ]
    ['#AL-90231', 'BIN-N003', 'Critical Overflow', 'Active'],
    ['#AL-90232', 'BIN-E001', 'Sensor Malfunction', 'Investigating'],
    ['#AL-90228', 'BIN-C003', '85% Capacity Reached', 'Queued'],
    ['#AL-90225', 'BIN-W002', 'Unauthorized Displacement', 'Active'],
    ['#AL-90220', 'BIN-N001', 'Weekly Maintenance', 'Resolved'],
    ['#AL-90219', 'BIN-S004', 'Critical Overflow', 'Active'],
    ['#AL-90218', 'BIN-E002', 'Critical Overflow', 'Active'],
    ['#AL-90217', 'BIN-0812', 'Critical Overflow', 'Active'],
    ['#AL-90216', 'BIN-W004', 'Critical Overflow', 'Active'],
    ['#AL-90215', 'BIN-0921', '92% Capacity Reached', 'Active'],
    ['#AL-90214', 'BIN-0041', 'Sensor Offline', 'Investigating'],
    ['#AL-90213', 'BIN-S002', 'High Fill Rate', 'Queued'],
    ['#AL-90212', 'BIN-N005', 'Routine Inspection', 'Resolved'],
    ['#AL-90211', 'BIN-C002', 'High Volume Alert', 'Investigating'],
    ['#AL-90210', 'BIN-W005', 'Fill Rate Spike', 'Queued'],
  ];

  await conn.query(
    `INSERT INTO alerts (alert_ref, bin_id, alert_type, status) VALUES ?`,
    [alerts]
  );
  console.log(`✅ Inserted ${alerts.length} alerts`);

  console.log('\n🎉 Database setup complete! Now run: node server.js');
  } finally {
    if (conn) {
      await conn.end().catch(endErr => console.error('Failed to close DB connection:', endErr));
    }
  }
}

main().catch(err => {
  console.error('❌ Setup failed:', err);
  process.exit(1);
});
