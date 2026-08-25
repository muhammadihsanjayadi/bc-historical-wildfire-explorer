# BC Historical Wildfire Explorer

An interactive full-stack web GIS for exploring historical wildfire activity across British Columbia.

The application combines a React and Leaflet frontend with an Express API and a PostgreSQL/PostGIS database. It supports interactive filtering by year, cause, fire size, fire centre, and fire zone, while switching between a statewide historical point overview and mapped annual wildfire perimeters.

The historical wildfire source dataset contains **23,306 records spanning 1917–2022**. The application retains all source records for traceability and includes **23,296 records** in its current BC map scope based on positive-area overlap with BC fire-zone coverage.

## Features

- Explore historical wildfire records from **1917 to 2022**.
- Filter fires by year range, cause, minimum or maximum size, fire centre, and fire zone.
- Switch between two map representations:
  - **Historical Overview** — one representative point for every matching wildfire record.
  - **Annual Perimeters** — mapped wildfire polygons for a selected year.
- View summary statistics for the currently displayed fires, including fire count and area burned.
- Open map popups with wildfire attributes such as year, cause, size, and fire-zone information.
- Display BC Wildfire Service fire-centre and fire-zone reference boundaries.
- Adjust wildfire point size interactively without re-requesting the underlying data.
- Preserve wildfires that overlap multiple fire zones through a precomputed many-to-many spatial relationship.
- Serve browser-ready GeoJSON transformed from **EPSG:3005 (NAD83 / BC Albers)** to **EPSG:4326**.

## Technology Stack

| Layer | Technologies |
| --- | --- |
| Frontend | React, React-Leaflet, Leaflet, Vite |
| Backend | Node.js, Express |
| Database | PostgreSQL, PostGIS |
| Spatial data | GeoJSON, EPSG:3005, EPSG:4326 |
| Base map | OpenStreetMap |

## Architecture

```text
Browser
  │
  │ React + React-Leaflet
  ▼
Frontend (Vite)
  │
  │ HTTP requests to /api/*
  ▼
Express API
  │
  │ parameterized SQL queries
  ▼
PostgreSQL + PostGIS
  │
  ├── historical wildfire polygons
  ├── fire zones and fire centres
  ├── wildfire ↔ fire-zone memberships
  └── exploratory/retained place data (not exposed in Version 1)
```

The application deliberately separates the display strategy from the stored source geometry. Historical Overview mode requests lightweight representative points so every matching wildfire can remain visible without sending thousands of complex polygons to the browser. Annual Perimeters mode requests polygon geometry for one selected year when the full mapped fire extent is useful.

## Spatial Database Design

Application-ready data is stored in the `app` PostgreSQL schema, while imported source datasets remain in a separate `raw` schema.

### Historical wildfires

The application table contains cleaned historical wildfire polygons in EPSG:3005. During preprocessing:

- fire years are normalized to integers;
- source date strings are converted to PostgreSQL dates;
- the two known invalid source geometries are repaired with PostGIS while the raw records remain unchanged;
- spatial and attribute indexes are created for common filters and queries;
- BC application scope is determined from positive-area overlap with mapped fire-zone coverage.

### Fire-zone membership

A wildfire can genuinely cross more than one fire-zone boundary. Instead of forcing every wildfire into exactly one zone, the database stores every positive-area fire-zone overlap in `app.fire_zone_membership`.

For each wildfire, the zone containing the largest mapped overlap is marked as the **primary fire zone**, while secondary overlaps are retained for QA and future analysis. The current Version 1 production filters use the primary-zone assignment for fire-centre and fire-zone filtering; they do not currently implement an any-overlap filter across secondary memberships.

The spatial intersection is precomputed during database preparation rather than recalculated during every web request.

### Populated places (exploratory groundwork)

The database also contains a cleaned subset of the official BC Gazetteer consisting of municipality and community points. The backend includes place-search and nearest-place groundwork, but these place-based features are **not exposed in the Version 1 frontend**. They were retained because they document the exploratory PostGIS work completed during development and provide a possible foundation for future versions.

