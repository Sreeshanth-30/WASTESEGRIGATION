/**
 * shared/bin-status.js — Bin-level utility functions.
 *
 * statusFor(), clamp(), and generateAlertRef() were defined inline in
 * server.js.  Extracting them makes the logic reusable and testable.
 */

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

module.exports = { clamp, statusFor, generateAlertRef };
