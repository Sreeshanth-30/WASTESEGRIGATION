const request = require('supertest');

// Mock mysql2/promise before requiring server
jest.mock('mysql2/promise', () => {
    const mockPool = {
        query: jest.fn(),
        end: jest.fn(),
    };
    return {
        createPool: jest.fn(() => mockPool),
    };
});

// Mock node-fetch
jest.mock('node-fetch', () => jest.fn());

// Mock twilio
jest.mock('twilio', () => jest.fn(() => null));

// Disable simulation timers
process.env.SIMULATION_ENABLED = 'false';

const { app, pool } = require('../server');

beforeEach(() => {
    jest.clearAllMocks();
});

describe('GET /api/health', () => {
    it('returns ok: true', async () => {
        const res = await request(app).get('/api/health');
        expect(res.status).toBe(200);
        expect(res.body.ok).toBe(true);
        expect(res.body).toHaveProperty('time');
    });
});

describe('GET /api/simulation-status', () => {
    it('returns simulation config', async () => {
        const res = await request(app).get('/api/simulation-status');
        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty('enabled');
        expect(res.body).toHaveProperty('intervalMs');
        expect(res.body).toHaveProperty('note');
    });
});

describe('GET /api/dashboard-stats', () => {
    it('returns bin stats when DB responds', async () => {
        pool.query
            .mockResolvedValueOnce([[{ total: 35 }]])
            .mockResolvedValueOnce([[{ warning: 5 }]])
            .mockResolvedValueOnce([[{ critical: 3 }]])
            .mockResolvedValueOnce([[{ maintenance: 2 }]]);

        const res = await request(app).get('/api/dashboard-stats');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            total: 35,
            warning: 5,
            critical: 3,
            faultySensors: 2,
        });
    });

    it('returns 500 on DB error', async () => {
        pool.query.mockRejectedValueOnce(new Error('DB connection failed'));

        const res = await request(app).get('/api/dashboard-stats');
        expect(res.status).toBe(500);
        expect(res.body).toHaveProperty('error');
    });
});

describe('GET /api/district-data', () => {
    it('returns district averages', async () => {
        const districts = [
            { district: 'North', avg_wet: 40.5, avg_dry: 35.2, avg_fill: 37.8 },
            { district: 'South', avg_wet: 55.0, avg_dry: 42.0, avg_fill: 48.5 },
        ];
        const overall = { avg_wet: 45.0, avg_dry: 38.0 };

        pool.query
            .mockResolvedValueOnce([districts])
            .mockResolvedValueOnce([[overall]]);

        const res = await request(app).get('/api/district-data');
        expect(res.status).toBe(200);
        expect(res.body.districts).toEqual(districts);
        expect(res.body.overall).toEqual(overall);
    });

    it('returns 500 on DB error', async () => {
        pool.query.mockRejectedValueOnce(new Error('DB error'));

        const res = await request(app).get('/api/district-data');
        expect(res.status).toBe(500);
        expect(res.body.error).toBe('DB error');
    });
});

describe('GET /api/bins', () => {
    it('returns all bins ordered', async () => {
        const bins = [
            { bin_id: 'BIN-001', location: 'Park', district: 'North', wet_fill: 80, dry_fill: 50, status: 'Critical', last_updated: '14:30 PM' },
            { bin_id: 'BIN-002', location: 'Mall', district: 'South', wet_fill: 20, dry_fill: 10, status: 'Optimal', last_updated: '14:25 PM' },
        ];
        pool.query.mockResolvedValueOnce([bins]);

        const res = await request(app).get('/api/bins');
        expect(res.status).toBe(200);
        expect(res.body).toEqual(bins);
    });

    it('returns 500 on DB error', async () => {
        pool.query.mockRejectedValueOnce(new Error('query failed'));

        const res = await request(app).get('/api/bins');
        expect(res.status).toBe(500);
    });
});

