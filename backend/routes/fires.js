// ============================================================================
// BC HISTORICAL WILDFIRE EXPLORER
// Historical Wildfire API Routes
//
// Base route:
//   /api/fires
//
// Purpose:
//   Provide historical wildfire records from PostgreSQL to the web
//   application.
//
// Initial capabilities:
//
//   - BC-only application scope
//   - minimum and maximum fire year
//   - fire cause
//   - minimum and maximum fire size
//   - fire-zone filtering
//   - sorting by year, size or fire label
//   - ascending or descending order
//   - pagination
//
// Important spatial design:
//
//   Fire-zone filtering uses app.fire_zone_membership rather than assigning
//   every wildfire to only one zone.
//
//   Therefore, if a wildfire genuinely overlaps multiple fire zones, it will
//   appear when filtering for ANY of those overlapping zones.
//
//   The primary zone is still returned as descriptive information.
//
// Geometry is deliberately omitted from this endpoint for now.
//
//   Wildfire polygons can be large and complex. We will design a dedicated
//   map-data strategy later rather than unnecessarily transferring complete
//   geometries with every ordinary attribute request.
// ============================================================================


const express = require('express');


// Import the shared PostgreSQL connection pool.
//
// fires.js is inside backend/routes/, so db.js is one directory above it.
const pool = require('../db');


// Create an Express router dedicated to wildfire endpoints.
const router = express.Router();


// ============================================================================
// 1. API CONFIGURATION
// ============================================================================


// Default number of records returned when the request does not specify a
// limit.
const DEFAULT_LIMIT = 100;


// Prevent one request from accidentally returning the complete wildfire
// dataset.
//
// The frontend can request additional records using pagination.
const MAX_LIMIT = 500;


// User-facing sorting names are mapped to known SQL columns.
//
// We do NOT insert arbitrary user-provided column names into SQL.
//
// Unlike normal filter values, SQL identifiers cannot be safely represented by
// PostgreSQL placeholders such as $1 or $2. A fixed whitelist is therefore
// used for sorting.
const SORT_COLUMNS = {
    year: 'f.fire_year',
    size: 'f.size_ha',
    label: 'f.fire_label'
};


// Valid fire-cause values established from the historical wildfire dataset.
const ALLOWED_CAUSES = [
    'Person',
    'Lightning',
    'Unknown'
];


// ============================================================================
// 2. GET /api/fires
// ============================================================================
//
// Because this router will later be mounted at:
//
//   /api/fires
//
// the "/" route defined below becomes:
//
//   GET /api/fires
//
//
// Supported query parameters
// --------------------------
//
// minYear
//   Minimum fire year.
//
// maxYear
//   Maximum fire year.
//
// cause
//   Person, Lightning or Unknown.
//
// minSize
//   Minimum fire size in hectares.
//
// maxSize
//   Maximum fire size in hectares.
//
// fireZone
//   Name of a BC fire zone.
//
// sort
//   year, size or label.
//
// order
//   asc or desc.
//
// limit
//   Number of records returned.
//
// offset
//   Number of matching records skipped before returning results.
//
//
// Example requests
// ----------------
//
// /api/fires
//
// /api/fires?minYear=2000&maxYear=2022
//
// /api/fires?cause=Lightning
//
// /api/fires?minSize=5000
//
// /api/fires?sort=size&order=desc
//
// /api/fires?fireZone=Boundary%20Fire%20Zone
//
// /api/fires?fireZone=Boundary%20Fire%20Zone&cause=Lightning&minSize=5000
// ============================================================================

