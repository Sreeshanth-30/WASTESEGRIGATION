const { clamp, statusFor, generateAlertRef } = require('../utils');

describe('clamp', () => {
    it('returns value when within range', () => {
        expect(clamp(50, 0, 100)).toBe(50);
    });

    it('clamps to min when value is below', () => {
        expect(clamp(-5, 0, 100)).toBe(0);
    });

    it('clamps to max when value is above', () => {
        expect(clamp(150, 0, 100)).toBe(100);
    });

    it('returns min when value equals min', () => {
        expect(clamp(0, 0, 100)).toBe(0);
    });

    it('returns max when value equals max', () => {
        expect(clamp(100, 0, 100)).toBe(100);
    });

    it('works with negative ranges', () => {
        expect(clamp(-50, -100, -10)).toBe(-50);
        expect(clamp(-200, -100, -10)).toBe(-100);
        expect(clamp(0, -100, -10)).toBe(-10);
    });
});

describe('statusFor', () => {
    it('returns Critical when wet >= 90', () => {
        expect(statusFor(90, 0)).toBe('Critical');
        expect(statusFor(95, 50)).toBe('Critical');
    });

    it('returns Critical when dry >= 90', () => {
        expect(statusFor(0, 90)).toBe('Critical');
        expect(statusFor(50, 95)).toBe('Critical');
    });

    it('returns Critical when average >= 88', () => {
        expect(statusFor(88, 88)).toBe('Critical');
        expect(statusFor(86, 90)).toBe('Critical');
    });

    it('returns High Volume when average >= 72', () => {
        expect(statusFor(72, 72)).toBe('High Volume');
        expect(statusFor(75, 70)).toBe('High Volume');
    });

    it('returns High Volume when wet >= 80 (but < 90)', () => {
        expect(statusFor(80, 0)).toBe('High Volume');
        expect(statusFor(85, 10)).toBe('High Volume');
    });

    it('returns High Volume when dry >= 80 (but < 90)', () => {
        expect(statusFor(0, 80)).toBe('High Volume');
        expect(statusFor(10, 85)).toBe('High Volume');
    });

    it('returns Warning when average >= 58', () => {
        expect(statusFor(58, 58)).toBe('Warning');
        expect(statusFor(60, 60)).toBe('Warning');
        expect(statusFor(70, 50)).toBe('Warning');
    });

    it('returns Pickup Soon when average >= 42', () => {
        expect(statusFor(42, 42)).toBe('Pickup Soon');
        expect(statusFor(50, 40)).toBe('Pickup Soon');
    });

    it('returns Optimal when average <= 15', () => {
        expect(statusFor(10, 10)).toBe('Optimal');
        expect(statusFor(0, 0)).toBe('Optimal');
        expect(statusFor(15, 15)).toBe('Optimal');
    });

    it('returns Operational for mid-range values', () => {
        expect(statusFor(20, 20)).toBe('Operational');
        expect(statusFor(30, 30)).toBe('Operational');
        expect(statusFor(35, 35)).toBe('Operational');
    });

    it('handles edge case where avg is exactly on boundary', () => {
        // avg = (16 + 16) / 2 = 16, which is > 15 but < 42 → Operational
        expect(statusFor(16, 16)).toBe('Operational');
    });
});

describe('generateAlertRef', () => {
    it('returns a string starting with #AL-', () => {
        const ref = generateAlertRef();
        expect(ref).toMatch(/^#AL-/);
    });

    it('has correct format: #AL- followed by 8 digits', () => {
        const ref = generateAlertRef();
        expect(ref).toMatch(/^#AL-\d{8}$/);
    });

    it('generates unique refs on successive calls', () => {
        const refs = new Set();
        for (let i = 0; i < 100; i++) {
            refs.add(generateAlertRef());
        }
        // Most should be unique (timestamp + random means occasional collision possible)
        expect(refs.size).toBeGreaterThan(50);
    });
});
