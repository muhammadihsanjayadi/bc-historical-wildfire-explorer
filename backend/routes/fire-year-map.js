// ============================================================================
// BC HISTORICAL WILDFIRE EXPLORER
// Annual Wildfire Perimeter API
//
// Endpoint:
//
//   GET /api/fire-year-map?year=2021
//
// Annual Perimeters mode returns every matching wildfire polygon for one
// selected year. The returned feature set does not depend on map zoom or
// viewport.
//
// Optional filters:
//
//   cause
//   minSize
//   maxSize
//   fireCentre
//   fireZone
//
// The response also includes annual statistics:
//
//   province
//       BC-wide totals for the selected year and non-geographic filters.
//
//   byFireCentre
//       Equivalent totals grouped by fire centre.
//
//   displayed
//       Totals for the polygons actually displayed after geographic filters
//       are also applied.
//
// Perimeter statistics are calculated from the original EPSG:3005 geometry,
// not from the simplified GeoJSON sent to the browser.
// ============================================================================


const express = require('express');
const pool = require('../db');

const router = express.Router();


const MIN_FIRE_YEAR = 1917;
const MAX_FIRE_YEAR = 2022;

const VALID_CAUSES = new Set([
    'Person',
    'Lightning',
    'Unknown'
]);


// ============================================================================
// HELPERS
// ============================================================================

function addCondition(
    conditions,
    values,
    expression,
    value
) {
    values.push(value);

    conditions.push(
        `${expression} $${values.length}`
    );
}


function buildWhereClause(conditions) {
    return conditions.length > 0
        ? `WHERE ${conditions.join('\n                    AND ')}`
        : '';
}


function formatSummary(row) {
    return {
        fireCount:
            Number(row.fire_count),

        totalAreaHa:
            Number(row.total_area_ha),

        totalPerimeterKm:
            Number(row.total_perimeter_km)
    };
}


// ============================================================================
// GET ANNUAL PERIMETER MAP
// ============================================================================

