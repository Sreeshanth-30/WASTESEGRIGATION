/**
 * server.js — SmartWaste REST API + IoT Scraper
 *
 * Start: node server.js
 * Port : 3000
 *
 * Endpoints:
 *   GET /api/dashboard-stats
 *   GET /api/district-data
 *   GET /api/bins
 *   GET /api/alerts
 *   GET /api/iot-readings       ← IoT sensor data from iotwebserver.in
 *   GET /api/iot-latest         ← latest single IoT reading
 *   GET /api/iot-history        ← historical IoT data for charts
 */
const express = require('express');
const cors = require('cors');
const mysql = require('mysql2/promise');
const path = require('path');
const fetch = require('node-fetch');
const cheerio = require('cheerio');
const twilio = require('twilio');

const app = express();
const BASE_PORT = Number(process.env.PORT) || 3000;
const MAX_PORT_RETRIES = 10;

// ─────────────────────────── PROCESS-LEVEL ERROR HANDLERS ───────────────────────────
process.on('unhandledRejection', (reason, promise) => {
    console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('uncaughtException', (err) => {
    console.error('Uncaught Exception:', err);
    process.exit(1);
});

const twilioSid = process.env.TWILIO_ACCOUNT_SID || '';
const twilioAuthToken = process.env.TWILIO_AUTH_TOKEN || '';
const twilioFrom = process.env.TWILIO_FROM_NUMBER || '';
const twilioClient = twilioSid && twilioAuthToken ? twilio(twilioSid, twilioAuthToken) : null;

// ─────────────────────────── IOT CONFIG ───────────────────────────
const IOT_URL = 'https://iotwebserver.in/waste.php';
const IOT_POLL_INTERVAL = 15000; // 15 seconds (matches IoT page refresh)

// ─────────────────────────── LIVE BIN SIMULATION CONFIG ───────────────────────────
const SIMULATION_ENABLED = String(process.env.SIMULATION_ENABLED || 'true').toLowerCase() !== 'false';
const SIMULATION_INTERVAL = Math.max(1000, Number(process.env.SIMULATION_INTERVAL_MS) || 1000);

// ─────────────────────────── DB CONFIG ───────────────────────────
const pool = mysql.createPool({
    host: 'localhost',
    user: 'root',
    password: 'SREEbass_12',       // ← Change if needed
    database: 'wastesegrigation',
    waitForConnections: true,
    connectionLimit: 10,
});

app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'login.html'));
});

app.get('/dashboard', (req, res) => {
    res.sendFile(path.join(__dirname, 'smartwaste-neuromorphic.html'));
});

// ─────────────────────────── HEALTH CHECK ───────────────────────────
app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date() }));

// ─────────────────────────── IOT SCRAPER ───────────────────────────
/**
 * Scrapes the IoT website and stores readings in MySQL.
 * The IoT page has a table with columns: Serial No., WET, DRY, time
 */
let lastIoTError = null;
let lastIoTFetch = null;
let iotScraperRunning = false;

async function scrapeIoTData() {
    if (iotScraperRunning) return;
    iotScraperRunning = true;

    try {
        const response = await fetch(IOT_URL, {
            headers: {
                'User-Agent': 'SmartWaste-Dashboard/1.0',
                'Accept': 'text/html',
            },
            timeout: 10000,
        });

        if (!response.ok) {
            throw new Error(`IoT server returned HTTP ${response.status}`);
        }

        const html = await response.text();
        const $ = cheerio.load(html);

        // Parse the data table (id="datatable-buttons")
        const rows = [];
        $('#datatable-buttons tbody tr').each((i, tr) => {
            const cells = $(tr).find('td');
            if (cells.length >= 4) {
                const serialNo = parseInt($(cells[0]).text().trim(), 10);
                const wet = parseInt($(cells[1]).text().trim(), 10) || 0;
                const dry = parseInt($(cells[2]).text().trim(), 10) || 0;
                const time = $(cells[3]).text().trim();

                if (!isNaN(serialNo)) {
                    rows.push({ serialNo, wet, dry, time });
                }
            }
        });

        if (rows.length > 0) {
            let insertedCount = 0;
            for (const row of rows) {
                try {
                    await pool.query(
                        `INSERT INTO iot_readings (serial_no, wet_value, dry_value, reading_time)
                         VALUES (?, ?, ?, ?)
                         ON DUPLICATE KEY UPDATE
                           wet_value = VALUES(wet_value),
                           dry_value = VALUES(dry_value),
                           reading_time = VALUES(reading_time),
                           fetched_at = CURRENT_TIMESTAMP`,
                        [row.serialNo, row.wet, row.dry, row.time]
                    );
                    insertedCount++;
                } catch (rowErr) {
                    console.error(`Failed to upsert IoT reading serial_no=${row.serialNo}:`, rowErr);
                }
            }

            const latest = rows[rows.length - 1];
            try {
                await pool.query(
                    `INSERT INTO iot_history (wet_value, dry_value) VALUES (?, ?)`,
                    [latest.wet, latest.dry]
                );
            } catch (histErr) {
                console.error('Failed to insert IoT history entry:', histErr);
            }

            lastIoTFetch = new Date();
            lastIoTError = null;
            console.log(`📡 IoT: Scraped ${rows.length} readings (${insertedCount} stored) | Latest: WET=${latest.wet}, DRY=${latest.dry}`);
        } else {
            console.log('📡 IoT: No data rows found on page');
        }

    } catch (err) {
        lastIoTError = err.message;
        console.error('❌ IoT scraper error:', err);
    } finally {
        iotScraperRunning = false;
    }
}

