// ============================================================================
// BC HISTORICAL WILDFIRE EXPLORER
// Selected Wildfire Perimeter API
//
// Endpoint:
//
//   GET /api/fire-perimeter/:id
//
// Purpose:
//
//   Return the original historical perimeter for one selected wildfire.
//
// The statewide map uses lightweight representative points for all matching
// fires. When a user selects one of those points, its database ID can be sent
// to this endpoint to retrieve the corresponding polygon.
//
// Only one perimeter is requested at a time, so the full polygon geometry can
// be returned without the statewide performance problems associated with
// loading every wildfire perimeter simultaneously.
// ============================================================================


const express =
    require('express');

const pool =
    require('../db');


const router =
    express.Router();


// ============================================================================
// GET ONE WILDFIRE PERIMETER
// ============================================================================
//
// Example:
//
//   GET /api/fire-perimeter/22900
//
// Successful response:
//
//   {
//       "type": "Feature",
//       "geometry": { ... },
//       "properties": { ... }
//   }
//
// The geometry is transformed from BC Albers:
//
//   EPSG:3005
//
// to geographic coordinates:
//
//   EPSG:4326
//
// so Leaflet can display it directly.
// ============================================================================

router.get('/:id', async (req, res) => {
    // ------------------------------------------------------------------------
    // VALIDATE FIRE ID
    // ------------------------------------------------------------------------

    const fireIdText =
        String(req.params.id).trim();


    if (!/^\d+$/.test(fireIdText)) {
        return res.status(400).json({
            error: 'Fire ID must be a positive integer.'
        });
    }


    const fireId =
        Number(fireIdText);


    if (
        !Number.isSafeInteger(fireId) ||
        fireId <= 0
    ) {
        return res.status(400).json({
            error: 'Fire ID must be a positive integer.'
        });
    }


    try {
        // --------------------------------------------------------------------
        // QUERY SELECTED FIRE
        // --------------------------------------------------------------------
        //
        // The primary fire-zone joins reproduce the same fire-zone information
        // already supplied by the point and polygon map endpoints.
        //
        // Unlike the statewide polygon endpoint, the geometry is not
        // simplified here because only one selected perimeter is returned.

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
                            f.geom,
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

                WHERE f.id = $1;
                `,
                [
                    fireId
                ]
            );


        // --------------------------------------------------------------------
        // HANDLE UNKNOWN FIRE ID
        // --------------------------------------------------------------------

        if (result.rows.length === 0) {
            return res.status(404).json({
                error: 'Wildfire not found.'
            });
        }


        const fire =
            result.rows[0];


        // --------------------------------------------------------------------
        // RETURN GEOJSON FEATURE
        // --------------------------------------------------------------------

        return res.status(200).json({
            type: 'Feature',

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
        });

    } catch (error) {
        // --------------------------------------------------------------------
        // SERVER ERROR
        // --------------------------------------------------------------------

        console.error(
            'Failed to load wildfire perimeter:',
            error
        );


        return res.status(500).json({
            error: 'Failed to load wildfire perimeter.'
        });
    }
});


module.exports =
    router;