// ============================================================================
// BC HISTORICAL WILDFIRE EXPLORER
// Database Connection
//
// This module creates a reusable PostgreSQL connection pool for the backend.
//
// Database credentials are NOT written directly into this file.
// They are loaded from backend/.env through dotenv.
//
// The real .env file is excluded from Git.
// backend/.env.example documents the required environment variables.
// ============================================================================

// Load values from the local .env file into process.env.
require('dotenv').config();


// Import the PostgreSQL connection-pool class from node-postgres.
const { Pool } = require('pg');

// ============================================================================
// 1. VALIDATE REQUIRED DATABASE SETTINGS
// ============================================================================
//
// Failing immediately with a clear message is preferable to attempting a
// database connection with missing configuration and receiving a less useful
// connection error later.
// ============================================================================
const requiredDatabaseVariables = [
    'DB_HOST',
    'DB_PORT',
    'DB_NAME',
    'DB_USER',
    'DB_PASSWORD'
];

for (const variableName of requiredDatabaseVariables) {
    if (!process.env[variableName]) {
        throw new Error(
            `Missing required environment variable: ${variableName}`
        );
    }
}

// ============================================================================
// 2. DETERMINE WHETHER SSL/TLS IS REQUIRED
// ============================================================================
//
// Local PostgreSQL does not require SSL in the current development setup.
//
// The hosted Neon database requires an encrypted connection. Setting
// DB_SSL=true in the hosted backend environment enables SSL without changing
// the local development configuration.
// ============================================================================
const useSsl =
    String(process.env.DB_SSL || '').toLowerCase() === 'true';

// ============================================================================
// 3. CREATE THE POSTGRESQL CONNECTION POOL
// ============================================================================
//
// A connection pool manages reusable PostgreSQL connections for the backend.
//
// Every API route that needs database data will eventually use this same pool
// rather than creating a completely new database connection for every request.
// ============================================================================
const pool = new Pool({
    host: process.env.DB_HOST,

    // Environment variables are strings, so explicitly convert the port
    // number before passing it to node-postgres.
    port: Number(process.env.DB_PORT),

    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    ssl: useSsl
});

// ============================================================================
// 4. HANDLE UNEXPECTED IDLE CONNECTION ERRORS
// ============================================================================
//
// If a pooled PostgreSQL connection encounters an unexpected error while it is
// sitting idle, log the error so the failure is visible during development.
//
// Do not log database credentials or the contents of process.env.
// ============================================================================
pool.on('error', (error) => {
    console.error('Unexpected PostgreSQL pool error:', error);
});

// ============================================================================
// 5. EXPORT THE POOL
// ============================================================================
//
// Other backend files will be able to use:
//
//     const pool = require('./db');
//
// and then execute database queries through this shared connection pool.
// ============================================================================

module.exports = pool;