## Data Summary

| Dataset | Application records | Geometry | Application CRS |
| --- | ---: | --- | --- |
| Historical wildfire perimeters | 23,306 total; 23,296 in current BC scope | MultiPolygon | EPSG:3005 |
| BC wildfire fire zones | 32 | MultiPolygon | EPSG:3005 |
| Populated places *(exploratory; not exposed in Version 1)* | 1,057 | Point | EPSG:3005 |

The populated-place subset contains 160 municipalities and 897 communities selected from the BC Gazetteer.

## API

The Express backend exposes several endpoints for map data, filtering, and supporting spatial queries.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Check the API and database connection |
| `GET /api/fire-zones` | Return fire-zone reference attributes |
| `GET /api/fire-points` | Return representative wildfire points for Historical Overview mode |
| `GET /api/fire-year-map?year=2021` | Return wildfire perimeters and summary statistics for one year |
| `GET /api/fire-boundaries` | Return fire-centre and fire-zone reference boundaries |
| `GET /api/fires` | Older/general wildfire endpoint retained as groundwork |
| `GET /api/fire-map` | Legacy viewport-oriented polygon route retained from an earlier architecture |
| `GET /api/fire-perimeter/:id` | Existing selected-perimeter groundwork; not used by the current frontend |
| `GET /api/populated-places` | Older place-data groundwork; not exposed in Version 1 |
| `GET /api/populated-places/nearest` | Nearest-place groundwork; not exposed in Version 1 |

The primary interface currently uses `/api/fire-zones`, `/api/fire-points`, `/api/fire-year-map`, and `/api/fire-boundaries`.

## Project Structure

```text
bc-historical-wildfire-explorer/
├── backend/
│   ├── routes/
│   │   ├── fire-boundaries.js
│   │   ├── fire-map.js
│   │   ├── fire-perimeter.js
│   │   ├── fire-points.js
│   │   ├── fire-year-map.js
│   │   ├── fire-zones.js
│   │   ├── fires.js
│   │   └── populated-places.js
│   ├── .env.example
│   ├── db.js
│   ├── server.js
│   └── test-db.js
├── database/
│   ├── 001_create_app_schema.sql
│   ├── 002_load_populated_places.sql
│   ├── 003_load_fire_zones.sql
│   ├── 004_load_historical_fires.sql
│   └── 005_build_zone_membership.sql
├── frontend/
│   ├── public/
│   ├── src/
│   │   ├── App.jsx
│   │   ├── index.css
│   │   └── main.jsx
│   ├── package.json
│   └── vite.config.js
├── .gitignore
└── README.md
```

## Running the Project Locally

### Prerequisites

You will need:

- Node.js and npm
- PostgreSQL
- PostGIS enabled in the PostgreSQL database
- the required raw spatial datasets imported into PostgreSQL

### 1. Clone the repository

```bash
git clone https://github.com/muhammadihsanjayadi/bc-historical-wildfire-explorer.git
cd bc-historical-wildfire-explorer
```

### 2. Prepare PostgreSQL/PostGIS

Create a database and enable PostGIS. The default example configuration uses the database name `wildfire_explorer`.

```sql
CREATE DATABASE wildfire_explorer;
```

Connect to the new database, then enable PostGIS:

```sql
CREATE EXTENSION IF NOT EXISTS postgis;
```

The preprocessing scripts expect these imported source tables in the `raw` schema:

```text
raw.bc_gazetteer
raw.fire_zones
raw.h_fire_ply_polygon
```

The raw datasets themselves are not stored in this repository.

Once the required source tables are available, run the SQL scripts in numerical order:

```text
001_create_app_schema.sql
002_load_populated_places.sql
003_load_fire_zones.sql
004_load_historical_fires.sql
005_build_zone_membership.sql
```

The scripts contain validation queries and expected record counts to help verify a clean rebuild.

### 3. Configure and run the backend

```bash
cd backend
npm install
```