// Start IoT polling
setInterval(scrapeIoTData, IOT_POLL_INTERVAL);
// Initial fetch after 2 seconds
setTimeout(scrapeIoTData, 2000);

// ─────────────────────────── LIVE BIN SIMULATION ───────────────────────────
/**
 * Continuously simulates random waste generation and occasional pickups for all bins.
 * This keeps dashboard values changing in near real-time without manual input.
 */
let binSimulationRunning = false;

function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
}

function statusFor(wet, dry) {
    const avg = (wet + dry) / 2;
    if (wet >= 90 || dry >= 90 || avg >= 88) return 'Critical';
    if (avg >= 72 || wet >= 80 || dry >= 80) return 'High Volume';
    if (avg >= 58) return 'Warning';
    if (avg >= 42) return 'Pickup Soon';
    if (avg <= 15) return 'Optimal';
    return 'Operational';
}

function generateAlertRef() {
    return `#AL-${Date.now().toString().slice(-6)}${Math.floor(Math.random() * 90 + 10)}`;
}

async function ensureRuntimeTables() {
    const tables = [
        {
            name: 'iot_readings',
            sql: `CREATE TABLE IF NOT EXISTS iot_readings (
                id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
                serial_no INT UNSIGNED NOT NULL,
                wet_value INT NOT NULL DEFAULT 0,
                dry_value INT NOT NULL DEFAULT 0,
                reading_time VARCHAR(100) NOT NULL,
                fetched_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY unique_serial (serial_no)
            )`
        },
        {
            name: 'iot_history',
            sql: `CREATE TABLE IF NOT EXISTS iot_history (
                id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
                wet_value INT NOT NULL DEFAULT 0,
                dry_value INT NOT NULL DEFAULT 0,
                recorded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
            )`
        },
        {
            name: 'municipal_contacts',
            sql: `CREATE TABLE IF NOT EXISTS municipal_contacts (
                contact_id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
                area_name VARCHAR(180) NOT NULL UNIQUE,
                municipal_number VARCHAR(30) NOT NULL,
                contact_name VARCHAR(120) NOT NULL,
                contact_mobile VARCHAR(30) NOT NULL,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )`
        },
        {
            name: 'simulation_events',
            sql: `CREATE TABLE IF NOT EXISTS simulation_events (
                event_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
                bin_id VARCHAR(20) NOT NULL,
                location VARCHAR(120) NOT NULL,
                district VARCHAR(30) NOT NULL,
                wet_fill TINYINT UNSIGNED NOT NULL,
                dry_fill TINYINT UNSIGNED NOT NULL,
                status VARCHAR(30) NOT NULL,
                alert_ref VARCHAR(20) NULL,
                alert_type VARCHAR(80) NULL,
                alert_status VARCHAR(20) NULL,
                source ENUM('background','manual') NOT NULL DEFAULT 'background',
                event_time TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_sim_bin_time (bin_id, event_time),
                INDEX idx_sim_source_time (source, event_time)
            )`
        }
    ];

    for (const table of tables) {
        try {
            await pool.query(table.sql);
        } catch (err) {
            console.error(`Failed to create table '${table.name}':`, err);
            throw err;
        }
    }
}

