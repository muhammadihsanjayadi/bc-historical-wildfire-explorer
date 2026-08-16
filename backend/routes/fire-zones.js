// ============================================================================
// BC HISTORICAL WILDFIRE EXPLORER
// Fire-Zone API Routes
//
// Base route:
//   /api/fire-zones
//
// Purpose:
//   Provide the BC wildfire-management fire zones stored in PostGIS.
//
// This endpoint is primarily intended to populate frontend controls such as
// the fire-zone filter.
//
// The app.fire_zones table contains 32 fire zones with:
//
//   - internal application ID
//   - source fire-zone ID
//   - fire centre
//   - fire-zone name
//   - headquarters
//
// Geometry is deliberately omitted from this endpoint for now.
//
// A separate map-oriented endpoint can later return fire-zone geometry when
// the frontend actually needs to draw those polygons.
// ============================================================================


const express = require('express');


// fire-zones.js is inside backend/routes/, while db.js is one directory above.
const pool = require('../db');


// Create an Express router dedicated to fire-zone endpoints.
const router = express.Router();


// ============================================================================
// GET /api/fire-zones
// ============================================================================
//
// Because this router will be mounted at:
//
//   /api/fire-zones
//
// the "/" route below becomes:
//
//   GET /api/fire-zones
//
//
// The endpoint returns:
//
//   total
//       Number of fire zones.
//
//   fireZones
//       Array containing the descriptive attributes for every fire zone.
//
//
// Example response structure:
//
// {
//     "total": 32,
//     "fireZones": [
//         {
//             "id": 1,
//             "zone_id": 481,
//             "fire_centre": "Southeast Fire Centre",
//             "fire_zone": "Boundary Fire Zone",
//             "headquarters": "Grand Forks"
//         }
//     ]
// }
// ============================================================================

router.get('/', async (req, res) => {
    try {

        // ====================================================================
        // 1. QUERY FIRE-ZONE ATTRIBUTES
        // ====================================================================
        //
        // Geometry is intentionally excluded here.
        //
        // The frontend's dropdown/filter interface only needs descriptive
        // attributes. Avoiding polygon geometry keeps this response small and
        // fast.
        // ====================================================================

        const query = `
            SELECT
                id,
                zone_id,
                fire_centre,
                fire_zone,
                headquarters

            FROM app.fire_zones

            ORDER BY
                fire_centre ASC,
                fire_zone ASC;
        `;


        const result = await pool.query(query);


        // ====================================================================
        // 2. RETURN THE API RESPONSE
        // ====================================================================

        res.status(200).json({
            total: result.rowCount,
            fireZones: result.rows
        });

    } catch (error) {

        // Log the internal error for development diagnostics.
        console.error(
            'Failed to retrieve fire zones:',
            error.message
        );


        // Do not expose PostgreSQL details to the client.
        res.status(500).json({
            error: 'Failed to retrieve fire zones.'
        });
    }
});


// ============================================================================
// EXPORT THE ROUTER
// ============================================================================

module.exports = router;