describe('POST /api/bins', () => {
    it('returns 400 when required fields missing', async () => {
        const res = await request(app)
            .post('/api/bins')
            .send({ bin_id: 'BIN-X' });
        expect(res.status).toBe(400);
        expect(res.body.error).toMatch(/Missing required/);
    });

    it('returns 409 when bin already exists', async () => {
        pool.query.mockResolvedValueOnce([[{ bin_id: 'BIN-X', municipal_number: 'MUN-001' }]]);

        const res = await request(app)
            .post('/api/bins')
            .send({
                bin_id: 'BIN-X',
                location: 'Test',
                district: 'North',
                municipal_number: 'MUN-001',
                municipal_member: 'John',
                municipal_mobile: '+123',
            });
        expect(res.status).toBe(409);
        expect(res.body.error).toMatch(/already exists/);
    });

    it('creates a bin successfully', async () => {
        // Check existence → empty
        pool.query.mockResolvedValueOnce([[]])
            // INSERT bin
            .mockResolvedValueOnce([{ insertId: 1 }])
            // syncAlertsForBin → resolveAlertsForBin
            .mockResolvedValueOnce([{ affectedRows: 0 }])
            // upsertMunicipalContact
            .mockResolvedValueOnce([{ insertId: 1 }]);

        const res = await request(app)
            .post('/api/bins')
            .send({
                bin_id: 'BIN-NEW',
                location: 'New Location',
                district: 'Central',
                wet_fill: 10,
                dry_fill: 5,
                municipal_number: 'MUN-NEW',
                municipal_member: 'Jane',
                municipal_mobile: '+456',
            });
        expect(res.status).toBe(200);
        expect(res.body.ok).toBe(true);
        expect(res.body.bin_id).toBe('BIN-NEW');
    });
});

describe('PUT /api/bins/:binId', () => {
    it('returns 404 when bin not found', async () => {
        pool.query.mockResolvedValueOnce([[undefined]]);

        const res = await request(app)
            .put('/api/bins/BIN-MISSING')
            .send({ wet_fill: 50 });
        expect(res.status).toBe(404);
        expect(res.body.error).toMatch(/not found/i);
    });

    it('updates bin successfully', async () => {
        // getBinById
        pool.query.mockResolvedValueOnce([[{
            bin_id: 'BIN-001', location: 'Park', district: 'North',
            wet_fill: 20, dry_fill: 10, status: 'Operational',
            municipal_number: 'MUN-001', municipal_member: 'J', municipal_mobile: '+1',
        }]])
            // UPDATE bins
            .mockResolvedValueOnce([{ affectedRows: 1 }])
            // syncAlertsForBin → resolveAlertsForBin (status Optimal)
            .mockResolvedValueOnce([{ affectedRows: 0 }])
            // upsertMunicipalContact
            .mockResolvedValueOnce([{ insertId: 1 }]);

        const res = await request(app)
            .put('/api/bins/BIN-001')
            .send({ wet_fill: 5, dry_fill: 5 });
        expect(res.status).toBe(200);
        expect(res.body.ok).toBe(true);
    });
});

describe('POST /api/bins/:binId/dispatch', () => {
    it('returns 404 when bin not found', async () => {
        pool.query.mockResolvedValueOnce([[undefined]]);

        const res = await request(app).post('/api/bins/BIN-MISSING/dispatch');
        expect(res.status).toBe(404);
    });

    it('dispatches (empties) a bin', async () => {
        // getBinById
        pool.query.mockResolvedValueOnce([[{
            bin_id: 'BIN-001', location: 'Park', district: 'North',
            wet_fill: 80, dry_fill: 70, status: 'High Volume',
            municipal_number: 'MUN-001', municipal_member: 'J', municipal_mobile: '+1',
        }]])
            // UPDATE bins
            .mockResolvedValueOnce([{ affectedRows: 1 }])
            // resolveAlertsForBin
            .mockResolvedValueOnce([{ affectedRows: 1 }]);

        const res = await request(app).post('/api/bins/BIN-001/dispatch');
        expect(res.status).toBe(200);
        expect(res.body.ok).toBe(true);
        expect(res.body.wet_after).toBe(0);
        expect(res.body.dry_after).toBe(0);
        expect(res.body.status).toBe('Optimal');
    });
});

describe('GET /api/alerts', () => {
    it('returns alerts with summary', async () => {
        const alerts = [
            { alert_id: 1, alert_ref: '#AL-001', bin_id: 'BIN-001', alert_type: 'Critical Overflow', alert_status: 'Active' },
        ];
        pool.query
            .mockResolvedValueOnce([alerts])
            .mockResolvedValueOnce([[{ active: 3 }]])
            .mockResolvedValueOnce([[{ investigating: 1 }]])
            .mockResolvedValueOnce([[{ resolved: 5 }]]);

        const res = await request(app).get('/api/alerts');
        expect(res.status).toBe(200);
        expect(res.body.alerts).toEqual(alerts);
        expect(res.body.summary).toEqual({ active: 3, investigating: 1, resolved: 5 });
    });

    it('returns 500 on DB error', async () => {
        pool.query.mockRejectedValueOnce(new Error('DB down'));

        const res = await request(app).get('/api/alerts');
        expect(res.status).toBe(500);
    });
});

describe('POST /api/send-alert', () => {
    it('returns 400 when to or message missing', async () => {
        const res = await request(app)
            .post('/api/send-alert')
            .send({ to: '+123' });
        expect(res.status).toBe(400);
        expect(res.body.error).toMatch(/Missing required/);
    });

    it('returns 500 when Twilio is not configured', async () => {
        const res = await request(app)
            .post('/api/send-alert')
            .send({ to: '+123', message: 'Alert!' });
        expect(res.status).toBe(500);
        expect(res.body.error).toMatch(/Twilio not configured/);
    });
});