async function upsertMunicipalContact({ areaName, municipalNumber, contactName, contactMobile }) {
    if (!areaName || !municipalNumber || !contactName || !contactMobile) return;
    try {
        await pool.query(
            `INSERT INTO municipal_contacts (area_name, municipal_number, contact_name, contact_mobile)
             VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
                 municipal_number = VALUES(municipal_number),
                 contact_name = VALUES(contact_name),
                 contact_mobile = VALUES(contact_mobile),
                 updated_at = CURRENT_TIMESTAMP`,
            [areaName, municipalNumber, contactName, contactMobile]
        );
    } catch (err) {
        console.error(`Failed to upsert municipal contact for '${areaName}':`, err);
    }
}

async function logSimulationEvent(event) {
    try {
        await pool.query(
            `INSERT INTO simulation_events (bin_id, location, district, wet_fill, dry_fill, status, alert_ref, alert_type, alert_status, source)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                event.bin_id,
                event.location,
                event.district,
                Number(event.wet_fill) || 0,
                Number(event.dry_fill) || 0,
                event.status || 'Operational',
                event.alert_ref || null,
                event.alert_type || null,
                event.alert_status || null,
                event.source || 'background'
            ]
        );
    } catch (err) {
        console.error(`Failed to log simulation event for bin '${event.bin_id}':`, err);
    }
}

async function resolveAlertsForBin(binId) {
    try {
        await pool.query(
            `UPDATE alerts
             SET status = 'Resolved'
             WHERE bin_id = ? AND status <> 'Resolved'`,
            [binId]
        );
    } catch (err) {
        console.error(`Failed to resolve alerts for bin '${binId}':`, err);
    }
}

async function syncMunicipalContactsFromBins() {
    let rows;
    try {
        [rows] = await pool.query(
            `SELECT location, district, municipal_number, municipal_member, municipal_mobile FROM bins`
        );
    } catch (err) {
        console.error('Failed to fetch bins for municipal contact sync:', err);
        return;
    }
    for (const row of rows) {
        await upsertMunicipalContact({
            areaName: `${row.district} :: ${row.location}`,
            municipalNumber: row.municipal_number,
            contactName: row.municipal_member,
            contactMobile: row.municipal_mobile,
        });
    }
}

async function ensureAlertForBin(bin, nextStatus) {
    try {
        const activeStatuses = ['Critical', 'High Volume', 'Warning', 'Pickup Soon'];
        if (!activeStatuses.includes(nextStatus)) {
            await resolveAlertsForBin(bin.bin_id);
            return { alert_status: 'Resolved' };
        }

        const [openAlerts] = await pool.query(
            `SELECT alert_id FROM alerts
             WHERE bin_id = ? AND status IN ('Active', 'Investigating', 'Queued')
             ORDER BY created_at DESC
             LIMIT 1`,
            [bin.bin_id]
        );

        if (openAlerts.length) return { alert_status: 'Open' };

        const alertTypeMap = {
            Critical: 'Critical Overflow',
            'High Volume': 'High Volume Alert',
            Warning: 'Fill Rate Spike',
            'Pickup Soon': 'Pickup Soon Notice',
        };

        const alertRef = generateAlertRef();
        const alertType = alertTypeMap[nextStatus] || 'Fill Rate Spike';

        await pool.query(
            `INSERT INTO alerts (alert_ref, bin_id, alert_type, status)
             VALUES (?, ?, ?, 'Active')`,
            [alertRef, bin.bin_id, alertType]
        );

        return { alert_ref: alertRef, alert_type: alertType, alert_status: 'Active' };
    } catch (err) {
        console.error(`Failed to ensure alert for bin '${bin.bin_id}':`, err);
        return { alert_status: 'Error' };
    }
}

async function syncAlertsForBin(bin, nextStatus) {
    return ensureAlertForBin(bin, nextStatus);
}

async function getBinById(binId) {
    try {
        const [[bin]] = await pool.query(
            `SELECT bin_id, location, district, wet_fill, dry_fill, status,
                    municipal_number, municipal_member, municipal_mobile
             FROM bins
             WHERE bin_id = ?
             LIMIT 1`,
            [binId]
        );
        return bin || null;
    } catch (err) {
        console.error(`Failed to fetch bin '${binId}':`, err);
        throw err;
    }
}

async function runBinSimulationTick() {
    if (!SIMULATION_ENABLED || binSimulationRunning) return;
    binSimulationRunning = true;
    try {
        const [bins] = await pool.query(
            `SELECT bin_id, location, district, wet_fill, dry_fill, status FROM bins ORDER BY bin_id`
        );

        if (!bins.length) return;

        let sumWet = 0;
        let sumDry = 0;

        for (const b of bins) {
            try {
                const pickupChance = Math.random() < 0.12;
                const wetNow = Number(b.wet_fill) || 0;
                const dryNow = Number(b.dry_fill) || 0;

                let wetNext;
                let dryNext;
                if (pickupChance) {
                    wetNext = clamp(wetNow - (18 + Math.floor(Math.random() * 35)), 0, 100);
                    dryNext = clamp(dryNow - (18 + Math.floor(Math.random() * 35)), 0, 100);
                } else {
                    wetNext = clamp(wetNow + Math.floor(Math.random() * 9), 0, 100);
                    dryNext = clamp(dryNow + Math.floor(Math.random() * 9), 0, 100);
                }

                const nextStatus = Math.random() < 0.03 ? 'Maintenance' : statusFor(wetNext, dryNext);
                await pool.query(
                    `UPDATE bins
                     SET wet_fill = ?, dry_fill = ?, status = ?, last_updated = CURRENT_TIMESTAMP
                     WHERE bin_id = ?`,
                    [wetNext, dryNext, nextStatus, b.bin_id]
                );

                const alertMeta = await syncAlertsForBin({ bin_id: b.bin_id }, nextStatus);

                await logSimulationEvent({
                    bin_id: b.bin_id,
                    location: b.location,
                    district: b.district,
                    wet_fill: wetNext,
                    dry_fill: dryNext,
                    status: nextStatus,
                    alert_ref: alertMeta?.alert_ref || null,
                    alert_type: alertMeta?.alert_type || null,
                    alert_status: alertMeta?.alert_status || null,
                    source: 'background',
                });

                sumWet += wetNext;
                sumDry += dryNext;
            } catch (binErr) {
                console.error(`Bin simulation failed for '${b.bin_id}':`, binErr);
            }
        }

        const avgWet = Math.round(sumWet / bins.length);
        const avgDry = Math.round(sumDry / bins.length);
        try {
            await pool.query(
                `INSERT INTO iot_history (wet_value, dry_value) VALUES (?, ?)`,
                [avgWet, avgDry]
            );
        } catch (histErr) {
            console.error('Failed to insert simulation IoT history:', histErr);
        }
    } catch (err) {
        console.error('❌ Bin simulation error:', err);
    } finally {
        binSimulationRunning = false;
    }
}

if (SIMULATION_ENABLED) {
    setInterval(runBinSimulationTick, SIMULATION_INTERVAL);
    setTimeout(runBinSimulationTick, 3500);
}

// ─────────────────────────── IOT API ENDPOINTS ───────────────────────────
/**
 * Returns all IoT readings stored in the database.
 */
app.get('/api/iot-readings', async (req, res) => {
    try {
        const [rows] = await pool.query(
            `SELECT serial_no, wet_value, dry_value, reading_time,
                    DATE_FORMAT(fetched_at, '%h:%i:%s %p • %d/%m') AS fetched_at
             FROM iot_readings
             ORDER BY serial_no DESC`
        );
        res.json({
            readings: rows,
            source: IOT_URL,
            lastFetch: lastIoTFetch,
            lastError: lastIoTError,
            count: rows.length,
        });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * Returns only the latest IoT reading.
 */
app.get('/api/iot-latest', async (req, res) => {
    try {
        const [[latest]] = await pool.query(
            `SELECT serial_no, wet_value, dry_value, reading_time,
                    DATE_FORMAT(fetched_at, '%h:%i:%s %p • %d/%m') AS fetched_at
             FROM iot_readings
             ORDER BY serial_no DESC
             LIMIT 1`
        );

        // Get total readings count
        const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM iot_readings`);

        // Average values
        const [[avgs]] = await pool.query(
            `SELECT ROUND(AVG(wet_value), 1) AS avg_wet,
                    ROUND(AVG(dry_value), 1) AS avg_dry,
                    MAX(wet_value) AS max_wet,
                    MAX(dry_value) AS max_dry
             FROM iot_readings`
        );

        res.json({
            latest: latest || null,
            totalReadings: total,
            averages: avgs,
            source: IOT_URL,
            lastFetch: lastIoTFetch,
            lastError: lastIoTError,
            status: lastIoTError ? 'error' : 'connected',
        });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/iot-diagnostics', async (req, res) => {
    try {
        const startedAt = new Date();
        let siteReachable = false;
        let parserOk = false;
        let rowCount = 0;
        let fetchStatus = null;
        let error = null;

        try {
            const response = await fetch(IOT_URL, {
                headers: {
                    'User-Agent': 'SmartWaste-Dashboard/1.0',
                    'Accept': 'text/html',
                },
                timeout: 10000,
            });
            fetchStatus = response.status;
            siteReachable = response.ok;

            if (response.ok) {
                const html = await response.text();
                const $ = cheerio.load(html);
                rowCount = $('#datatable-buttons tbody tr').length;
                parserOk = rowCount >= 0;
            }
        } catch (innerErr) {
            error = innerErr.message;
        }

        const [[dbStats]] = await pool.query(
            `SELECT COUNT(*) AS reading_count, MAX(fetched_at) AS last_fetch FROM iot_readings`
        );

        res.json({
            ok: true,
            checkedAt: startedAt,
            iotUrl: IOT_URL,
            siteReachable,
            parserOk,
            rowCount,
            fetchStatus,
            dbReadingCount: Number(dbStats?.reading_count) || 0,
            dbLastFetch: dbStats?.last_fetch || null,
            scraperLastFetch: lastIoTFetch,
            scraperLastError: lastIoTError,
            error,
        });
    } catch (err) {
        res.status(500).json({ ok: false, error: err.message });
    }
});

