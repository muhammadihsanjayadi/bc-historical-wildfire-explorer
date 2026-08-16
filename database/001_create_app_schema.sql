-- ============================================================================
-- BC HISTORICAL WILDFIRE EXPLORER
-- 001_create_app_schema.sql
--
-- Purpose:
--   Create the cleaned, application-facing PostGIS schema used by the
--   BC Historical Wildfire Explorer.
--
-- Important:
--   This script creates STRUCTURE only. It does not load or transform source
--   data. Data-loading and preprocessing logic will be stored in later scripts.
--
-- Prerequisite:
--   PostGIS must already be enabled in the target PostgreSQL database.
--
-- Coordinate reference system:
--   All application-layer geometry is stored in EPSG:3005
--   (NAD83 / BC Albers).
--
-- Design principle:
--   Source datasets remain untouched in the "raw" schema.
--   Cleaned and application-ready data lives in the "app" schema.
-- ============================================================================


BEGIN;


-- ============================================================================
-- 1. APPLICATION SCHEMA
-- ============================================================================

-- Create the application-facing schema if it does not already exist.
-- Raw imported source data is intentionally kept in a separate "raw" schema.
CREATE SCHEMA IF NOT EXISTS app;


-- ============================================================================
-- 2. POPULATED PLACES
-- ============================================================================
--
-- Cleaned subset of the BC Gazetteer used for geographic context.
--
-- V1 deliberately separates two place classes:
--
--   Municipality
--     Includes Gazetteer feature types:
--       - City
--       - District Municipality (1)
--       - Town
--       - Village (1)
--       - Mountain Resort Municipality
--       - Resort Municipality
--
--   Community
--     Includes Gazetteer feature type:
--       - Community
--
-- "Community" is kept as the Gazetteer's source classification and is not
-- described in the application as necessarily "unincorporated", because the
-- Gazetteer contains community points within incorporated municipalities.
--
-- These are representative POINT locations, not municipal/community boundary
-- polygons. Distances involving these records therefore refer to the Gazetteer
-- point itself.
-- ============================================================================

CREATE TABLE app.populated_places (
    -- Application-specific surrogate primary key.
    id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    -- Original row identifier from raw.bc_gazetteer.
    -- Preserved so every application record can be traced back to its source.
    source_gid          integer NOT NULL,

    -- Official Gazetteer place name.
    place_name          varchar(254) NOT NULL,

    -- Simplified application classification.
    -- Expected values are Municipality or Community.
    place_class         varchar(20) NOT NULL,

    -- Original Gazetteer feature type such as City, Town, Community, etc.
    feature_type        varchar(254) NOT NULL,

    -- Original Gazetteer feature type code.
    feature_type_code   integer,

    -- Gazetteer source geometry is EPSG:4326.
    -- During preprocessing it is transformed to EPSG:3005 so distance
    -- calculations are performed in a projected CRS appropriate for BC.
    geom                geometry(Point, 3005) NOT NULL,

    -- Prevent unexpected place-class values from entering the application
    -- table while still preserving the more detailed feature_type separately.
    CONSTRAINT populated_places_place_class_check
        CHECK (place_class IN ('Municipality', 'Community'))
);


-- Spatial index used for nearest-neighbour searches such as:
--
--   Fire -> nearest municipality
--   Fire -> nearest community
--
-- and other point-based spatial operations.
CREATE INDEX populated_places_geom_gix
ON app.populated_places
USING GIST (geom);


-- ============================================================================
-- 3. FIRE ZONES
-- ============================================================================
--
-- Cleaned BC Wildfire Service fire-zone polygons.
--
-- Each record retains the useful public-facing administrative attributes:
--   - zone ID
--   - fire centre
--   - fire zone
--   - headquarters
--
-- Source geometry is already EPSG:3005, so no reprojection is required when
-- loading the application layer.
-- ============================================================================

CREATE TABLE app.fire_zones (
    -- Application-specific primary key.
    id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    -- Original row identifier from raw.fire_zones.
    source_gid      integer NOT NULL,

    -- Source fire-zone identifier.
    zone_id         integer NOT NULL,

    -- BC Wildfire Service Fire Centre name.
    fire_centre     varchar(254),

    -- Fire Zone name.
    fire_zone       varchar(254),

    -- Headquarters location associated with the source zone.
    headquarters    varchar(254),

    -- Fire-zone polygon geometry in BC Albers.
    geom            geometry(MultiPolygon, 3005) NOT NULL
);


-- Spatial index used for wildfire/fire-zone spatial relationships.
CREATE INDEX fire_zones_geom_gix
ON app.fire_zones
USING GIST (geom);


-- ============================================================================
-- 4. HISTORICAL FIRES
-- ============================================================================
--
-- Cleaned application copy of the historical wildfire perimeter dataset.
--
-- Important preprocessing decisions applied when this table is populated:
--
--   fire_no
--     Kept as text because source identifiers can contain letters.
--
--   fire_year
--     Converted from double precision to integer.
--
--   fire_date
--     Source values occur as either:
--       YYYYMMDD
--       YYYYMMDDHHMMSS
--
--     The first eight characters are converted into a PostgreSQL DATE.
--     Two source records have NULL fire dates and remain NULL.
--
--   geometry
--     Almost all source polygons are already valid.
--
--     Two source records contain ring self-intersections:
--       raw gid 16749 -> 1999-G90312
--       raw gid 16907 -> 1998-N70302
--
--     Only those two are repaired in the application layer using:
--
--       ST_Multi(
--           ST_CollectionExtract(
--               ST_MakeValid(geom),
--               3
--           )
--       )
--
--     The raw source geometry remains untouched.
--
--   within_bc
--     Application inclusion flag.
--
--     TRUE:
--       fire has positive-area overlap with BC fire-zone coverage.
--
--     FALSE:
--       source record lies outside the V1 BC application scope.
--
--     The application currently retains all source records in this table for
--     traceability, while normal V1 queries use:
--
--       WHERE within_bc IS TRUE
-- ============================================================================

