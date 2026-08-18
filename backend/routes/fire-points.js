// ============================================================================
// BC HISTORICAL WILDFIRE EXPLORER
// Statewide Wildfire Point API
//
// Endpoint:
//
//   GET /api/fire-points
//
// Purpose:
//
//   Return the complete matching historical wildfire record as representative
//   points for Historical Overview mode.
//
// Important behaviour:
//
//   - no viewport filtering
//   - no zoom-dependent filtering
//   - no feature limit
//   - every matching wildfire remains represented
//
// Supported filters:
//
//   minYear
//   maxYear
//   cause
//   minSize
//   maxSize
//   fireCentre
//   fireZone
//
// Fire Centre and Fire Zone form a geographic hierarchy in the frontend:
//
//   All BC
//       -> all fire centres
//
//   Selected fire centre
//       -> fires in that centre
//
//   Selected fire zone
//       -> fires in that zone
//
// The backend still accepts fireCentre and fireZone independently so the API
// remains flexible.
// ============================================================================


const express = require('express');
const pool = require('../db');

const router = express.Router();


// ============================================================================
// CONSTANTS
// ============================================================================

const MIN_FIRE_YEAR = 1917;
const MAX_FIRE_YEAR = 2022;

const VALID_CAUSES = new Set([
    'Person',
    'Lightning',
    'Unknown'
]);


// ============================================================================
// GET STATEWIDE WILDFIRE POINTS
// ============================================================================