describe('POST /api/municipal-contacts', () => {
    it('returns 400 when fields missing', async () => {
        const res = await request(app)
            .post('/api/municipal-contacts')
            .send({ area_name: 'Test' });
        expect(res.status).toBe(400);
        expect(res.body.error).toMatch(/Missing required/);
    });

    it('upserts contact successfully', async () => {
        pool.query.mockResolvedValueOnce([{ insertId: 1 }]);

        const res = await request(app)
            .post('/api/municipal-contacts')
            .send({
                area_name: 'North :: Park',
                municipal_number: 'MUN-001',
                contact_name: 'John',
                contact_mobile: '+123',
            });
        expect(res.status).toBe(200);
        expect(res.body.ok).toBe(true);
    });
});

describe('GET /api/iot-readings', () => {
    it('returns IoT readings', async () => {
        const readings = [
            { serial_no: 1, wet_value: 50, dry_value: 30, reading_time: '10:30' },
        ];
        pool.query.mockResolvedValueOnce([readings]);

        const res = await request(app).get('/api/iot-readings');
        expect(res.status).toBe(200);
        expect(res.body.readings).toEqual(readings);
        expect(res.body.count).toBe(1);
    });

    it('returns 500 on DB error', async () => {
        pool.query.mockRejectedValueOnce(new Error('fail'));

        const res = await request(app).get('/api/iot-readings');
        expect(res.status).toBe(500);
    });
});

describe('GET /api/iot-latest', () => {
    it('returns latest reading with aggregates', async () => {
        pool.query
            .mockResolvedValueOnce([[{ serial_no: 5, wet_value: 60, dry_value: 40 }]])
            .mockResolvedValueOnce([[{ total: 100 }]])
            .mockResolvedValueOnce([[{ avg_wet: 45.5, avg_dry: 33.2, max_wet: 90, max_dry: 85 }]]);

        const res = await request(app).get('/api/iot-latest');
        expect(res.status).toBe(200);
        expect(res.body.latest.serial_no).toBe(5);
        expect(res.body.totalReadings).toBe(100);
        expect(res.body.averages.avg_wet).toBe(45.5);
    });

    it('returns 500 on DB error', async () => {
        pool.query.mockRejectedValueOnce(new Error('fail'));

        const res = await request(app).get('/api/iot-latest');
        expect(res.status).toBe(500);
    });
});

describe('GET /api/iot-history', () => {
    it('returns reversed history for charts', async () => {
        const rows = [
            { wet_value: 50, dry_value: 30, time_label: '14:00' },
            { wet_value: 45, dry_value: 28, time_label: '13:45' },
        ];
        pool.query.mockResolvedValueOnce([rows]);

        const res = await request(app).get('/api/iot-history');
        expect(res.status).toBe(200);
        // reversed: oldest first
        expect(res.body[0].time_label).toBe('13:45');
        expect(res.body[1].time_label).toBe('14:00');
    });

    it('returns 500 on DB error', async () => {
        pool.query.mockRejectedValueOnce(new Error('fail'));

        const res = await request(app).get('/api/iot-history');
        expect(res.status).toBe(500);
    });
});

describe('POST /api/simulate-deposit', () => {
    it('returns 404 when no eligible bins', async () => {
        pool.query.mockResolvedValueOnce([[]]);

        const res = await request(app).post('/api/simulate-deposit').send({});
        expect(res.status).toBe(404);
    });

    it('deposits waste into a random bin', async () => {
        const bins = [
            { bin_id: 'BIN-001', location: 'Park', district: 'North', wet_fill: 20, dry_fill: 10, status: 'Operational' },
        ];
        pool.query
            // fetch eligible bins
            .mockResolvedValueOnce([bins])
            // UPDATE bins
            .mockResolvedValueOnce([{ affectedRows: 1 }])
            // syncAlertsForBin → resolveAlertsForBin (status likely Operational/Optimal)
            .mockResolvedValueOnce([{ affectedRows: 0 }])
            // INSERT iot_history
            .mockResolvedValueOnce([{ insertId: 1 }])
            // logSimulationEvent
            .mockResolvedValueOnce([{ insertId: 1 }]);

        const res = await request(app).post('/api/simulate-deposit').send({});
        expect(res.status).toBe(200);
        expect(res.body.ok).toBe(true);
        expect(res.body.bin_id).toBe('BIN-001');
        expect(res.body).toHaveProperty('waste_type');
        expect(res.body).toHaveProperty('amount');
    });
});
