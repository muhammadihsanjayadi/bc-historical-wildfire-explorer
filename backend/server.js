// ============================================================================
// BC HISTORICAL WILDFIRE EXPLORER
// Backend API Server
//
// Purpose:
//   Start the Express backend that provides wildfire and related spatial data
//   from PostgreSQL/PostGIS to the React frontend.
//
// Current API routes:
//
//   GET /api/health
//       Confirms that Express and PostgreSQL are working.
//
//   GET /api/fires
//       Provides historical wildfire records with filtering, sorting and
//       pagination.
//
//   GET /api/fire-zones
//       Provides the 32 BC fire zones for frontend controls.
//
//   GET /api/populated-places
//       Provides searchable BC populated places.
//
//   GET /api/populated-places/nearest
//       Finds populated places nearest to supplied coordinates.
//
//   GET /api/fire-map
//       Provides historical wildfire polygons as map-ready GeoJSON.
//
//   GET /api/fire-points
//       Provides the complete matching historical wildfire record as
//       lightweight representative point GeoJSON.
// ============================================================================


// Load environment variables from backend/.env.
require('dotenv').config();


// Import Express and CORS.
const express = require('express');
const cors = require('cors');


// Import the shared PostgreSQL connection pool.
const pool = require('./db');


// Import API route modules.
const firesRouter = require('./routes/fires');
const fireZonesRouter = require('./routes/fire-zones');
const populatedPlacesRouter = require('./routes/populated-places');
const fireMapRouter = require('./routes/fire-map');
const firePointsRouter = require('./routes/fire-points');


// ============================================================================
// 1. CREATE THE EXPRESS APPLICATION
// ============================================================================

const app = express();


// Use the port defined in .env.
//
// Fall back to port 3001 if PORT is not provided.
const PORT = Number(process.env.PORT) || 3001;


// ============================================================================
// 2. MIDDLEWARE
// ============================================================================


// Enable Cross-Origin Resource Sharing.
//
// During development, the React frontend and Express backend will run on
// different local ports.
//
// CORS allows the frontend to send requests to this backend.
app.use(cors());


// Allow Express to automatically parse incoming JSON request bodies.
app.use(express.json());


// ============================================================================
// 3. API ROUTES
// ============================================================================


// ---------------------------------------------------------------------------
// Historical wildfire routes
// ---------------------------------------------------------------------------
//
// Router:
//
//   backend/routes/fires.js
//
// Mounted at:
//
//   /api/fires
//
// Therefore:
//
//   router.get('/')
//
// inside fires.js becomes:
//
//   GET /api/fires
// ---------------------------------------------------------------------------

app.use('/api/fires', firesRouter);


// ---------------------------------------------------------------------------
// Fire-zone routes
// ---------------------------------------------------------------------------
//
// Router:
//
//   backend/routes/fire-zones.js
//
// Mounted at:
//
//   /api/fire-zones
//
// Therefore:
//
//   router.get('/')
//
// inside fire-zones.js becomes:
//
//   GET /api/fire-zones
// ---------------------------------------------------------------------------

app.use('/api/fire-zones', fireZonesRouter);


// ---------------------------------------------------------------------------
// Populated-place routes
// ---------------------------------------------------------------------------
//
// Router:
//
//   backend/routes/populated-places.js
//
// Mounted at:
//
//   /api/populated-places
//
// Therefore:
//
//   router.get('/')
//
// becomes:
//
//   GET /api/populated-places
//
//
// and:
//
//   router.get('/nearest')
//
// becomes:
//
//   GET /api/populated-places/nearest
// ---------------------------------------------------------------------------

app.use('/api/populated-places', populatedPlacesRouter);


// ---------------------------------------------------------------------------
// Wildfire polygon map routes
// ---------------------------------------------------------------------------
//
// Router:
//
//   backend/routes/fire-map.js
//
// Mounted at:
//
//   /api/fire-map
//
// Therefore:
//
//   router.get('/')
//
// inside fire-map.js becomes:
//
//   GET /api/fire-map
//
// This endpoint returns actual wildfire polygon geometry.
//
// It is viewport-aware and designed for detailed spatial inspection.
// ---------------------------------------------------------------------------

app.use('/api/fire-map', fireMapRouter);


// ---------------------------------------------------------------------------
// Wildfire point overview routes
// ---------------------------------------------------------------------------
//
// Router:
//
//   backend/routes/fire-points.js
//
// Mounted at:
//
//   /api/fire-points
//
// Therefore:
//
//   router.get('/')
//
// inside fire-points.js becomes:
//
//   GET /api/fire-points
//
// This endpoint returns one lightweight representative point for every
// historical wildfire matching the active filters.
//
// Unlike /api/fire-map, this endpoint does not depend on the current map
// viewport.
//
// That allows the frontend to display a complete statewide historical
// overview without fires appearing or disappearing as the user zooms.
// ---------------------------------------------------------------------------

app.use('/api/fire-points', firePointsRouter);


// ============================================================================
// 4. HEALTH-CHECK ENDPOINT
// ============================================================================
//
// Request:
//
//   GET /api/health
//
// This endpoint performs a lightweight, read-only PostgreSQL query.
//
// A successful response proves that:
//
//   1. Express is running.
//   2. The PostgreSQL connection pool is working.
//   3. The backend is connected to the intended database.
//   4. app.historical_fires is accessible.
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

        // Log the internal error for development diagnostics.
        console.error(
            'Health check failed:',
            error.message
        );


        // Do not expose internal database information to the client.
        res.status(500).json({
            status: 'error',
            message: 'Database health check failed.'
        });
    }
});


// ============================================================================
// 5. START THE SERVER
// ============================================================================

app.listen(PORT, () => {

    console.log(
        `BC Historical Wildfire Explorer API running on port ${PORT}.`
    );


    console.log(
        `Health check: http://localhost:${PORT}/api/health`
    );


    console.log(
        `Historical fires: http://localhost:${PORT}/api/fires`
    );


    console.log(
        `Fire zones: http://localhost:${PORT}/api/fire-zones`
    );


    console.log(
        `Populated places: http://localhost:${PORT}/api/populated-places`
    );


    console.log(
        `Nearest places: http://localhost:${PORT}/api/populated-places/nearest`
    );


    console.log(
        `Wildfire map: http://localhost:${PORT}/api/fire-map`
    );


    console.log(
        `Wildfire points: http://localhost:${PORT}/api/fire-points`
    );
});