/**
 * Returns IoT history for trend charts (last 50 entries).
 */
app.get('/api/iot-history', async (req, res) => {
    try {
        const [rows] = await pool.query(
            `SELECT wet_value, dry_value,
                    DATE_FORMAT(recorded_at, '%H:%i') AS time_label
             FROM iot_history
             ORDER BY recorded_at DESC
             LIMIT 50`
        );
        res.json(rows.reverse()); // Oldest first for charts
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
});

// ─────────────────────────── DASHBOARD STATS ───────────────────────────
/**
 * Returns headline numbers for the 4 stat cards.
 */
app.get('/api/dashboard-stats', async (req, res) => {
    try {
        const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM bins`);
        const [[{ warning }]] = await pool.query(`SELECT COUNT(*) AS warning FROM bins WHERE status = 'Warning'`);
        const [[{ critical }]] = await pool.query(`SELECT COUNT(*) AS critical FROM bins WHERE status = 'Critical'`);
        const [[{ maintenance }]] = await pool.query(`SELECT COUNT(*) AS maintenance FROM bins WHERE status = 'Maintenance'`);
        res.json({ total, warning, critical, faultySensors: maintenance });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
});

// ─────────────────────────── DISTRICT DATA ───────────────────────────
/**
 * Returns average wet+dry fill per district for the bar chart.
 */
app.get('/api/district-data', async (req, res) => {
    try {
        const [rows] = await pool.query(`
      SELECT district,
             ROUND(AVG(wet_fill), 1) AS avg_wet,
             ROUND(AVG(dry_fill), 1) AS avg_dry,
             ROUND(AVG((wet_fill + dry_fill) / 2), 1) AS avg_fill
      FROM bins
      GROUP BY district
      ORDER BY FIELD(district,'North','South','East','West','Central')
    `);
        // Also compute global wet/dry ratio for the donut chart
        const [[overall]] = await pool.query(`
      SELECT ROUND(AVG(wet_fill), 1) AS avg_wet,
             ROUND(AVG(dry_fill), 1) AS avg_dry
      FROM bins
    `);
        res.json({ districts: rows, overall });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
});

// ─────────────────────────── BINS ───────────────────────────
/**
 * Returns all bins ordered by criticality (Critical first).
 */
app.get('/api/bins', async (req, res) => {
    try {
        const [rows] = await pool.query(`
      SELECT bin_id, location, district, wet_fill, dry_fill, status,
          municipal_number, municipal_member, municipal_mobile,
             DATE_FORMAT(last_updated, '%H:%i %p') AS last_updated
      FROM bins
      ORDER BY
        FIELD(status,'Critical','High Volume','Warning','Pickup Soon','Operational','Optimal','Maintenance'),
        bin_id
    `);
        res.json(rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/bins', async (req, res) => {
    try {
        const {
            bin_id,
            location,
            district,
            wet_fill = 0,
            dry_fill = 0,
            status,
            municipal_number,
            municipal_member,
            municipal_mobile,
        } = req.body || {};

        if (!bin_id || !location || !district || !municipal_number || !municipal_member || !municipal_mobile) {
            return res.status(400).json({ ok: false, error: 'Missing required bin fields' });
        }

        const [existing] = await pool.query(
            `SELECT bin_id, municipal_number FROM bins WHERE bin_id = ? OR municipal_number = ? LIMIT 1`,
            [bin_id, municipal_number]
        );
        if (existing.length) {
            return res.status(409).json({ ok: false, error: 'Bin ID or municipal number already exists' });
        }

        const nextStatus = status || statusFor(Number(wet_fill) || 0, Number(dry_fill) || 0);

        await pool.query(
            `INSERT INTO bins (bin_id, location, district, wet_fill, dry_fill, status, municipal_number, municipal_member, municipal_mobile)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [bin_id, location, district, Number(wet_fill) || 0, Number(dry_fill) || 0, nextStatus, municipal_number, municipal_member, municipal_mobile]
        );

        await syncAlertsForBin({ bin_id }, nextStatus);
        await upsertMunicipalContact({
            areaName: `${district} :: ${location}`,
            municipalNumber: municipal_number,
            contactName: municipal_member,
            contactMobile: municipal_mobile,
        });

        res.json({ ok: true, bin_id, status: nextStatus });
    } catch (err) {
        console.error('❌ create-bin error:', err.message);
        res.status(500).json({ ok: false, error: err.message });
    }
});

