/**
 * shared/db.js — Centralised MySQL connection configuration.
 *
 * Both server.js and db_setup.js previously hardcoded the same credentials.
 * Import from here instead so changes only need to happen once.
 */
const mysql = require('mysql2/promise');

const DB_HOST = process.env.DB_HOST || 'localhost';
const DB_USER = process.env.DB_USER || 'root';
const DB_PASS = process.env.DB_PASS || 'SREEbass_12';
const DB_NAME = process.env.DB_NAME || 'wastesegrigation';

/**
 * Create a connection pool bound to the application database.
 */
function createPool() {
    return mysql.createPool({
        host: DB_HOST,
        user: DB_USER,
        password: DB_PASS,
        database: DB_NAME,
        waitForConnections: true,
        connectionLimit: 10,
    });
}

/**
 * Create a raw connection (no database selected).
 * Useful for initial schema bootstrapping in db_setup.js.
 */
function createRawConnection() {
    return mysql.createConnection({ host: DB_HOST, user: DB_USER, password: DB_PASS });
}

module.exports = { DB_HOST, DB_USER, DB_PASS, DB_NAME, createPool, createRawConnection };
