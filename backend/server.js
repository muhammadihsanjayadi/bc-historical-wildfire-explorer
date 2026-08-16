// ============================================================================
// BC HISTORICAL WILDFIRE EXPLORER
// Backend API Server
//
// Purpose:
//   Start the Express backend that will eventually provide wildfire,
//   fire-zone and populated-place data to the React frontend.
//
// Initial functionality:
//   GET /api/health
//
// The health endpoint verifies that:
//   1. Express is running.
//   2. The backend can communicate with PostgreSQL.
//   3. The expected wildfire database is available.
// ============================================================================


// Load environment variables from backend/.env.
require('dotenv').config();


// Import Express and CORS.
const express = require('express');
const cors = require('cors');


// Import the shared PostgreSQL connection pool.
const pool = require('./db');


// ============================================================================
// 1. CREATE THE EXPRESS APPLICATION
// ============================================================================

const app = express();


// Use the port defined in .env.
// Fall back to 3001 if PORT is not provided.
const PORT = Number(process.env.PORT) || 3001;


// ============================================================================
// 2. MIDDLEWARE
// ============================================================================

// Enable Cross-Origin Resource Sharing.
//
// This will allow the future React frontend, which will run on a different
// local development port, to request data from this backend.
app.use(cors());


// Allow Express to automatically parse incoming JSON request bodies.
app.use(express.json());


// ============================================================================
// 3. HEALTH-CHECK ENDPOINT
// ============================================================================
//
// Request:
//
//   GET /api/health
//
// This is intentionally simple and read-only.
//
// It performs a lightweight PostgreSQL query so that a successful response
// proves not only that Express is running, but also that the database
// connection is functioning.
// ============================================================================

app.get('/api/health', async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT
                current_database() AS database_name,
                COUNT(*)::integer AS historical_fire_count
            FROM app.historical_fires;
        `);

        const row = result.rows[0];

        res.status(200).json({
            status: 'ok',
            database: row.database_name,
            historicalFires: row.historical_fire_count
        });
    } catch (error) {
        console.error('Health check failed:', error.message);

        res.status(500).json({
            status: 'error',
            message: 'Database health check failed.'
        });
    }
});


// ============================================================================
// 4. START THE SERVER
// ============================================================================

app.listen(PORT, () => {
    console.log(
        `BC Historical Wildfire Explorer API running on port ${PORT}.`
    );

    console.log(
        `Health check: http://localhost:${PORT}/api/health`
    );
});