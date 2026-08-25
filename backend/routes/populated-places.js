// ============================================================================
// BC HISTORICAL WILDFIRE EXPLORER
// Populated-Places API Routes
//
// Base route:
//   /api/populated-places
//
// Purpose:
//   Provide BC populated-place information from the cleaned app.populated_places PostGIS table.
//
// Current capabilities:
//
//   GET /api/populated-places
//       Search and browse populated places.
//
//   GET /api/populated-places/nearest
//       Find the nearest populated places to a supplied longitude/latitude.
//
// Application place classes:
//
//   Municipality
//   Community
//
// Source geometry:
//
//   app.populated_places.geom
//   EPSG:3005 - NAD83 / BC Albers
//
// Browser-friendly coordinates:
//
//   Returned longitude and latitude values are transformed to EPSG:4326.
//
// Full PostGIS geometry is deliberately not returned here.
// The frontend only needs descriptive attributes and coordinates for search/location features.
// ============================================================================


const express = require('express');


// populated-places.js is inside backend/routes/.
//
// db.js is one directory above it.
const pool = require('../db');


// Create an Express router dedicated to populated-place endpoints.
const router = express.Router();


// ============================================================================
// 1. API CONFIGURATION
// ============================================================================


// Number of ordinary place-search results returned when no limit is supplied.
const DEFAULT_SEARCH_LIMIT = 25;


// Maximum number of place-search records allowed in one request.
const MAX_SEARCH_LIMIT = 100;


// Default number of nearest places returned.
const DEFAULT_NEAREST_LIMIT = 5;


// Maximum number of nearest places returned in a single request.
const MAX_NEAREST_LIMIT = 25;


// The application intentionally contains only these two broad place classes.
//
// Keeping the accepted values explicit prevents accidental or meaningless frontend filter values.
const ALLOWED_PLACE_CLASSES = [
    'Municipality',
    'Community'
];


// ============================================================================
// 2. GET /api/populated-places
// ============================================================================
//
// Purpose:
//   Search or browse the populated-place dataset.
//
// Supported query parameters
// --------------------------
//
// search
//   Optional case-insensitive place-name search.
//
//   Examples:
//       search=Vancouver
//       search=Victoria
//       search=Prince
//
// placeClass
//   Optional broad application place class.
//
//   Allowed values:
//       Municipality
//       Community
//
// limit
//   Maximum number of records returned.
//
//   Default:
//       25
//
//   Maximum:
//       100
//
// offset
//   Number of matching records skipped before results are returned.
//
//   Default:
//       0
//
//
// Example requests
// ----------------
//
// /api/populated-places
//
// /api/populated-places?search=Vancouver
//
// /api/populated-places?search=Vanc&limit=10
//
// /api/populated-places?placeClass=Municipality
//
// /api/populated-places?placeClass=Community&search=Lake
//
//
//
// Response structure
// ------------------
//
// {
//     "total": 3,
//     "limit": 25,
//     "offset": 0,
//     "places": [
//         {
//             "id": 123,
//             "place_name": "Vancouver",
//             "place_class": "Municipality",
//             "feature_type": "City",
//             "feature_type_code": 123,
//             "longitude": -123.123456,
//             "latitude": 49.123456
//         }
//     ]
// }
// ============================================================================