router.get('/', async (req, res) => {
    try {

        // ====================================================================
        // 2A. READ REQUEST PARAMETERS
        // ====================================================================

        const {
            minYear,
            maxYear,
            cause,
            minSize,
            maxSize,
            fireZone,

            // Default sorting:
            //
            // earliest year first
            sort = 'year',
            order = 'asc',

            // Default pagination:
            limit = DEFAULT_LIMIT,
            offset = 0
        } = req.query;


        // ====================================================================
        // 2B. VALIDATE SORTING
        // ====================================================================

        if (!Object.prototype.hasOwnProperty.call(SORT_COLUMNS, sort)) {
            return res.status(400).json({
                error: 'Invalid sort value.',
                allowedValues: Object.keys(SORT_COLUMNS)
            });
        }


        const normalizedOrder = String(order).toLowerCase();


        if (!['asc', 'desc'].includes(normalizedOrder)) {
            return res.status(400).json({
                error: 'Invalid order value.',
                allowedValues: [
                    'asc',
                    'desc'
                ]
            });
        }


        // ====================================================================
        // 2C. VALIDATE PAGINATION
        // ====================================================================

        const parsedLimit = Number(limit);
        const parsedOffset = Number(offset);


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


        if (
            !Number.isInteger(parsedOffset) ||
            parsedOffset < 0
        ) {
            return res.status(400).json({
                error: 'offset must be a non-negative integer.'
            });
        }


        // ====================================================================
        // 2D. BUILD PARAMETERIZED FILTERS
        // ====================================================================
        //
        // Filter values are never concatenated directly into SQL.
        //
        // Instead, PostgreSQL placeholders are generated:
        //
        //   $1
        //   $2
        //   $3
        //
        // and the actual values are supplied separately to pool.query().
        //
        // This is important for security and also keeps query construction
        // predictable.
        // ====================================================================


        // Every ordinary application request is restricted to the records
        // established as belonging to the BC application scope.
        const conditions = [
            'f.within_bc IS TRUE'
        ];


        // Values corresponding to PostgreSQL placeholders.
        const values = [];


        // Add one value to the query parameter array and return its PostgreSQL
        // placeholder.
        //
        // Example:
        //
        //   first value  -> $1
        //   second value -> $2
        //   third value  -> $3
        function addValue(value) {
            values.push(value);

            return `$${values.length}`;
        }


        // ====================================================================
        // 2E. YEAR FILTERS
        // ====================================================================

        let parsedMinYear;
        let parsedMaxYear;


        if (minYear !== undefined) {
            parsedMinYear = Number(minYear);


            if (!Number.isInteger(parsedMinYear)) {
                return res.status(400).json({
                    error: 'minYear must be an integer.'
                });
            }


            conditions.push(
                `f.fire_year >= ${addValue(parsedMinYear)}`
            );
        }


        if (maxYear !== undefined) {
            parsedMaxYear = Number(maxYear);


            if (!Number.isInteger(parsedMaxYear)) {
                return res.status(400).json({
                    error: 'maxYear must be an integer.'
                });
            }


            conditions.push(
                `f.fire_year <= ${addValue(parsedMaxYear)}`
            );
        }


        // If the user supplied both boundaries, make sure the range itself is
        // logically valid.
        if (
            parsedMinYear !== undefined &&
            parsedMaxYear !== undefined &&
            parsedMinYear > parsedMaxYear
        ) {
            return res.status(400).json({
                error: 'minYear cannot be greater than maxYear.'
            });
        }


        // ====================================================================
        // 2F. FIRE-CAUSE FILTER
        // ====================================================================

        if (cause !== undefined) {

            if (!ALLOWED_CAUSES.includes(cause)) {
                return res.status(400).json({
                    error: 'Invalid cause value.',
                    allowedValues: ALLOWED_CAUSES
                });
            }


            conditions.push(
                `f.fire_cause = ${addValue(cause)}`
            );
        }


        // ====================================================================
        // 2G. FIRE-SIZE FILTERS
        // ====================================================================

        let parsedMinSize;
        let parsedMaxSize;


        if (minSize !== undefined) {
            parsedMinSize = Number(minSize);


            if (
                !Number.isFinite(parsedMinSize) ||
                parsedMinSize < 0
            ) {
                return res.status(400).json({
                    error: 'minSize must be a non-negative number.'
                });
            }


            conditions.push(
                `f.size_ha >= ${addValue(parsedMinSize)}`
            );
        }


        if (maxSize !== undefined) {
            parsedMaxSize = Number(maxSize);


            if (
                !Number.isFinite(parsedMaxSize) ||
                parsedMaxSize < 0
            ) {
                return res.status(400).json({
                    error: 'maxSize must be a non-negative number.'
                });
            }


            conditions.push(
                `f.size_ha <= ${addValue(parsedMaxSize)}`
            );
        }


        // Validate the complete size range if the request supplied both ends.
        if (
            parsedMinSize !== undefined &&
            parsedMaxSize !== undefined &&
            parsedMinSize > parsedMaxSize
        ) {
            return res.status(400).json({
                error: 'minSize cannot be greater than maxSize.'
            });
        }


        // ====================================================================
        // 2H. FIRE-ZONE FILTER
        // ====================================================================
        //
        // app.fire_zone_membership contains EVERY genuine positive-area
        // wildfire/fire-zone overlap.
        //
        // We use EXISTS instead of directly joining the membership table into
        // the main result.
        //
        // This has two important benefits:
        //
        //   1. A wildfire matching the selected zone appears once rather than
        //      producing duplicate result rows.
        //
        //   2. The filter respects the many-to-many spatial relationship.
        //
        // A fire therefore matches the selected zone whenever it genuinely
        // overlaps that zone, regardless of whether that zone is its primary
        // zone.
        // ====================================================================

        if (fireZone !== undefined) {

            const fireZonePlaceholder = addValue(fireZone);


            conditions.push(`
                EXISTS (
                    SELECT 1

                    FROM app.fire_zone_membership AS membership

                    JOIN app.fire_zones AS zone
                        ON membership.fire_zone_id = zone.id

                    WHERE membership.fire_id = f.id

                      AND zone.fire_zone = ${fireZonePlaceholder}
                )
            `);
        }


        // ====================================================================
        // 2I. BUILD THE FINAL WHERE CLAUSE
        // ====================================================================

        const whereClause = conditions.join('\nAND ');


        // ====================================================================
        // 2J. COUNT ALL MATCHING RECORDS
        // ====================================================================
        //
        // This count is calculated BEFORE pagination.
        //
        // The frontend can therefore know the complete number of records that
        // satisfy the active filters even when only one page is being
        // returned.
        // ====================================================================

        const countQuery = `
            SELECT
                COUNT(*)::integer AS total

            FROM app.historical_fires AS f

            WHERE ${whereClause};
        `;


        const countResult = await pool.query(
            countQuery,
            values
        );


        const total = countResult.rows[0].total;


        // ====================================================================
        // 2K. PREPARE SORTING
        // ====================================================================

        const sortColumn = SORT_COLUMNS[sort];


        const orderDirection =
            normalizedOrder === 'desc'
                ? 'DESC'
                : 'ASC';


        // ====================================================================
        // 2L. ADD PAGINATION PARAMETERS
        // ====================================================================
        //
        // These are added only after the count query has already executed.
        //
        // This allows the same filter parameter array to be reused and then
        // extended for the paginated data request.
        // ====================================================================

        const limitPlaceholder = addValue(parsedLimit);
        const offsetPlaceholder = addValue(parsedOffset);


        // ====================================================================
        // 2M. BUILD THE DATA QUERY
        // ====================================================================
        //
        // The endpoint returns useful descriptive attributes but deliberately
        // omits polygon geometry.
        //
        // The primary fire zone is included for display purposes.
        //
        // This DOES NOT change the behaviour of the fireZone filter above.
        //
        // Filtering still considers every genuinely overlapping zone.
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
                    AS primary_fire_zone

            FROM app.historical_fires AS f


            -- Join only the one fire-zone membership marked as primary.
            LEFT JOIN app.fire_zone_membership AS primary_membership
                ON f.id = primary_membership.fire_id
                AND primary_membership.is_primary IS TRUE


            LEFT JOIN app.fire_zones AS primary_zone
                ON primary_membership.fire_zone_id = primary_zone.id


            WHERE ${whereClause}


            ORDER BY
                ${sortColumn} ${orderDirection} NULLS LAST,
                f.id ASC


            LIMIT ${limitPlaceholder}


            OFFSET ${offsetPlaceholder};
        `;


        const dataResult = await pool.query(
            dataQuery,
            values
        );


        // ====================================================================
        // 2N. RETURN THE API RESPONSE
        // ====================================================================

        res.status(200).json({
            total,
            limit: parsedLimit,
            offset: parsedOffset,
            fires: dataResult.rows
        });
    } catch (error) {

        // Log the database/application error on the backend for development
        // diagnostics.
        console.error(
            'Failed to retrieve historical fires:',
            error.message
        );


        // Do not expose internal database details to the client.
        res.status(500).json({
            error: 'Failed to retrieve historical fires.'
        });
    }
});


// ============================================================================
// 3. EXPORT THE ROUTER
// ============================================================================

module.exports = router;