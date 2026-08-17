// ============================================================================
// BC HISTORICAL WILDFIRE EXPLORER
// Fire Centre and Fire Zone Boundary API
//
// Endpoint:
//
//   GET /api/fire-boundaries
//
// Purpose:
//
//   Provide geographic reference boundaries for the currently selected
//   wildfire-management extent.
//
// Display hierarchy:
//
//   No fire centre selected
//       -> return outlines for every fire centre
//
//   Fire centre selected
//       -> return the selected fire-centre outline
//       -> return all fire-zone boundaries inside that centre
//
//   Fire centre + fire zone selected
//       -> return only the selected fire-zone boundary
//
// Fire-centre geometry is derived by dissolving the fire-zone polygons that
// belong to each centre.
//
// All source geometry is stored in EPSG:3005 and transformed to EPSG:4326
// before being returned to Leaflet.
// ============================================================================


const express = require('express');
const pool = require('../db');

const router = express.Router();


// ============================================================================
// HELPERS
// ============================================================================

function featureCollection(features = []) {
    return {
        type: 'FeatureCollection',
        features
    };
}


function buildCentreFeature(row) {
    return {
        type: 'Feature',

        geometry:
            row.geometry,

        properties: {
            level:
                'fireCentre',

            fire_centre:
                row.fire_centre
        }
    };
}


function buildZoneFeature(row) {
    return {
        type: 'Feature',

        geometry:
            row.geometry,

        properties: {
            level:
                'fireZone',

            id:
                row.id,

            zone_id:
                row.zone_id,

            fire_centre:
                row.fire_centre,

            fire_zone:
                row.fire_zone,

            headquarters:
                row.headquarters
        }
    };
}


// ============================================================================
// GET BOUNDARIES
// ============================================================================

router.get('/', async (req, res) => {
    // ------------------------------------------------------------------------
    // REQUESTED FIRE CENTRE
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
    // REQUESTED FIRE ZONE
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


    const hasFireCentre =
        fireCentre !== null &&
        fireCentre !== '';

    const hasFireZone =
        fireZone !== null &&
        fireZone !== '';


    // Fire zones are intentionally subordinate to fire centres.

    if (
        hasFireZone &&
        !hasFireCentre
    ) {
        return res.status(400).json({
            error:
                'A fire centre must be selected before selecting a fire zone.'
        });
    }


    try {
        // ====================================================================
        // MODE 1
        // ALL BC
        // ====================================================================
        //
        // Dissolve all zone polygons by fire centre.
        //
        // The result is one reference feature per fire centre.
        // ====================================================================

        if (!hasFireCentre) {
            const result =
                await pool.query(`
                    SELECT
                        z.fire_centre,

                        ST_AsGeoJSON(
                            ST_Transform(
                                ST_UnaryUnion(
                                    ST_Collect(
                                        z.geom
                                    )
                                ),
                                4326
                            )
                        )::json
                            AS geometry

                    FROM app.fire_zones AS z

                    WHERE
                        z.fire_centre IS NOT NULL

                    GROUP BY
                        z.fire_centre

                    ORDER BY
                        z.fire_centre ASC;
                `);


            const centres =
                result.rows.map(
                    buildCentreFeature
                );


            return res.status(200).json({
                scope: {
                    level:
                        'province',

                    fireCentre:
                        null,

                    fireZone:
                        null
                },

                centreBoundaries:
                    featureCollection(
                        centres
                    ),

                zoneBoundaries:
                    featureCollection()
            });
        }


        // ====================================================================
        // VALIDATE FIRE CENTRE
        // ====================================================================

        const centreCheck =
            await pool.query(
                `
                SELECT EXISTS(
                    SELECT 1

                    FROM app.fire_zones

                    WHERE
                        fire_centre = $1
                ) AS exists;
                `,
                [
                    fireCentre
                ]
            );


        if (
            !centreCheck.rows[0].exists
        ) {
            return res.status(404).json({
                error:
                    'Fire centre not found.'
            });
        }


        // ====================================================================
        // MODE 2
        // SELECTED FIRE CENTRE
        // ====================================================================
        //
        // Return:
        //
        //   1 dissolved fire-centre outline
        //   every individual fire-zone boundary inside it
        // ====================================================================

        if (!hasFireZone) {
            const centreResult =
                await pool.query(
                    `
                    SELECT
                        z.fire_centre,

                        ST_AsGeoJSON(
                            ST_Transform(
                                ST_UnaryUnion(
                                    ST_Collect(
                                        z.geom
                                    )
                                ),
                                4326
                            )
                        )::json
                            AS geometry

                    FROM app.fire_zones AS z

                    WHERE
                        z.fire_centre = $1

                    GROUP BY
                        z.fire_centre;
                    `,
                    [
                        fireCentre
                    ]
                );


            const zoneResult =
                await pool.query(
                    `
                    SELECT
                        z.id,
                        z.zone_id,
                        z.fire_centre,
                        z.fire_zone,
                        z.headquarters,

                        ST_AsGeoJSON(
                            ST_Transform(
                                z.geom,
                                4326
                            )
                        )::json
                            AS geometry

                    FROM app.fire_zones AS z

                    WHERE
                        z.fire_centre = $1

                    ORDER BY
                        z.fire_zone ASC;
                    `,
                    [
                        fireCentre
                    ]
                );


            return res.status(200).json({
                scope: {
                    level:
                        'fireCentre',

                    fireCentre:
                        fireCentre,

                    fireZone:
                        null
                },

                centreBoundaries:
                    featureCollection([
                        buildCentreFeature(
                            centreResult.rows[0]
                        )
                    ]),

                zoneBoundaries:
                    featureCollection(
                        zoneResult.rows.map(
                            buildZoneFeature
                        )
                    )
            });
        }


        // ====================================================================
        // MODE 3
        // SELECTED FIRE ZONE
        // ====================================================================
        //
        // Validate that the requested zone belongs to the requested centre.
        //
        // Only that zone is returned.
        // ====================================================================

        const zoneResult =
            await pool.query(
                `
                SELECT
                    z.id,
                    z.zone_id,
                    z.fire_centre,
                    z.fire_zone,
                    z.headquarters,

                    ST_AsGeoJSON(
                        ST_Transform(
                            z.geom,
                            4326
                        )
                    )::json
                        AS geometry

                FROM app.fire_zones AS z

                WHERE
                    z.fire_centre = $1
                    AND z.fire_zone = $2

                ORDER BY
                    z.id ASC;
                `,
                [
                    fireCentre,
                    fireZone
                ]
            );


        if (
            zoneResult.rows.length === 0
        ) {
            return res.status(404).json({
                error:
                    'Fire zone was not found within the selected fire centre.'
            });
        }


        return res.status(200).json({
            scope: {
                level:
                    'fireZone',

                fireCentre:
                    fireCentre,

                fireZone:
                    fireZone
            },

            centreBoundaries:
                featureCollection(),

            zoneBoundaries:
                featureCollection(
                    zoneResult.rows.map(
                        buildZoneFeature
                    )
                )
        });

    } catch (error) {
        console.error(
            'Failed to load fire boundaries:',
            error
        );


        return res.status(500).json({
            error:
                'Failed to load fire boundaries.'
        });
    }
});


module.exports = router;