router.get('/', async (req, res) => {
    try {

        // ====================================================================
        // 2A.
        // READ QUERY PARAMETERS
        // ====================================================================

        const {
            search,
            placeClass,
            limit = DEFAULT_SEARCH_LIMIT,
            offset = 0
        } = req.query;


        // ====================================================================
        // 2B.
        // VALIDATE PAGINATION
        // ====================================================================

        const parsedLimit = Number(limit);
        const parsedOffset = Number(offset);


        if (
            !Number.isInteger(parsedLimit) ||
            parsedLimit < 1 ||
            parsedLimit > MAX_SEARCH_LIMIT
        ) {
            return res.status(400).json({
                error:
                    `limit must be an integer between 1 and ${MAX_SEARCH_LIMIT}.`
            });
        }


        if (
            !Number.isInteger(parsedOffset) ||
            parsedOffset < 0
        ) {
            return res.status(400).json({
                error: 'offset must be a non-negative integer.'
            });
        }


        // ====================================================================
        // 2C.
        // VALIDATE PLACE CLASS
        // ====================================================================

        if (
            placeClass !== undefined &&
            !ALLOWED_PLACE_CLASSES.includes(placeClass)
        ) {
            return res.status(400).json({
                error: 'Invalid placeClass value.',
                allowedValues: ALLOWED_PLACE_CLASSES
            });
        }


        // ====================================================================
        // 2D.
        // VALIDATE SEARCH TEXT
        // ====================================================================
        //
        // Empty search strings are treated as though no search parameter was supplied.
        //
        // A maximum length is enforced so the API does not accept arbitrarily large search strings.
        // ====================================================================

        let normalizedSearch;


        if (search !== undefined) {

            normalizedSearch = String(search).trim();


            if (normalizedSearch.length === 0) {
                normalizedSearch = undefined;
            }


            if (
                normalizedSearch !== undefined &&
                normalizedSearch.length > 100
            ) {
                return res.status(400).json({
                    error: 'search must not exceed 100 characters.'
                });
            }
        }


        // ====================================================================
        // 2E.
        // BUILD PARAMETERIZED FILTERS
        // ====================================================================
        //
        // All values supplied by the client are sent to PostgreSQL through placeholders such as:
        //
        //   $1
        //   $2
        //   $3
        //
        // Values are never concatenated directly into SQL.
        // ====================================================================

        const conditions = [];
        const values = [];


        // Helper function:
        //
        // Store a value and return the PostgreSQL placeholder corresponding to its position in the array.
        function addValue(value) {
            values.push(value);

            return `$${values.length}`;
        }


        // Keep the placeholder used by the place-name search because it will also be reused later to improve result ordering.
        let searchPlaceholder;


        if (normalizedSearch !== undefined) {

            searchPlaceholder = addValue(normalizedSearch);


            // ILIKE performs a case-insensitive match.
            //
            // The surrounding '%' characters mean:
            //
            //   find the supplied text anywhere inside the place name.
            //
            // Example:
            //
            //   Vancouver
            //
            // also matches:
            //
            //   North Vancouver
            //   West Vancouver
            conditions.push(`
                p.place_name ILIKE
                    '%' || ${searchPlaceholder} || '%'
            `);
        }


        if (placeClass !== undefined) {

            const placeClassPlaceholder = addValue(placeClass);


            conditions.push(
                `p.place_class = ${placeClassPlaceholder}`
            );
        }


        // If no filters were supplied, no WHERE clause is necessary.
        const whereClause =
            conditions.length > 0
                ? `WHERE ${conditions.join('\nAND ')}`
                : '';


        // ====================================================================
        // 2F.
        // COUNT ALL MATCHING PLACES
        // ====================================================================
        //
        // This occurs before LIMIT/OFFSET are applied.
        //
        // The frontend can therefore know the complete number of matches even when only one page of results is returned.
        // ====================================================================

        const countQuery = `
            SELECT
                COUNT(*)::integer AS total

            FROM app.populated_places AS p

            ${whereClause};
        `;


        const countResult = await pool.query(
            countQuery,
            values
        );


        const total = countResult.rows[0].total;


        // ====================================================================
        // 2G.
        // PREPARE RESULT ORDERING
        // ====================================================================
        //
        // When the user supplied search text, useful matches are ranked:
        //
        //   1. Exact name match
        //   2. Name begins with the search text
        //   3. Search text appears elsewhere in the name
        //
        // Results are then alphabetized.
        //
        // Example:
        //
        //   search=Vancouver
        //
        // returns Vancouver ahead of North Vancouver.
        // ====================================================================

        let orderClause;


        if (searchPlaceholder !== undefined) {

            orderClause = `
                ORDER BY
                    CASE
                        WHEN LOWER(p.place_name) =
                             LOWER(${searchPlaceholder})
                            THEN 0

                        WHEN p.place_name ILIKE
                             ${searchPlaceholder} || '%'
                            THEN 1

                        ELSE 2
                    END,

                    p.place_name ASC,
                    p.feature_type ASC
            `;

        } else {

            orderClause = `
                ORDER BY
                    p.place_name ASC,
                    p.feature_type ASC
            `;
        }


        // ====================================================================
        // 2H.
        // ADD PAGINATION VALUES
        // ====================================================================

        const limitPlaceholder = addValue(parsedLimit);
        const offsetPlaceholder = addValue(parsedOffset);


        // ====================================================================
        // 2I.
        // QUERY PLACE ATTRIBUTES
        // ====================================================================
        //
        // app.populated_places geometry is stored in EPSG:3005 because that projected CRS is appropriate for BC spatial analysis.
        //
        // Browser mapping libraries generally work with longitude/latitude, so each point is transformed to EPSG:4326 before extracting:
        //
        //   longitude = ST_X(...)
        //   latitude  = ST_Y(...)
        //
        // We return coordinates rather than full GeoJSON geometry here because this endpoint is designed primarily for search and location lookup.
        // ====================================================================

        const dataQuery = `
            SELECT
                p.id,
                p.place_name,
                p.place_class,
                p.feature_type,
                p.feature_type_code,

                ROUND(
                    ST_X(
                        ST_Transform(
                            p.geom,
                            4326
                        )
                    )::numeric,
                    6
                )::double precision AS longitude,

                ROUND(
                    ST_Y(
                        ST_Transform(
                            p.geom,
                            4326
                        )
                    )::numeric,
                    6
                )::double precision AS latitude

            FROM app.populated_places AS p

            ${whereClause}

            ${orderClause}

            LIMIT ${limitPlaceholder}

            OFFSET ${offsetPlaceholder};
        `;


        const dataResult = await pool.query(
            dataQuery,
            values
        );


        // ====================================================================
        // 2J.
        // RETURN RESPONSE
        // ====================================================================

        res.status(200).json({
            total,
            limit: parsedLimit,
            offset: parsedOffset,
            places: dataResult.rows
        });

    } catch (error) {

        // Keep the detailed database error on the backend for development.
        console.error(
            'Failed to retrieve populated places:',
            error.message
        );


        // Do not expose internal PostgreSQL information to the browser.
        res.status(500).json({
            error: 'Failed to retrieve populated places.'
        });
    }
});


