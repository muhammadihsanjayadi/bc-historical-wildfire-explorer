// ============================================================================
// BC HISTORICAL WILDFIRE EXPLORER
// Backend API Server
// ============================================================================

require('dotenv').config();

const express = require('express');
const cors = require('cors');

const pool = require('./db');

const firesRouter = require('./routes/fires');
const fireZonesRouter = require('./routes/fire-zones');
const populatedPlacesRouter = require('./routes/populated-places');
const fireMapRouter = require('./routes/fire-map');
const firePointsRouter = require('./routes/fire-points');
const firePerimeterRouter = require('./routes/fire-perimeter');
const fireYearMapRouter = require('./routes/fire-year-map');
const fireBoundariesRouter = require('./routes/fire-boundaries');


// ============================================================================
// APPLICATION
// ============================================================================

const app = express();

const PORT =
    Number(process.env.PORT) || 3001;


// ============================================================================
// MIDDLEWARE
// ============================================================================

app.use(cors());
app.use(express.json());


// ============================================================================
// API ROUTES
// ============================================================================

app.use(
    '/api/fires',
    firesRouter
);

app.use(
    '/api/fire-zones',
    fireZonesRouter
);

app.use(
    '/api/populated-places',
    populatedPlacesRouter
);

app.use(
    '/api/fire-map',
    fireMapRouter
);

app.use(
    '/api/fire-points',
    firePointsRouter
);

app.use(
    '/api/fire-perimeter',
    firePerimeterRouter
);

app.use(
    '/api/fire-year-map',
    fireYearMapRouter
);

app.use(
    '/api/fire-boundaries',
    fireBoundariesRouter
);


// ============================================================================
// HEALTH CHECK
// ============================================================================

app.get('/api/health', async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT
                current_database() AS database_name,
                COUNT(*)::integer AS historical_fire_count
            FROM app.historical_fires;
        `);

        const row =
            result.rows[0];

        return res.status(200).json({
            status: 'ok',
            database: row.database_name,
            historicalFires: row.historical_fire_count
        });

    } catch (error) {
        console.error(
            'Health check failed:',
            error
        );

        return res.status(500).json({
            status: 'error',
            message: 'Database health check failed.'
        });
    }
});


// ============================================================================
// START SERVER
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

    console.log(
        `Selected perimeter: http://localhost:${PORT}/api/fire-perimeter/:id`
    );

    console.log(
        `Annual perimeters: http://localhost:${PORT}/api/fire-year-map?year=2021`
    );

    console.log(
        `Fire boundaries: http://localhost:${PORT}/api/fire-boundaries`
    );
});