router.get('/', async (req, res) => {
    // ------------------------------------------------------------------------
    // YEAR
    // ------------------------------------------------------------------------

    const yearText =
        req.query.year === undefined
            ? ''
            : String(req.query.year).trim();


    if (!/^\d{4}$/.test(yearText)) {
        return res.status(400).json({
            error:
                'A four-digit fire year is required.'
        });
    }


    const year =
        Number(yearText);


    if (
        year < MIN_FIRE_YEAR ||
        year > MAX_FIRE_YEAR
    ) {
        return res.status(400).json({
            error:
                `Fire year must be between ${MIN_FIRE_YEAR} and ${MAX_FIRE_YEAR}.`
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
    // MINIMUM SIZE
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
    // MAXIMUM SIZE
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


    // ------------------------------------------------------------------------
    // SIZE RANGE
    // ------------------------------------------------------------------------
    //
    // When both size limits are active, the maximum must not be smaller than
    // the minimum.
    //
    // Equal values are allowed so users can intentionally target one exact
    // recorded fire-size value.
    // ------------------------------------------------------------------------

    if (
        minSize !== null &&
        maxSize !== null &&
        maxSize < minSize
    ) {
        return res.status(400).json({
            error:
                'Maximum fire size must be greater than or equal to minimum fire size.'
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


    // ========================================================================
    // BASE FILTERS
    // ========================================================================
    //
    // These filters define the BC-wide annual statistics.
    //
    // Geographic filters are deliberately added later so province and
    // per-centre statistics remain available even when the displayed map has
    // been narrowed to one centre or zone.
    //
    // A historical fire must also have a primary BC fire-zone membership.
    //
    // Investigation of the complete historical dataset found ten records
    // without a primary fire-zone membership. Exact polygon tests confirmed
    // that all ten are completely outside British Columbia.
    //
    // Requiring a primary membership therefore provides a lightweight way to
    // exclude those outside-BC records without dynamically intersecting every
    // wildfire polygon with the detailed BC boundary during each request.
    // ========================================================================

    const baseConditions = [
        'f.fire_year = $1',

        `EXISTS (
            SELECT 1

            FROM app.fire_zone_membership AS valid_membership

            WHERE
                valid_membership.fire_id = f.id

                AND valid_membership.is_primary IS TRUE
        )`
    ];

    const baseValues = [
        year
    ];


    if (
        cause !== null &&
        cause !== ''
    ) {
        addCondition(
            baseConditions,
            baseValues,
            'f.fire_cause =',
            cause
        );
    }


    if (minSize !== null) {
        addCondition(
            baseConditions,
            baseValues,
            'f.size_ha >=',
            minSize
        );
    }


    if (maxSize !== null) {
        addCondition(
            baseConditions,
            baseValues,
            'f.size_ha <=',
            maxSize
        );
    }


    // ========================================================================
    // DISPLAY FILTERS
    // ========================================================================

    const displayConditions = [
        ...baseConditions
    ];

    const displayValues = [
        ...baseValues
    ];


    if (
        fireCentre !== null &&
        fireCentre !== ''
    ) {
        addCondition(
            displayConditions,
            displayValues,
            'primary_zone.fire_centre =',
            fireCentre
        );
    }


    if (
        fireZone !== null &&
        fireZone !== ''
    ) {
        addCondition(
            displayConditions,
            displayValues,
            'primary_zone.fire_zone =',
            fireZone
        );
    }


    const baseWhere =
        buildWhereClause(
            baseConditions
        );


    const displayWhere =
        buildWhereClause(
            displayConditions
        );


    try {
        // ====================================================================
        // MAP FEATURES
        // ====================================================================
        //
        // A fixed 10-metre topology-preserving simplification reduces browser
        // load while keeping the geometry stable at every map zoom level.
        //
        // Statistical calculations below use the original geometry instead.
        // ====================================================================

        const featureResult =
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
                            ST_SimplifyPreserveTopology(
                                f.geom,
                                10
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

                ${displayWhere}

                ORDER BY
                    f.fire_number ASC,
                    f.id ASC;
                `,
                displayValues
            );


        const features =
            featureResult.rows.map(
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


        // ====================================================================
        // BC-WIDE ANNUAL STATISTICS
        // ====================================================================
        //
        // EPSG:3005 uses metres.
        //
        // ST_Perimeter therefore produces metres and is divided by 1,000 to
        // return kilometres.
        //
        // totalAreaHa uses the recorded wildfire size_ha attribute.
        // ====================================================================

        const provinceResult =
            await pool.query(
                `
                SELECT
                    COUNT(*)::integer
                        AS fire_count,

                    COALESCE(
                        SUM(f.size_ha),
                        0
                    )::double precision
                        AS total_area_ha,

                    COALESCE(
                        SUM(
                            ST_Perimeter(
                                f.geom
                            )
                        ) / 1000.0,
                        0
                    )::double precision
                        AS total_perimeter_km

                FROM app.historical_fires AS f

                ${baseWhere};
                `,
                baseValues
            );


        // ====================================================================
        // STATISTICS BY FIRE CENTRE
        // ====================================================================

        const centreResult =
            await pool.query(
                `
                SELECT
                    primary_zone.fire_centre,

                    COUNT(*)::integer
                        AS fire_count,

                    COALESCE(
                        SUM(f.size_ha),
                        0
                    )::double precision
                        AS total_area_ha,

                    COALESCE(
                        SUM(
                            ST_Perimeter(
                                f.geom
                            )
                        ) / 1000.0,
                        0
                    )::double precision
                        AS total_perimeter_km

                FROM app.historical_fires AS f

                LEFT JOIN app.fire_zone_membership AS primary_membership
                    ON f.id = primary_membership.fire_id
                    AND primary_membership.is_primary IS TRUE

                LEFT JOIN app.fire_zones AS primary_zone
                    ON primary_membership.fire_zone_id = primary_zone.id

                ${baseWhere}

                GROUP BY
                    primary_zone.fire_centre

                ORDER BY
                    primary_zone.fire_centre ASC;
                `,
                baseValues
            );


        // ====================================================================
        // CURRENTLY DISPLAYED STATISTICS
        // ====================================================================
        //
        // These use the complete active filter set, including Fire Centre and
        // Fire Zone.
        // ====================================================================

        const displayedResult =
            await pool.query(
                `
                SELECT
                    COUNT(*)::integer
                        AS fire_count,

                    COALESCE(
                        SUM(f.size_ha),
                        0
                    )::double precision
                        AS total_area_ha,

                    COALESCE(
                        SUM(
                            ST_Perimeter(
                                f.geom
                            )
                        ) / 1000.0,
                        0
                    )::double precision
                        AS total_perimeter_km

                FROM app.historical_fires AS f

                LEFT JOIN app.fire_zone_membership AS primary_membership
                    ON f.id = primary_membership.fire_id
                    AND primary_membership.is_primary IS TRUE

                LEFT JOIN app.fire_zones AS primary_zone
                    ON primary_membership.fire_zone_id = primary_zone.id

                ${displayWhere};
                `,
                displayValues
            );


        // ====================================================================
        // RESPONSE
        // ====================================================================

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
                year:
                    year,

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

            summary: {
                province:
                    formatSummary(
                        provinceResult.rows[0]
                    ),

                displayed:
                    formatSummary(
                        displayedResult.rows[0]
                    ),

                byFireCentre:
                    centreResult.rows.map(
                        (row) => ({
                            fireCentre:
                                row.fire_centre,

                            ...formatSummary(
                                row
                            )
                        })
                    )
            },

            features:
                features
        });

    } catch (error) {
        console.error(
            'Failed to load annual wildfire perimeter map:',
            error
        );


        return res.status(500).json({
            error:
                'Failed to load annual wildfire perimeter map.'
        });
    }
});


module.exports = router;