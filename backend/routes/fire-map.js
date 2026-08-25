// ============================================================================
// BC HISTORICAL WILDFIRE EXPLORER
// Wildfire Map API Route
//
// Base route:
//   /api/fire-map
//
// Purpose:
//   Return historical wildfire polygons in browser-ready GeoJSON format.
//
// Why this route is separate from /api/fires:
//
//   /api/fires
//       Attribute-oriented searching, filtering, sorting and pagination.
//
//   /api/fire-map
//       Geometry-oriented data specifically for drawing wildfires on the map.
//
// Spatial reference systems:
//
//   Database wildfire geometry:
//       EPSG:3005 - NAD83 / BC Albers
//
//   Browser GeoJSON:
//       EPSG:4326 - longitude / latitude
//
// The route supports:
//
//   - year filtering
//   - fire-cause filtering
//   - minimum fire-size filtering
//   - primary fire-zone filtering
//   - map viewport / bounding-box filtering
//   - controlled result limits
//
// IMPORTANT:
//
// The original wildfire geometry stored in PostgreSQL is never modified.
//
// Geometry simplification below only affects the copy transmitted to the browser for interactive map rendering.
// ============================================================================


const express = require('express');


// Shared PostgreSQL connection pool.
const pool = require('../db');


// Create this route module's Express router.
const router = express.Router();


// ============================================================================
// 1. API CONFIGURATION
// ============================================================================


// Default number of wildfire polygons returned when the client does not specify its own limit.
const DEFAULT_LIMIT = 1000;


// Hard upper limit for one request.
//
// This prevents an accidental request for the entire polygon dataset from producing an unnecessarily large browser payload.
const MAX_LIMIT = 5000;


// Known fire-cause categories in the cleaned wildfire table.
const ALLOWED_CAUSES = [
    'Person',
    'Lightning',
    'Unknown'
];


// ============================================================================
// 2. GET /api/fire-map
// ============================================================================
//
// Supported query parameters:
//
//   minYear
//   maxYear
//   cause
//   minSize
//   fireZone
//   limit
//
// Optional bounding box:
//
//   west
//   south
//   east
//   north
//
// Bounding-box coordinates are supplied by the browser in EPSG:4326.
//
// Example:
//
//   /api/fire-map?limit=5
//
//   /api/fire-map?cause=Lightning&limit=100
//
//   /api/fire-map?minYear=2000&maxYear=2022
//
//   /api/fire-map?fireZone=Boundary%20Fire%20Zone
//
//   /api/fire-map?west=-124&south=48&east=-122&north=50
// ============================================================================