// ============================================================================
// 3. GET /api/populated-places/nearest
// ============================================================================
//
// Purpose:
//   Find the populated places nearest to a supplied longitude/latitude.
//
// Supported query parameters
// --------------------------
//
// longitude
//   Required longitude in decimal degrees.
//
// latitude
//   Required latitude in decimal degrees.
//
// placeClass
//   Optional.
//
//   Allowed:
//       Municipality
//       Community
//
// limit
//   Optional number of nearest places returned.
//
//   Default:
//       5
//
//   Maximum:
//       25
//
//
// Example requests
// ----------------
//
// /api/populated-places/nearest?longitude=-123.12&latitude=49.28
//
// /api/populated-places/nearest?longitude=-123.12&latitude=49.28&limit=10
//
// /api/populated-places/nearest?longitude=-123.12&latitude=49.28&placeClass=Municipality
//
//
// Spatial method
// --------------
//
// Client coordinates arrive in:
//
//   EPSG:4326
//
// They are transformed into:
//
//   EPSG:3005
//
// so distance calculations use the same projected CRS as the application spatial tables.
//
// The PostGIS:
//
//   <->
//
// operator performs nearest-neighbour ordering and can use the GiST spatial index already created on app.populated_places.geom.
//
// Exact planar distance is then calculated with ST_Distance and converted from metres to kilometres.
// ============================================================================