app.put('/api/bins/:binId', async (req, res) => {
    try {
        const { binId } = req.params;
        const current = await getBinById(binId);
        if (!current) {
            return res.status(404).json({ ok: false, error: 'Bin not found' });
        }

        const body = req.body || {};
        const municipalNumber = body.municipal_number ?? current.municipal_number;
        const municipalMember = body.municipal_member ?? current.municipal_member;
        const municipalMobile = body.municipal_mobile ?? current.municipal_mobile;
        const location = body.location ?? current.location;
        const district = body.district ?? current.district;
        const wetFill = body.wet_fill !== undefined ? Number(body.wet_fill) : Number(current.wet_fill) || 0;
        const dryFill = body.dry_fill !== undefined ? Number(body.dry_fill) : Number(current.dry_fill) || 0;
        const nextStatus = body.status || ((body.wet_fill !== undefined || body.dry_fill !== undefined) ? statusFor(wetFill, dryFill) : current.status);

        if (municipalNumber !== current.municipal_number) {
            const [duplicate] = await pool.query(
                `SELECT bin_id FROM bins WHERE municipal_number = ? AND bin_id <> ? LIMIT 1`,
                [municipalNumber, binId]
            );
            if (duplicate.length) {
                return res.status(409).json({ ok: false, error: 'Municipal number must be unique' });
            }
        }

        await pool.query(
            `UPDATE bins
             SET location = ?, district = ?, wet_fill = ?, dry_fill = ?, status = ?,
                 municipal_number = ?, municipal_member = ?, municipal_mobile = ?, last_updated = CURRENT_TIMESTAMP
             WHERE bin_id = ?`,
            [location, district, wetFill, dryFill, nextStatus, municipalNumber, municipalMember, municipalMobile, binId]
        );

        await syncAlertsForBin({ bin_id: binId }, nextStatus);
        await upsertMunicipalContact({
            areaName: `${district} :: ${location}`,
            municipalNumber,
            contactName: municipalMember,
            contactMobile: municipalMobile,
        });

        res.json({ ok: true, bin_id: binId, status: nextStatus });
    } catch (err) {
        console.error('❌ update-bin error:', err.message);
        res.status(500).json({ ok: false, error: err.message });
    }
});

