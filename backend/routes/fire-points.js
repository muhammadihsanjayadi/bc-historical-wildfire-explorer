const express = require('express');

const db = require('../db');


const router = express.Router();


// ============================================================================
// HISTORICAL WILDFIRE POINT MAP
// ============================================================================
//
// Route:
//
//   GET /api/fire-points
//
// Purpose:
//
//   Return historical wildfires as lightweight point features for the complete
//   British Columbia overview map.
//
// Unlike /api/fire-map, this route does NOT depend on the current Leaflet map
// viewport.
//
// This is intentional.
//
// The point layer is designed to give the user a complete picture of the
// historical wildfire record without fires disappearing when the user zooms
// or pans.
//
// Each wildfire polygon is represented by:
//
//   ST_PointOnSurface(f.geom)
//
// rather than ST_Centroid(f.geom).
//
// ST_PointOnSurface() is useful here because the representative point is
// guaranteed to fall somewhere inside the wildfire polygon.
//
// The resulting point is transformed from BC Albers:
//
//   EPSG:3005
//
// to standard longitude / latitude:
//
//   EPSG:4326
//
// before it is returned to the browser.
// ============================================================================


// ============================================================================
// FILTER CONSTANTS
// ============================================================================

const MIN_FIRE_YEAR = 1917;
const MAX_FIRE_YEAR = 2022;

const VALID_CAUSES =
  new Set([
    'Person',
    'Lightning',
    'Unknown',
  ]);


// ============================================================================
// GET /
// ============================================================================
//
// Because this router will be mounted at:
//
//   /api/fire-points
//
// this handler responds to:
//
//   GET /api/fire-points
//
// Supported optional query parameters:
//
//   minYear
//   maxYear
//   cause
//   minSize
//   fireZone
//
// Example:
//
//   /api/fire-points?cause=Lightning&minYear=2000&minSize=100
//
// There is deliberately no west/south/east/north viewport filter.
//
// There is also deliberately no interactive 1,000-feature limit.
//
// The point endpoint is intended to return the complete matching record.
// ============================================================================