router.get('/nearest', async (req, res) => {
    try {

        // ====================================================================
        // 3A.
        // READ PARAMETERS
        // ====================================================================

        const {
            longitude,
            latitude,
            placeClass,
            limit = DEFAULT_NEAREST_LIMIT
        } = req.query;


        // ====================================================================
        // 3B.
        // REQUIRE COORDINATES
        // ====================================================================

        if (
            longitude === undefined ||
            latitude === undefined
        ) {
            return res.status(400).json({
                error:
                    'longitude and latitude are required.'
            });
        }


        const parsedLongitude = Number(longitude);
        const parsedLatitude = Number(latitude);


        // ====================================================================
        // 3C.
        // VALIDATE COORDINATES
        // ====================================================================

        if (
            !Number.isFinite(parsedLongitude) ||
            parsedLongitude < -180 ||
            parsedLongitude > 180
        ) {
            return res.status(400).json({
                error:
                    'longitude must be a number between -180 and 180.'
            });
        }


        if (
            !Number.isFinite(parsedLatitude) ||
            parsedLatitude < -90 ||
            parsedLatitude > 90
        ) {
            return res.status(400).json({
                error:
                    'latitude must be a number between -90 and 90.'
            });
        }


        // ====================================================================
        // 3D.
        // VALIDATE PLACE CLASS
        // ====================================================================

        if (
            placeClass !== undefined &&
            !ALLOWED_PLACE_CLASSES.includes(placeClass)
        ) {
            return res.status(400).json({
                error: 'Invalid placeClass value.',
                allowedValues: ALLOWED_PLACE_CLASSES
            });
        }


        // ====================================================================
        // 3E.
        // VALIDATE LIMIT
        // ====================================================================

        const parsedLimit = Number(limit);


        if (
            !Number.isInteger(parsedLimit) ||
            parsedLimit < 1 ||
            parsedLimit > MAX_NEAREST_LIMIT
        ) {
            return res.status(400).json({
                error:
                    `limit must be an integer between 1 and ${MAX_NEAREST_LIMIT}.`
            });
        }


        // ====================================================================
        // 3F.
        // BUILD QUERY PARAMETERS
        // ====================================================================
        //
        // PostgreSQL's ST_MakePoint expects:
        //
        //   X = longitude
        //   Y = latitude
        // ====================================================================

        const values = [
            parsedLongitude,
            parsedLatitude
        ];


        let placeClassCondition = '';


        if (placeClass !== undefined) {

            values.push(placeClass);


            placeClassCondition = `
                WHERE p.place_class = $3
            `;
        }


        // The LIMIT placeholder changes depending on whether placeClass added a third query value.
        values.push(parsedLimit);


        const limitPlaceholder = `$${values.length}`;


        // ====================================================================
        // 3G.
        // FIND NEAREST POPULATED PLACES
        // ====================================================================
        //
        // query_point:
        //
        //   1. Creates a point from browser longitude/latitude in EPSG:4326.
        //
        //   2. Transforms that point to EPSG:3005.
        //
        // The resulting point can then be compared directly with:
        //
        //   app.populated_places.geom
        //
        // which is also EPSG:3005.
        // ====================================================================

        const nearestQuery = `
            WITH query_point AS (
                SELECT
                    ST_Transform(
                        ST_SetSRID(
                            ST_MakePoint(
                                $1,
                                $2
                            ),
                            4326
                        ),
                        3005
                    ) AS geom
            )

            SELECT
                p.id,
                p.place_name,
                p.place_class,
                p.feature_type,
                p.feature_type_code,

                ROUND(
                    ST_X(
                        ST_Transform(
                            p.geom,
                            4326
                        )
                    )::numeric,
                    6
                )::double precision AS longitude,

                ROUND(
                    ST_Y(
                        ST_Transform(
                            p.geom,
                            4326
                        )
                    )::numeric,
                    6
                )::double precision AS latitude,

                ROUND(
                    (
                        ST_Distance(
                            p.geom,
                            q.geom
                        ) / 1000.0
                    )::numeric,
                    2
                )::double precision AS distance_km

            FROM app.populated_places AS p

            CROSS JOIN query_point AS q

            ${placeClassCondition}

            ORDER BY
                p.geom <-> q.geom,
                p.place_name ASC

            LIMIT ${limitPlaceholder};
        `;


        const nearestResult = await pool.query(
            nearestQuery,
            values
        );


        // ====================================================================
        // 3H.
        // RETURN RESPONSE
        // ====================================================================

        res.status(200).json({
            query: {
                longitude: parsedLongitude,
                latitude: parsedLatitude,
                placeClass:
                    placeClass !== undefined
                        ? placeClass
                        : null
            },

            limit: parsedLimit,

            places: nearestResult.rows
        });

    } catch (error) {

        // Log detailed diagnostic information only on the backend.
        console.error(
            'Failed to find nearest populated places:',
            error.message
        );


        res.status(500).json({
            error:
                'Failed to find nearest populated places.'
        });
    }
});


// ============================================================================
// 4. EXPORT THE ROUTER
// ============================================================================

module.exports = router;