app.post('/api/bins/:binId/dispatch', async (req, res) => {
    try {
        const { binId } = req.params;
        const current = await getBinById(binId);
        if (!current) {
            return res.status(404).json({ ok: false, error: 'Bin not found' });
        }

        const wetNext = 0;
        const dryNext = 0;
        const nextStatus = 'Optimal';

        await pool.query(
            `UPDATE bins
             SET wet_fill = ?, dry_fill = ?, status = ?, last_updated = CURRENT_TIMESTAMP
             WHERE bin_id = ?`,
            [wetNext, dryNext, nextStatus, binId]
        );

        await resolveAlertsForBin(binId);

        res.json({
            ok: true,
            bin_id: binId,
            location: current.location,
            district: current.district,
            wet_after: wetNext,
            dry_after: dryNext,
            status: nextStatus,
            timestamp: new Date().toISOString(),
        });
    } catch (err) {
        console.error('❌ dispatch-bin error:', err.message);
        res.status(500).json({ ok: false, error: err.message });
    }
});

// ─────────────────────────── ALERTS ───────────────────────────
/**
 * Returns all alerts joined with bin location.
 */
app.get('/api/alerts', async (req, res) => {
    try {
        const [rows] = await pool.query(`
      SELECT a.alert_id, a.alert_ref, a.bin_id, a.alert_type, a.status AS alert_status,
             DATE_FORMAT(a.created_at, '%h:%i %p • %d/%m') AS created_at,
                         b.location, b.district, b.municipal_number, b.municipal_member, b.municipal_mobile
      FROM alerts a
      JOIN bins b ON a.bin_id = b.bin_id
      ORDER BY FIELD(a.status,'Active','Investigating','Queued','Resolved'),
               a.created_at DESC
    `);
        // Summary counts
        const [[{ active }]] = await pool.query(`SELECT COUNT(*) AS active FROM alerts WHERE status='Active'`);
        const [[{ investigating }]] = await pool.query(`SELECT COUNT(*) AS investigating FROM alerts WHERE status='Investigating'`);
        const [[{ resolved }]] = await pool.query(`SELECT COUNT(*) AS resolved FROM alerts WHERE status='Resolved'`);
        res.json({ alerts: rows, summary: { active, investigating, resolved } });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
});

// ─────────────────────────── MUNICIPAL SMS ALERT ───────────────────────────
/**
 * Sends SMS alerts via Twilio.
 * Env required:
 *   TWILIO_ACCOUNT_SID
 *   TWILIO_AUTH_TOKEN
 *   TWILIO_FROM_NUMBER
 */
app.post('/api/send-alert', async (req, res) => {
    try {
        const { to, message, alertRef, binId, district } = req.body || {};

        if (!to || !message) {
            return res.status(400).json({ ok: false, error: 'Missing required fields: to, message' });
        }

        if (!twilioClient || !twilioFrom) {
            return res.status(500).json({
                ok: false,
                error: 'Twilio not configured. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER.'
            });
        }

        const sms = await twilioClient.messages.create({
            to,
            from: twilioFrom,
            body: message,
        });

        console.log(`📨 SMS sent: SID=${sms.sid}, to=${to}, alert=${alertRef || 'n/a'}, bin=${binId || 'n/a'}, district=${district || 'n/a'}`);
        res.json({ ok: true, sid: sms.sid, status: sms.status || 'queued' });
    } catch (err) {
        console.error('❌ Twilio send-alert error:', err.message);
        res.status(500).json({ ok: false, error: err.message });
    }
});

app.post('/api/municipal-contacts', async (req, res) => {
    try {
        const { area_name, municipal_number, contact_name, contact_mobile } = req.body || {};
        if (!area_name || !municipal_number || !contact_name || !contact_mobile) {
            return res.status(400).json({ ok: false, error: 'Missing required fields' });
        }

        await upsertMunicipalContact({
            areaName: area_name,
            municipalNumber: municipal_number,
            contactName: contact_name,
            contactMobile: contact_mobile,
        });

        res.json({ ok: true });
    } catch (err) {
        console.error('❌ municipal-contacts error:', err.message);
        res.status(500).json({ ok: false, error: err.message });
    }
});

// ─────────────────────────── WASTE DEPOSIT SIMULATION API ───────────────────────────

/**
 * POST /api/simulate-deposit
 * Randomly picks a non-Maintenance bin and deposits a random amount of wet or dry waste.
 * Returns the bin that was updated + what was deposited.
 */
app.post('/api/simulate-deposit', async (req, res) => {
    try {
        // Optional: caller can specify binId and/or type
        const { binId: reqBinId, type: reqType } = req.body || {};

        // Fetch all eligible bins
        const [bins] = await pool.query(
            `SELECT bin_id, location, district, wet_fill, dry_fill, status FROM bins WHERE status != 'Maintenance'`
        );
        if (!bins.length) return res.status(404).json({ ok: false, error: 'No eligible bins' });

        let bin;
        if (reqBinId) {
            bin = bins.find(b => b.bin_id === reqBinId);
            if (!bin) {
                return res.status(404).json({ ok: false, error: `Bin '${reqBinId}' not found or is in Maintenance` });
            }
        } else {
            bin = bins[Math.floor(Math.random() * bins.length)];
        }

        // Pick waste type: wet or dry randomly
        const wasteType = reqType === 'wet' ? 'wet' : reqType === 'dry' ? 'dry' : Math.random() < 0.5 ? 'wet' : 'dry';

        // Generate deposit amount (3–18 units)
        const amount = 3 + Math.floor(Math.random() * 16);

        const wetNow = Number(bin.wet_fill) || 0;
        const dryNow = Number(bin.dry_fill) || 0;

        const wetNext = wasteType === 'wet' ? Math.min(100, wetNow + amount) : wetNow;
        const dryNext = wasteType === 'dry' ? Math.min(100, dryNow + amount) : dryNow;

        const nextStatus = statusFor(wetNext, dryNext);

        await pool.query(
            `UPDATE bins SET wet_fill = ?, dry_fill = ?, status = ?, last_updated = CURRENT_TIMESTAMP WHERE bin_id = ?`,
            [wetNext, dryNext, nextStatus, bin.bin_id]
        );

        const alertMeta = await syncAlertsForBin({ bin_id: bin.bin_id }, nextStatus);

        // Also record in iot_history for trend chart
        await pool.query(
            `INSERT INTO iot_history (wet_value, dry_value) VALUES (?, ?)`,
            [wetNext, dryNext]
        );

        await logSimulationEvent({
            bin_id: bin.bin_id,
            location: bin.location,
            district: bin.district,
            wet_fill: wetNext,
            dry_fill: dryNext,
            status: nextStatus,
            alert_ref: alertMeta?.alert_ref || null,
            alert_type: alertMeta?.alert_type || null,
            alert_status: alertMeta?.alert_status || null,
            source: 'manual',
        });

        console.log(`🗑  Deposit: ${wasteType.toUpperCase()} +${amount}% → ${bin.bin_id} (${bin.location}) [${bin.district}] | wet=${wetNext} dry=${dryNext} status=${nextStatus}`);

        res.json({
            ok: true,
            bin_id: bin.bin_id,
            location: bin.location,
            district: bin.district,
            waste_type: wasteType,
            amount,
            wet_before: wetNow,
            dry_before: dryNow,
            wet_after: wetNext,
            dry_after: dryNext,
            status: nextStatus,
            timestamp: new Date().toISOString()
        });
    } catch (err) {
        console.error('❌ simulate-deposit error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

/**
 * GET /api/simulation-status
 * Returns current simulation config.
 */
app.get('/api/simulation-status', (req, res) => {
    res.json({
        enabled: SIMULATION_ENABLED,
        intervalMs: SIMULATION_INTERVAL,
        note: 'Server-side background bin simulation status'
    });
});

// ─────────────────────────── GLOBAL EXPRESS ERROR HANDLER ───────────────────────────
app.use((err, _req, res, _next) => {
    console.error('Unhandled Express error:', err);
    if (!res.headersSent) {
        res.status(500).json({ ok: false, error: 'Internal server error' });
    }
});

// ─────────────────────────── START ───────────────────────────
function startServer(port, attempt = 0) {
    if (attempt >= MAX_PORT_RETRIES) {
        console.error(`Failed to find an available port after ${MAX_PORT_RETRIES} attempts (tried ${BASE_PORT}–${port - 1})`);
        process.exit(1);
    }

    const server = app.listen(port, () => {
        console.log(`\n🚀 SmartWaste API running → http://localhost:${port}`);
        console.log('   Endpoints:');
        console.log(`   GET http://localhost:${port}/api/health`);
        console.log(`   GET http://localhost:${port}/api/dashboard-stats`);
        console.log(`   GET http://localhost:${port}/api/district-data`);
        console.log(`   GET http://localhost:${port}/api/bins`);
        console.log(`   GET http://localhost:${port}/api/alerts`);
        console.log(`   GET http://localhost:${port}/api/iot-readings`);
        console.log(`   GET http://localhost:${port}/api/iot-latest`);
        console.log(`   GET http://localhost:${port}/api/iot-history`);
        console.log(`\n📡 IoT Scraper: Polling ${IOT_URL} every ${IOT_POLL_INTERVAL / 1000}s`);
        console.log(`🎲 Bin Simulation: ${SIMULATION_ENABLED ? `Enabled (${SIMULATION_INTERVAL}ms)` : 'Disabled'}`);
    });

    server.on('error', (err) => {
        if (err && err.code === 'EADDRINUSE') {
            const nextPort = port + 1;
            console.warn(`⚠ Port ${port} is already in use. Trying ${nextPort}...`);
            startServer(nextPort, attempt + 1);
            return;
        }
        console.error('❌ Failed to start SmartWaste API:', err);
        process.exit(1);
    });
}

ensureRuntimeTables()
    .then(() => syncMunicipalContactsFromBins())
    .then(() => startServer(BASE_PORT))
    .catch((err) => {
        console.error('❌ Failed to prepare runtime tables:', err);
        process.exit(1);
    });