router.get(
  '/',
  async (req, res) => {
    try {
      // ======================================================================
      // READ QUERY PARAMETERS
      // ======================================================================

      const {
        minYear,
        maxYear,
        cause,
        minSize,
        fireZone,
      } = req.query;


      // ======================================================================
      // VALIDATE MINIMUM YEAR
      // ======================================================================

      let parsedMinYear = null;


      if (
        minYear !== undefined &&
        minYear !== ''
      ) {
        if (
          !/^\d{4}$/.test(
            String(minYear)
          )
        ) {
          return res.status(400).json({
            error:
              'minYear must be a four-digit year.',
          });
        }


        parsedMinYear =
          Number(minYear);


        if (
          parsedMinYear <
            MIN_FIRE_YEAR ||
          parsedMinYear >
            MAX_FIRE_YEAR
        ) {
          return res.status(400).json({
            error:
              `minYear must be between ${MIN_FIRE_YEAR} and ${MAX_FIRE_YEAR}.`,
          });
        }
      }


      // ======================================================================
      // VALIDATE MAXIMUM YEAR
      // ======================================================================

      let parsedMaxYear = null;


      if (
        maxYear !== undefined &&
        maxYear !== ''
      ) {
        if (
          !/^\d{4}$/.test(
            String(maxYear)
          )
        ) {
          return res.status(400).json({
            error:
              'maxYear must be a four-digit year.',
          });
        }


        parsedMaxYear =
          Number(maxYear);


        if (
          parsedMaxYear <
            MIN_FIRE_YEAR ||
          parsedMaxYear >
            MAX_FIRE_YEAR
        ) {
          return res.status(400).json({
            error:
              `maxYear must be between ${MIN_FIRE_YEAR} and ${MAX_FIRE_YEAR}.`,
          });
        }
      }


      // ======================================================================
      // VALIDATE YEAR ORDER
      // ======================================================================

      if (
        parsedMinYear !== null &&
        parsedMaxYear !== null &&
        parsedMinYear >
          parsedMaxYear
      ) {
        return res.status(400).json({
          error:
            'minYear cannot be greater than maxYear.',
        });
      }


      // ======================================================================
      // VALIDATE FIRE CAUSE
      // ======================================================================

      let parsedCause = null;


      if (
        cause !== undefined &&
        cause !== ''
      ) {
        parsedCause =
          String(cause).trim();


        if (
          !VALID_CAUSES.has(
            parsedCause
          )
        ) {
          return res.status(400).json({
            error:
              'cause must be Person, Lightning, or Unknown.',
          });
        }
      }


      // ======================================================================
      // VALIDATE MINIMUM FIRE SIZE
      // ======================================================================

      let parsedMinSize = null;


      if (
        minSize !== undefined &&
        minSize !== ''
      ) {
        parsedMinSize =
          Number(minSize);


        if (
          !Number.isFinite(
            parsedMinSize
          ) ||
          parsedMinSize < 0
        ) {
          return res.status(400).json({
            error:
              'minSize must be a non-negative number.',
          });
        }
      }


      // ======================================================================
      // VALIDATE FIRE ZONE
      // ======================================================================

      let parsedFireZone = null;


      if (
        fireZone !== undefined &&
        fireZone !== ''
      ) {
        parsedFireZone =
          String(fireZone).trim();


        if (
          parsedFireZone.length >
            100
        ) {
          return res.status(400).json({
            error:
              'fireZone must be 100 characters or fewer.',
          });
        }


        if (
          parsedFireZone.length === 0
        ) {
          parsedFireZone = null;
        }
      }


      // ======================================================================
      // BUILD PARAMETERIZED SQL FILTERS
      // ======================================================================
      //
      // Every user-supplied value is passed to PostgreSQL as a query parameter.
      //
      // We do not concatenate user input directly into SQL.
      // ======================================================================

      const conditions = [];
      const values = [];


      // ----------------------------------------------------------------------
      // MINIMUM YEAR CONDITION
      // ----------------------------------------------------------------------

      if (
        parsedMinYear !== null
      ) {
        values.push(
          parsedMinYear
        );


        conditions.push(
          `f.fire_year >= $${values.length}`
        );
      }


      // ----------------------------------------------------------------------
      // MAXIMUM YEAR CONDITION
      // ----------------------------------------------------------------------

      if (
        parsedMaxYear !== null
      ) {
        values.push(
          parsedMaxYear
        );


        conditions.push(
          `f.fire_year <= $${values.length}`
        );
      }


      // ----------------------------------------------------------------------
      // FIRE CAUSE CONDITION
      // ----------------------------------------------------------------------

      if (
        parsedCause !== null
      ) {
        values.push(
          parsedCause
        );


        conditions.push(
          `f.fire_cause = $${values.length}`
        );
      }


      // ----------------------------------------------------------------------
      // MINIMUM SIZE CONDITION
      // ----------------------------------------------------------------------

      if (
        parsedMinSize !== null
      ) {
        values.push(
          parsedMinSize
        );


        conditions.push(
          `f.size_ha >= $${values.length}`
        );
      }


      // ----------------------------------------------------------------------
      // FIRE-ZONE CONDITION
      // ----------------------------------------------------------------------
      //
      // The filter uses the textual fire-zone name because that matches the
      // existing /api/fire-map behaviour and the frontend dropdown.

      if (
        parsedFireZone !== null
      ) {
        values.push(
          parsedFireZone
        );


        conditions.push(
          `primary_zone.fire_zone = $${values.length}`
        );
      }


      // ======================================================================
      // BUILD WHERE CLAUSE
      // ======================================================================

      const whereClause =
        conditions.length > 0
          ? `WHERE ${conditions.join(
              '\n          AND '
            )}`
          : '';


      // ======================================================================
      // QUERY COMPLETE MATCHING FIRE RECORD
      // ======================================================================
      //
      // IMPORTANT:
      //
      // There is no viewport condition.
      //
      // There is no LIMIT.
      //
      // This endpoint intentionally returns every wildfire matching the active
      // filters.
      //
      // ST_PointOnSurface() converts each polygon into one representative
      // location while preserving a strong geographic relationship with the
      // original wildfire perimeter.
      // ======================================================================

      const query = `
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

        FROM app.historical_fires
          AS f

        LEFT JOIN app.fire_zone_membership
          AS primary_membership

          ON
            f.id =
              primary_membership.fire_id

            AND
              primary_membership.is_primary
                IS TRUE

        LEFT JOIN app.fire_zones
          AS primary_zone

          ON
            primary_membership.fire_zone_id =
              primary_zone.id

        ${whereClause}

        ORDER BY
          f.fire_year DESC,
          f.id ASC;
      `;


      const result =
        await db.query(
          query,
          values
        );


      // ======================================================================
      // CONVERT DATABASE ROWS TO GEOJSON FEATURES
      // ======================================================================

      const features =
        result.rows.map(
          (row) => ({
            type:
              'Feature',

            geometry:
              row.geometry,

            properties: {
              // Database primary key.
              //
              // This will become especially important in the next phase when
              // the user selects one point and requests that wildfire's full
              // polygon perimeter.

              id:
                row.id,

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
                row.primary_fire_zone,
            },
          })
        );


      // ======================================================================
      // RETURN GEOJSON FEATURE COLLECTION
      // ======================================================================

      return res.json({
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
            parsedMinYear,

          maxYear:
            parsedMaxYear,

          cause:
            parsedCause,

          minSize:
            parsedMinSize,

          fireZone:
            parsedFireZone,
        },

        features,
      });
    } catch (error) {
      // ======================================================================
      // UNEXPECTED SERVER / DATABASE ERROR
      // ======================================================================

      console.error(
        'Failed to load wildfire point map:',
        error
      );


      return res.status(500).json({
        error:
          'Failed to load wildfire point map.',
      });
    }
  }
);


module.exports = router;