Create `backend/.env` using `backend/.env.example` as the template:

```env
PORT=3001
DB_HOST=localhost
DB_PORT=5432
DB_NAME=wildfire_explorer
DB_USER=postgres
DB_PASSWORD=your_postgresql_password
DB_SSL=false
```

Then start the API:

```bash
node server.js
```

You can verify the database connection at:

```text
http://localhost:3001/api/health
```

### 4. Run the frontend

In a second terminal:

```bash
cd frontend
npm install
npm run dev
```

Vite proxies requests beginning with `/api` to the Express server running on port `3001`, so the frontend can use relative API paths during local development.

Open the local URL printed by Vite in your browser.

## Implementation Notes

### Map performance

Historical Overview mode represents each matching polygon with a lightweight point instead of loading the complete statewide polygon dataset. Point symbols are resized directly in Leaflet as the map zoom or user-selected point multiplier changes, avoiding unnecessary API requests.

### Request handling

The React frontend uses `AbortController` and request-generation checks so stale network responses cannot overwrite newer filter selections when a user changes controls quickly.

### Geometry handling

Application geometry is stored in EPSG:3005 for BC-oriented spatial analysis. GeoJSON returned to Leaflet is transformed to EPSG:4326 by PostGIS. Source geometries remain unchanged; repairs and transformations occur only in the cleaned application layer or in data returned to the browser.

### Spatial indexing

GiST indexes support geometry queries, while conventional indexes support common year, cause, and size filters. Fire-zone overlap is precomputed so interactive filtering does not repeatedly perform the most expensive polygon-intersection operation.

## Current Scope

This version focuses on historical wildfire exploration within British Columbia using records from 1917–2022. It is an exploratory GIS application rather than an operational wildfire monitoring or emergency-response system, and it does not represent current fire conditions.

## Acknowledgements and Data Scope

This project was developed using public geospatial data from the Province of British Columbia and the BC Data Catalogue, together with PostgreSQL/PostGIS for spatial data management and analysis and OpenStreetMap for the basemap.

**Version 1 does not expose or actively use every dataset that was imported, evaluated, or prepared during development.** The deployed application is intentionally focused on historical wildfire perimeters and BC Wildfire Service fire-management geography. Several additional datasets were used for exploratory analysis, quality assurance, testing, or potential features that were ultimately left outside the Version 1 product scope.

- **BC Gazetteer and populated places:** The official BC Gazetteer was imported and a cleaned municipality/community subset was created for place-based and nearest-neighbour experiments. That work remains in the database/backend as useful spatial-query groundwork, but place-based features are not exposed in the Version 1 interface.
- **Initial populated-place dataset:** An earlier 497-point place layer was evaluated but rejected for province-wide use after a boundary check found only 55 points in British Columbia and major expected places were missing.
- **BC terrestrial boundary:** The provincial terrestrial boundary was used mainly for QA and anomaly investigation. It is not a user-facing map layer and was not adopted as the sole rule for determining valid wildfire scope because some legitimate coastal and island wildfire records overlap official fire-zone coverage while falling outside that terrestrial polygon representation.
- **Highway profiles:** A 48,521-feature highway layer was imported and investigated for proximity analysis, but highway-based functionality was not productized because the source was highly segmented, modern road geometry was temporally mismatched with a wildfire record extending back to 1917, and the additional complexity did not strengthen the final application enough to justify inclusion.
- **Legacy routes and exploratory groundwork:** Some backend routes, tables, and database work remain in the repository even though the current Version 1 frontend does not call or display them. They document earlier development stages and provide a base for possible future extensions.

This narrower Version 1 scope is intentional. The project was feature-frozen once the core wildfire, spatial-database, API, and web-mapping workflow was coherent, with later work focused on performance, reliability, deployment, and documentation rather than adding unrelated map layers.

Wildfire, fire-management, Gazetteer, boundary, and related exploratory data remain subject to the terms and attribution requirements of their original British Columbia data sources. Basemap data is provided by OpenStreetMap contributors.