router.get('/', async (req, res) => {
    try {

        // ====================================================================
        // 2A.
        // READ QUERY PARAMETERS
        // ====================================================================

        const {
            minYear,
            maxYear,
            cause,
            minSize,
            fireZone,

            west,
            south,
            east,
            north,

            limit = DEFAULT_LIMIT
        } = req.query;


        // ====================================================================
        // 2B.
        // VALIDATE RESULT LIMIT
        // ====================================================================

        const parsedLimit = Number(limit);


        if (
            !Number.isInteger(parsedLimit) ||
            parsedLimit < 1 ||
            parsedLimit > MAX_LIMIT
        ) {
            return res.status(400).json({
                error:
                    `limit must be an integer between 1 and ${MAX_LIMIT}.`
            });
        }


        // ====================================================================
        // 2C.
        // VALIDATE YEAR FILTERS
        // ====================================================================

        let parsedMinYear;
        let parsedMaxYear;


        if (minYear !== undefined) {

            parsedMinYear = Number(minYear);


            if (
                !Number.isInteger(parsedMinYear) ||
                parsedMinYear < 1917 ||
                parsedMinYear > 2022
            ) {
                return res.status(400).json({
                    error:
                        'minYear must be an integer between 1917 and 2022.'
                });
            }
        }


        if (maxYear !== undefined) {

            parsedMaxYear = Number(maxYear);


            if (
                !Number.isInteger(parsedMaxYear) ||
                parsedMaxYear < 1917 ||
                parsedMaxYear > 2022
            ) {
                return res.status(400).json({
                    error:
                        'maxYear must be an integer between 1917 and 2022.'
                });
            }
        }


        if (
            parsedMinYear !== undefined &&
            parsedMaxYear !== undefined &&
            parsedMinYear > parsedMaxYear
        ) {
            return res.status(400).json({
                error:
                    'minYear cannot be greater than maxYear.'
            });
        }


        // ====================================================================
        // 2D.
        // VALIDATE FIRE CAUSE
        // ====================================================================

        if (
            cause !== undefined &&
            !ALLOWED_CAUSES.includes(cause)
        ) {
            return res.status(400).json({
                error:
                    'Invalid cause value.',

                allowedValues:
                    ALLOWED_CAUSES
            });
        }


        // ====================================================================
        // 2E.
        // VALIDATE MINIMUM FIRE SIZE
        // ====================================================================

        let parsedMinSize;


        if (minSize !== undefined) {

            parsedMinSize = Number(minSize);


            if (
                !Number.isFinite(parsedMinSize) ||
                parsedMinSize < 0
            ) {
                return res.status(400).json({
                    error:
                        'minSize must be a non-negative number.'
                });
            }
        }


        // ====================================================================
        // 2F.
        // VALIDATE FIRE-ZONE TEXT
        // ====================================================================

        let normalizedFireZone;


        if (fireZone !== undefined) {

            normalizedFireZone =
                String(fireZone).trim();


            if (normalizedFireZone.length === 0) {
                normalizedFireZone = undefined;
            }


            if (
                normalizedFireZone !== undefined &&
                normalizedFireZone.length > 100
            ) {
                return res.status(400).json({
                    error:
                        'fireZone must not exceed 100 characters.'
                });
            }
        }


        // ====================================================================
        // 2G.
        // VALIDATE OPTIONAL MAP BOUNDING BOX
        // ====================================================================
        //
        // Either:
        //
        //   none of west/south/east/north are supplied
        //
        // or:
        //
        //   all four are supplied.
        // ====================================================================

        const bboxValues = [
            west,
            south,
            east,
            north
        ];


        const suppliedBboxValues =
            bboxValues.filter(
                value => value !== undefined
            ).length;


        if (
            suppliedBboxValues !== 0 &&
            suppliedBboxValues !== 4
        ) {
            return res.status(400).json({
                error:
                    'west, south, east and north must be supplied together.'
            });
        }


        const hasBoundingBox =
            suppliedBboxValues === 4;


        let parsedWest;
        let parsedSouth;
        let parsedEast;
        let parsedNorth;


        if (hasBoundingBox) {

            parsedWest = Number(west);
            parsedSouth = Number(south);
            parsedEast = Number(east);
            parsedNorth = Number(north);


            if (
                !Number.isFinite(parsedWest) ||
                parsedWest < -180 ||
                parsedWest > 180
            ) {
                return res.status(400).json({
                    error:
                        'west must be a number between -180 and 180.'
                });
            }


            if (
                !Number.isFinite(parsedEast) ||
                parsedEast < -180 ||
                parsedEast > 180
            ) {
                return res.status(400).json({
                    error:
                        'east must be a number between -180 and 180.'
                });
            }


            if (
                !Number.isFinite(parsedSouth) ||
                parsedSouth < -90 ||
                parsedSouth > 90
            ) {
                return res.status(400).json({
                    error:
                        'south must be a number between -90 and 90.'
                });
            }


            if (
                !Number.isFinite(parsedNorth) ||
                parsedNorth < -90 ||
                parsedNorth > 90
            ) {
                return res.status(400).json({
                    error:
                        'north must be a number between -90 and 90.'
                });
            }


            if (parsedWest >= parsedEast) {
                return res.status(400).json({
                    error:
                        'west must be less than east.'
                });
            }


            if (parsedSouth >= parsedNorth) {
                return res.status(400).json({
                    error:
                        'south must be less than north.'
                });
            }
        }


        // ====================================================================
        // 2H.
        // BUILD PARAMETERIZED FILTERS
        // ====================================================================
        //
        // Query values are stored separately from the SQL text.
        //
        // PostgreSQL placeholders therefore look like:
        //
        //   $1
        //   $2
        //   $3
        //
        // This prevents client values from being inserted directly into SQL.
        // ====================================================================

        const conditions = [];
        const values = [];


        function addValue(value) {

            values.push(value);

            return `$${values.length}`;
        }


        // --------------------------------------------------------------------
        // Minimum fire year
        // --------------------------------------------------------------------

        if (parsedMinYear !== undefined) {

            const placeholder =
                addValue(parsedMinYear);


            conditions.push(
                `f.fire_year >= ${placeholder}`
            );
        }


        // --------------------------------------------------------------------
        // Maximum fire year
        // --------------------------------------------------------------------

        if (parsedMaxYear !== undefined) {

            const placeholder =
                addValue(parsedMaxYear);


            conditions.push(
                `f.fire_year <= ${placeholder}`
            );
        }


        // --------------------------------------------------------------------
        // Fire cause
        // --------------------------------------------------------------------

        if (cause !== undefined) {

            const placeholder =
                addValue(cause);


            conditions.push(
                `f.fire_cause = ${placeholder}`
            );
        }


        // --------------------------------------------------------------------
        // Minimum fire size
        // --------------------------------------------------------------------

        if (parsedMinSize !== undefined) {

            const placeholder =
                addValue(parsedMinSize);


            conditions.push(
                `f.size_ha >= ${placeholder}`
            );
        }


        // --------------------------------------------------------------------
        // Primary fire zone
        // --------------------------------------------------------------------
        //
        // Fire-zone attributes do NOT live directly in app.historical_fires.
        //
        // They are reached through:
        //
        //   app.fire_zone_membership
        //
        // and:
        //
        //   app.fire_zones
        //
        // The alias primary_zone is defined in the joins below.
        // --------------------------------------------------------------------

        if (normalizedFireZone !== undefined) {

            const placeholder =
                addValue(normalizedFireZone);


            conditions.push(
                `primary_zone.fire_zone = ${placeholder}`
            );
        }


        // --------------------------------------------------------------------
        // Current map viewport
        // --------------------------------------------------------------------
        //
        // Browser bounding box:
        //
        //   EPSG:4326
        //
        // Wildfire geometry:
        //
        //   EPSG:3005
        //
        // We transform the bounding box to EPSG:3005 before testing spatial intersection.
        //
        // Importantly, f.geom itself is not transformed in the WHERE clause.
        // This keeps the database-side geometry in its native analysis CRS.
        // --------------------------------------------------------------------

        if (hasBoundingBox) {

            const westPlaceholder =
                addValue(parsedWest);

            const southPlaceholder =
                addValue(parsedSouth);

            const eastPlaceholder =
                addValue(parsedEast);

            const northPlaceholder =
                addValue(parsedNorth);


            conditions.push(`
                ST_Intersects(
                    f.geom,

                    ST_Transform(
                        ST_MakeEnvelope(
                            ${westPlaceholder},
                            ${southPlaceholder},
                            ${eastPlaceholder},
                            ${northPlaceholder},
                            4326
                        ),
                        3005
                    )
                )
            `);
        }


        // Create the WHERE statement only when at least one filter exists.
        const whereClause =
            conditions.length > 0
                ? `WHERE ${conditions.join('\nAND ')}`
                : '';


        // ====================================================================
        // 2I.
        // DEFINE PRIMARY FIRE-ZONE JOINS
        // ====================================================================
        //
        // This exactly follows the relationship already tested successfully in backend/routes/fires.js.
        //
        // First:
        //
        //   fire → primary fire-zone membership
        //
        // Then:
        //
        //   membership → fire-zone record
        // ====================================================================

        const zoneJoins = `
            LEFT JOIN app.fire_zone_membership AS primary_membership
                ON f.id = primary_membership.fire_id
                AND primary_membership.is_primary IS TRUE

            LEFT JOIN app.fire_zones AS primary_zone
                ON primary_membership.fire_zone_id = primary_zone.id
        `;


        // ====================================================================
        // 2J.
        // COUNT MATCHING WILDFIRES
        // ====================================================================
        //
        // This count occurs before the map result LIMIT.
        //
        // The frontend can therefore know:
        //
        //   how many fires matched
        //
        // versus:
        //
        //   how many fires were actually returned.
        // ====================================================================

        const countQuery = `
            SELECT
                COUNT(DISTINCT f.id)::integer AS total

            FROM app.historical_fires AS f

            ${zoneJoins}

            ${whereClause};
        `;


        const countResult =
            await pool.query(
                countQuery,
                values
            );


        const totalMatched =
            countResult.rows[0].total;


        // ====================================================================
        // 2K.
        // ADD THE RESULT LIMIT
        // ====================================================================

        const limitPlaceholder =
            addValue(parsedLimit);


        // ====================================================================
        // 2L.
        // QUERY MAP FEATURES
        // ====================================================================
        //
        // Fire attributes are selected from app.historical_fires.
        //
        // Fire-zone attributes come from primary_zone.
        //
        // Geometry workflow:
        //
        //   f.geom
        //       full-resolution EPSG:3005 geometry
        //
        //       ↓
        //
        //   ST_SimplifyPreserveTopology(..., 25)
        //       simplify map copy by 25 metres
        //
        //       ↓
        //
        //   ST_Transform(..., 4326)
        //       convert to browser longitude/latitude
        //
        //       ↓
        //
        //   ST_AsGeoJSON(...)
        //       create GeoJSON geometry
        //
        // The original stored wildfire polygon remains untouched.
        // ====================================================================

        const dataQuery = `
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
                        ST_SimplifyPreserveTopology(
                            f.geom,
                            25
                        ),
                        4326
                    )
                )::json AS geometry

            FROM app.historical_fires AS f

            ${zoneJoins}

            ${whereClause}

            ORDER BY
                f.fire_year DESC,
                f.size_ha DESC NULLS LAST,
                f.id ASC

            LIMIT ${limitPlaceholder};
        `;


        const dataResult =
            await pool.query(
                dataQuery,
                values
            );


        // ====================================================================
        // 2M.
        // CONVERT DATABASE ROWS INTO GEOJSON FEATURES
        // ====================================================================

        const features =
            dataResult.rows.map(row => {

                return {
                    type:
                        'Feature',

                    id:
                        row.id,

                    geometry:
                        row.geometry,

                    properties: {

                        fire_number:
                            row.fire_number,

                        fire_label:
                            row.fire_label,

                        fire_year:
                            row.fire_year,

                        fire_date:
                            row.fire_date,

                        fire_cause:
                            row.fire_cause,

                        size_ha:
                            row.size_ha,

                        fire_centre:
                            row.fire_centre,

                        primary_fire_zone:
                            row.primary_fire_zone
                    }
                };
            });


        // ====================================================================
        // 2N.
        // RETURN THE GEOJSON FEATURE COLLECTION
        // ====================================================================

        res.status(200).json({

            type:
                'FeatureCollection',

            matched:
                totalMatched,

            returned:
                features.length,

            limit:
                parsedLimit,

            truncated:
                totalMatched > features.length,

            filters: {

                minYear:
                    parsedMinYear !== undefined
                        ? parsedMinYear
                        : null,

                maxYear:
                    parsedMaxYear !== undefined
                        ? parsedMaxYear
                        : null,

                cause:
                    cause !== undefined
                        ? cause
                        : null,

                minSize:
                    parsedMinSize !== undefined
                        ? parsedMinSize
                        : null,

                fireZone:
                    normalizedFireZone !== undefined
                        ? normalizedFireZone
                        : null,

                boundingBox:
                    hasBoundingBox
                        ? {
                            west:
                                parsedWest,

                            south:
                                parsedSouth,

                            east:
                                parsedEast,

                            north:
                                parsedNorth
                        }
                        : null
            },

            features
        });

    } catch (error) {

        // Keep the detailed database error in the backend terminal.
        console.error(
            'Failed to retrieve wildfire map features:',
            error.message
        );


        // Return only a safe generic message to the browser.
        res.status(500).json({
            error:
                'Failed to retrieve wildfire map features.'
        });
    }
});


// ============================================================================
// 3. EXPORT THE ROUTER
// ============================================================================

module.exports = router;