router.get('/', async (req, res) => {
    // ------------------------------------------------------------------------
    // YEAR FILTERS
    // ------------------------------------------------------------------------

    let minYear = null;
    let maxYear = null;


    if (
        req.query.minYear !== undefined &&
        String(req.query.minYear).trim() !== ''
    ) {
        const minYearText =
            String(req.query.minYear).trim();


        if (!/^\d{4}$/.test(minYearText)) {
            return res.status(400).json({
                error:
                    'Minimum fire year must be a four-digit year.'
            });
        }


        minYear =
            Number(minYearText);


        if (
            minYear < MIN_FIRE_YEAR ||
            minYear > MAX_FIRE_YEAR
        ) {
            return res.status(400).json({
                error:
                    `Minimum fire year must be between ${MIN_FIRE_YEAR} and ${MAX_FIRE_YEAR}.`
            });
        }
    }


    if (
        req.query.maxYear !== undefined &&
        String(req.query.maxYear).trim() !== ''
    ) {
        const maxYearText =
            String(req.query.maxYear).trim();


        if (!/^\d{4}$/.test(maxYearText)) {
            return res.status(400).json({
                error:
                    'Maximum fire year must be a four-digit year.'
            });
        }


        maxYear =
            Number(maxYearText);


        if (
            maxYear < MIN_FIRE_YEAR ||
            maxYear > MAX_FIRE_YEAR
        ) {
            return res.status(400).json({
                error:
                    `Maximum fire year must be between ${MIN_FIRE_YEAR} and ${MAX_FIRE_YEAR}.`
            });
        }
    }


    if (
        minYear !== null &&
        maxYear !== null &&
        minYear > maxYear
    ) {
        return res.status(400).json({
            error:
                'Minimum fire year cannot be greater than maximum fire year.'
        });
    }


    // ------------------------------------------------------------------------
    // CAUSE
    // ------------------------------------------------------------------------

    const cause =
        req.query.cause === undefined
            ? null
            : String(req.query.cause).trim();


    if (
        cause !== null &&
        cause !== '' &&
        !VALID_CAUSES.has(cause)
    ) {
        return res.status(400).json({
            error:
                'Cause must be Person, Lightning, or Unknown.'
        });
    }


    // ------------------------------------------------------------------------
    // MINIMUM FIRE SIZE
    // ------------------------------------------------------------------------

    let minSize = null;


    if (
        req.query.minSize !== undefined &&
        String(req.query.minSize).trim() !== ''
    ) {
        minSize =
            Number(req.query.minSize);


        if (
            !Number.isFinite(minSize) ||
            minSize < 0
        ) {
            return res.status(400).json({
                error:
                    'Minimum fire size must be a non-negative number.'
            });
        }
    }


    // ------------------------------------------------------------------------
    // MAXIMUM FIRE SIZE
    // ------------------------------------------------------------------------

    let maxSize = null;


    if (
        req.query.maxSize !== undefined &&
        String(req.query.maxSize).trim() !== ''
    ) {
        maxSize =
            Number(req.query.maxSize);


        if (
            !Number.isFinite(maxSize) ||
            maxSize < 0
        ) {
            return res.status(400).json({
                error:
                    'Maximum fire size must be a non-negative number.'
            });
        }
    }


    if (
        minSize !== null &&
        maxSize !== null &&
        minSize > maxSize
    ) {
        return res.status(400).json({
            error:
                'Minimum fire size cannot be greater than maximum fire size.'
        });
    }


    // ------------------------------------------------------------------------
    // FIRE CENTRE
    // ------------------------------------------------------------------------

    const fireCentre =
        req.query.fireCentre === undefined
            ? null
            : String(req.query.fireCentre).trim();


    if (
        fireCentre !== null &&
        fireCentre.length > 100
    ) {
        return res.status(400).json({
            error:
                'Fire-centre name is too long.'
        });
    }


    // ------------------------------------------------------------------------
    // FIRE ZONE
    // ------------------------------------------------------------------------

    const fireZone =
        req.query.fireZone === undefined
            ? null
            : String(req.query.fireZone).trim();


    if (
        fireZone !== null &&
        fireZone.length > 100
    ) {
        return res.status(400).json({
            error:
                'Fire-zone name is too long.'
        });
    }


    // ------------------------------------------------------------------------
    // BUILD SQL FILTERS
    // ------------------------------------------------------------------------

    const conditions = [];
    const values = [];


    if (minYear !== null) {
        values.push(minYear);

        conditions.push(
            `f.fire_year >= $${values.length}`
        );
    }


    if (maxYear !== null) {
        values.push(maxYear);

        conditions.push(
            `f.fire_year <= $${values.length}`
        );
    }


    if (
        cause !== null &&
        cause !== ''
    ) {
        values.push(cause);

        conditions.push(
            `f.fire_cause = $${values.length}`
        );
    }


    if (minSize !== null) {
        values.push(minSize);

        conditions.push(
            `f.size_ha >= $${values.length}`
        );
    }


    if (maxSize !== null) {
        values.push(maxSize);

        conditions.push(
            `f.size_ha <= $${values.length}`
        );
    }


    if (
        fireCentre !== null &&
        fireCentre !== ''
    ) {
        values.push(fireCentre);

        conditions.push(
            `primary_zone.fire_centre = $${values.length}`
        );
    }


    if (
        fireZone !== null &&
        fireZone !== ''
    ) {
        values.push(fireZone);

        conditions.push(
            `primary_zone.fire_zone = $${values.length}`
        );
    }


    const whereClause =
        conditions.length > 0
            ? `WHERE ${conditions.join('\n                    AND ')}`
            : '';


    try {
        // --------------------------------------------------------------------
        // QUERY MATCHING FIRES
        // --------------------------------------------------------------------
        //
        // ST_PointOnSurface() creates one representative point guaranteed to
        // lie on the wildfire geometry.
        //
        // The source geometry is EPSG:3005 and is transformed to EPSG:4326
        // for Leaflet.

        const result =
            await pool.query(
                `
                SELECT
                    f.id,
                    f.fire_number,
                    f.fire_label,
                    f.fire_year,
                    f.fire_date,
                    f.fire_cause,
                    f.size_ha,

                    primary_zone.fire_centre,
                    primary_zone.fire_zone
                        AS primary_fire_zone,

                    ST_AsGeoJSON(
                        ST_Transform(
                            ST_PointOnSurface(
                                f.geom
                            ),
                            4326
                        )
                    )::json
                        AS geometry

                FROM app.historical_fires AS f

                LEFT JOIN app.fire_zone_membership AS primary_membership
                    ON f.id = primary_membership.fire_id
                    AND primary_membership.is_primary IS TRUE

                LEFT JOIN app.fire_zones AS primary_zone
                    ON primary_membership.fire_zone_id = primary_zone.id

                ${whereClause}

                ORDER BY
                    f.fire_year DESC,
                    f.fire_number ASC,
                    f.id ASC;
                `,
                values
            );


        // --------------------------------------------------------------------
        // BUILD GEOJSON
        // --------------------------------------------------------------------

        const features =
            result.rows.map(
                (fire) => ({
                    type:
                        'Feature',

                    geometry:
                        fire.geometry,

                    properties: {
                        id:
                            fire.id,

                        fire_number:
                            fire.fire_number,

                        fire_label:
                            fire.fire_label,

                        fire_year:
                            fire.fire_year,

                        fire_date:
                            fire.fire_date,

                        fire_cause:
                            fire.fire_cause,

                        size_ha:
                            fire.size_ha,

                        fire_centre:
                            fire.fire_centre,

                        primary_fire_zone:
                            fire.primary_fire_zone
                    }
                })
            );


        // --------------------------------------------------------------------
        // RESPONSE
        // --------------------------------------------------------------------

        return res.status(200).json({
            type:
                'FeatureCollection',

            matched:
                features.length,

            returned:
                features.length,

            truncated:
                false,

            filters: {
                minYear:
                    minYear,

                maxYear:
                    maxYear,

                cause:
                    cause || null,

                minSize:
                    minSize,

                maxSize:
                    maxSize,

                fireCentre:
                    fireCentre || null,

                fireZone:
                    fireZone || null
            },

            features:
                features
        });

    } catch (error) {
        console.error(
            'Failed to load wildfire point map:',
            error
        );


        return res.status(500).json({
            error:
                'Failed to load wildfire point map.'
        });
    }
});


module.exports = router;