CREATE TABLE app.historical_fires (
    -- Application-specific primary key.
    id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    -- Original row identifier from raw.h_fire_ply_polygon.
    source_gid      integer NOT NULL,

    -- Source fire number.
    -- Text is required because some values include alphabetic characters.
    fire_number     varchar(20),

    -- Human-readable source fire label.
    fire_label      varchar(50) NOT NULL,

    -- Fire year normalized to integer.
    fire_year       integer NOT NULL,

    -- Normalized PostgreSQL date.
    -- May be NULL where the source does not provide a fire date.
    fire_date       date,

    -- Source cause classification.
    -- Current source categories are Person, Lightning and Unknown.
    fire_cause      varchar(50) NOT NULL,

    -- Source-reported burned area in hectares.
    -- One source record has a missing value.
    size_ha         double precision,

    -- Source/provenance attribute retained from the original dataset.
    source          varchar(254),

    -- Source mapping/delineation method retained from the original dataset.
    method          varchar(254),

    -- Cleaned historical wildfire perimeter.
    geom            geometry(MultiPolygon, 3005) NOT NULL,

    -- Whether the record is included in the V1 BC application scope.
    --
    -- This remains nullable at table-creation time because the value is
    -- calculated during preprocessing after the source fire geometries have
    -- been loaded.
    within_bc       boolean
);


-- Spatial index.
--
-- Supports:
--   map extent queries
--   nearest-fire searches
--   point-to-fire distance queries
--   other spatial filtering
CREATE INDEX historical_fires_geom_gix
ON app.historical_fires
USING GIST (geom);


-- Supports individual-year and year-range filtering.
CREATE INDEX historical_fires_year_idx
ON app.historical_fires (fire_year);


-- Supports filtering by cause.
CREATE INDEX historical_fires_cause_idx
ON app.historical_fires (fire_cause);


-- Supports:
--   minimum / maximum fire-size filtering
--   largest-first sorting
--   smallest-first sorting
CREATE INDEX historical_fires_size_idx
ON app.historical_fires (size_ha);


-- ============================================================================
-- 5. FIRE-ZONE MEMBERSHIP
-- ============================================================================
--
-- Many-to-many relationship between historical fires and BC fire zones.
--
-- A single wildfire polygon can cross one or more fire-zone boundaries.
-- Therefore, storing only one zone directly on historical_fires would lose
-- real spatial information.
--
-- Instead, every positive-area fire-zone overlap receives one row here.
--
-- Example:
--
--   Fire A
--      Zone X     70% overlap     is_primary = TRUE
--      Zone Y     30% overlap     is_primary = FALSE
--
-- This allows two different application behaviours:
--
--   Fire information panel
--     -> display the PRIMARY fire zone.
--
--   Fire-zone filtering
--     -> return ANY fire that genuinely overlaps the selected zone,
--        even when that zone is not the fire's primary zone.
--
-- Primary zone:
--   The zone containing the largest mapped area of the wildfire polygon.
--
-- overlap_ha:
--   Area of the actual geometry intersection in hectares.
--
-- overlap_pct:
--   Intersection area divided by the mapped wildfire polygon area.
--   This deliberately uses geometry-derived area rather than source size_ha
--   so numerator and denominator are spatially consistent.
-- ============================================================================

CREATE TABLE app.fire_zone_membership (
    -- Application wildfire ID.
    fire_id         integer NOT NULL
                    REFERENCES app.historical_fires(id),

    -- Application fire-zone ID.
    fire_zone_id    integer NOT NULL
                    REFERENCES app.fire_zones(id),

    -- Area of the wildfire polygon lying within this fire zone.
    overlap_ha      double precision NOT NULL,

    -- Percentage of the mapped wildfire polygon lying within this fire zone.
    overlap_pct     double precision NOT NULL,

    -- TRUE for the zone with the largest overlap for this wildfire.
    -- FALSE for all secondary overlapping zones.
    is_primary      boolean NOT NULL DEFAULT FALSE,

    -- A given fire-zone pair should occur only once.
    PRIMARY KEY (fire_id, fire_zone_id)
);


-- The composite primary key begins with fire_id, so lookups from:
--
--   fire -> all overlapping zones
--
-- are already well supported.
--
-- This additional index supports the reverse direction:
--
--   selected fire zone -> all overlapping fires
CREATE INDEX fire_zone_membership_zone_idx
ON app.fire_zone_membership (fire_zone_id);


-- Enforce that a fire can have AT MOST one primary fire zone.
--
-- Multiple secondary membership rows remain valid.
CREATE UNIQUE INDEX fire_zone_membership_one_primary_idx
ON app.fire_zone_membership (fire_id)
WHERE is_primary IS TRUE;


COMMIT;


-- ============================================================================
-- END OF 001_create_app_schema.sql
-- ============================================================================