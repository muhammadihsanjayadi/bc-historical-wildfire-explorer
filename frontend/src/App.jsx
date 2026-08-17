import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import {
  GeoJSON,
  MapContainer,
  TileLayer,
  useMapEvents,
} from 'react-leaflet';

import 'leaflet/dist/leaflet.css';


// ============================================================================
// MAP VIEWPORT WATCHER
// ============================================================================
//
// This component runs inside the Leaflet MapContainer.
//
// Its job is to report the geographic area currently visible on the map.
//
// Leaflet gives us four geographic bounds:
//
//   west
//   south
//   east
//   north
//
// These values are sent to the backend so PostGIS only returns historical
// wildfire polygons that intersect the visible portion of the map.
//
// The viewport is reported:
//
//   1. when the map first loads
//   2. when the user finishes panning
//   3. when the user finishes zooming
//   4. when one of the wildfire filters changes
//
// This prevents the browser from downloading the entire historical wildfire
// dataset for every map interaction.
// ============================================================================

function MapViewportWatcher({ onViewportChange }) {
  const map = useMapEvents({
    moveend() {
      const bounds = map.getBounds();

      onViewportChange({
        west: bounds.getWest(),
        south: bounds.getSouth(),
        east: bounds.getEast(),
        north: bounds.getNorth(),
      });
    },
  });


  // --------------------------------------------------------------------------
  // REPORT THE CURRENT VIEWPORT
  // --------------------------------------------------------------------------
  //
  // This runs when the map first loads.
  //
  // It also runs whenever onViewportChange changes.
  //
  // Because onViewportChange ultimately depends on the wildfire filter state,
  // changing a filter causes the current map extent to be queried again.
  // --------------------------------------------------------------------------

  useEffect(() => {
    const bounds = map.getBounds();

    onViewportChange({
      west: bounds.getWest(),
      south: bounds.getSouth(),
      east: bounds.getEast(),
      north: bounds.getNorth(),
    });
  }, [map, onViewportChange]);


  // This component performs map logic only.

  return null;
}


// ============================================================================
// MAIN APPLICATION
// ============================================================================

function App() {
  // ==========================================================================
  // WILDFIRE MAP DATA
  // ==========================================================================

  // GeoJSON FeatureCollection currently displayed on the map.

  const [wildfires, setWildfires] = useState(null);


  // Changing this value forces React Leaflet to rebuild the GeoJSON layer.
  //
  // This ensures a fresh API response completely replaces the old wildfire
  // layer.

  const [geoJsonVersion, setGeoJsonVersion] = useState(0);


  // Stores a visible wildfire API error.

  const [error, setError] = useState(null);


  // ==========================================================================
  // FIRE-ZONE REFERENCE DATA
  // ==========================================================================

  // The /api/fire-zones endpoint returns the 32 BC fire zones.
  //
  // Each record contains:
  //
  //   id
  //   zone_id
  //   fire_centre
  //   fire_zone
  //   headquarters
  //
  // We use these records to populate the Fire zone dropdown.

  const [fireZones, setFireZones] = useState([]);


  // Separate error state for loading the dropdown reference data.

  const [fireZonesError, setFireZonesError] = useState(null);


  // ==========================================================================
  // WILDFIRE FILTERS
  // ==========================================================================


  // --------------------------------------------------------------------------
  // CAUSE FILTER
  // --------------------------------------------------------------------------
  //
  // Empty string means no cause restriction.

  const [cause, setCause] = useState('');


  // --------------------------------------------------------------------------
  // MINIMUM YEAR FILTER
  // --------------------------------------------------------------------------
  //
  // Empty string means no lower year restriction.

  const [minYear, setMinYear] = useState('');


  // --------------------------------------------------------------------------
  // MAXIMUM YEAR FILTER
  // --------------------------------------------------------------------------
  //
  // Empty string means no upper year restriction.

  const [maxYear, setMaxYear] = useState('');


  // --------------------------------------------------------------------------
  // MINIMUM FIRE SIZE FILTER
  // --------------------------------------------------------------------------
  //
  // Empty string means no minimum fire-size restriction.

  const [minSize, setMinSize] = useState('');


  // --------------------------------------------------------------------------
  // FIRE-ZONE FILTER
  // --------------------------------------------------------------------------
  //
  // IMPORTANT:
  //
  // The backend does NOT expect the numeric zone_id here.
  //
  // backend/routes/fire-map.js applies:
  //
  //   primary_zone.fire_zone = <parameter>
  //
  // Therefore this value must contain the actual fire-zone name, such as:
  //
  //   Boundary Fire Zone
  //
  // Empty string means all fire zones.

  const [fireZone, setFireZone] = useState('');


  // ==========================================================================
  // NETWORK REQUEST TRACKING
  // ==========================================================================

  // Stores the AbortController for the active wildfire request.
  //
  // If another map/filter request begins before the previous one finishes,
  // the previous request is cancelled.

  const requestControllerRef = useRef(null);


  // ==========================================================================
  // LOAD FIRE-ZONE REFERENCE DATA
  // ==========================================================================

  useEffect(() => {
    const controller = new AbortController();


    async function loadFireZones() {
      try {
        setFireZonesError(null);


        // Vite proxies /api requests to the Express backend on port 3001.

        const response = await fetch(
          '/api/fire-zones',
          {
            signal: controller.signal,
          }
        );


        if (!response.ok) {
          throw new Error(
            `Fire-zone request failed with status ${response.status}.`
          );
        }


        const data = await response.json();


        // The API structure is:
        //
        // {
        //   total: 32,
        //   fireZones: [...]
        // }

        if (!controller.signal.aborted) {
          setFireZones(
            Array.isArray(data.fireZones)
              ? data.fireZones
              : []
          );
        }
      } catch (requestError) {
        if (requestError.name === 'AbortError') {
          return;
        }


        console.error(
          'Failed to load fire zones:',
          requestError
        );


        setFireZonesError(
          requestError.message
        );
      }
    }


    loadFireZones();


    // Cancel the request if App unmounts before it finishes.

    return () => {
      controller.abort();
    };
  }, []);


  // ==========================================================================
  // LOAD WILDFIRES FOR THE CURRENT VIEWPORT
  // ==========================================================================

  const loadWildfiresForViewport = useCallback(
    async (viewport) => {
      // ----------------------------------------------------------------------
      // PREVENT REQUESTS FOR PARTIALLY TYPED YEARS
      // ----------------------------------------------------------------------
      //
      // HTML inputs update after every keystroke.
      //
      // Typing:
      //
      //   2022
      //
      // temporarily produces:
      //
      //   2
      //   20
      //   202
      //   2022
      //
      // The backend correctly rejects incomplete years.
      //
      // We therefore wait until a populated year contains exactly four
      // digits.
      // ----------------------------------------------------------------------

      const minYearIsIncomplete =
        minYear !== '' &&
        !/^\d{4}$/.test(minYear);

      const maxYearIsIncomplete =
        maxYear !== '' &&
        !/^\d{4}$/.test(maxYear);


      if (
        minYearIsIncomplete ||
        maxYearIsIncomplete
      ) {
        return;
      }


      // ----------------------------------------------------------------------
      // CANCEL THE PREVIOUS WILDFIRE REQUEST
      // ----------------------------------------------------------------------

      if (requestControllerRef.current) {
        requestControllerRef.current.abort();
      }


      const controller =
        new AbortController();


      requestControllerRef.current =
        controller;


      // ----------------------------------------------------------------------
      // BUILD THE API QUERY
      // ----------------------------------------------------------------------
      //
      // Every request contains the current Leaflet viewport.
      //
      // Optional filters are only added when they actually contain a value.
      //
      // Example:
      //
      // /api/fire-map
      //   ?west=-121
      //   &south=49
      //   &east=-119
      //   &north=51
      //   &cause=Lightning
      //   &minYear=2000
      //   &maxYear=2022
      //   &minSize=100
      //   &fireZone=Boundary%20Fire%20Zone
      //   &limit=1000
      // ----------------------------------------------------------------------

      const parameters =
        new URLSearchParams({
          west: String(viewport.west),
          south: String(viewport.south),
          east: String(viewport.east),
          north: String(viewport.north),

          // Interactive map safety limit.

          limit: '1000',
        });


      // ----------------------------------------------------------------------
      // CAUSE PARAMETER
      // ----------------------------------------------------------------------

      if (cause) {
        parameters.set(
          'cause',
          cause
        );
      }


      // ----------------------------------------------------------------------
      // MINIMUM YEAR PARAMETER
      // ----------------------------------------------------------------------

      if (minYear) {
        parameters.set(
          'minYear',
          minYear
        );
      }


      // ----------------------------------------------------------------------
      // MAXIMUM YEAR PARAMETER
      // ----------------------------------------------------------------------

      if (maxYear) {
        parameters.set(
          'maxYear',
          maxYear
        );
      }


      // ----------------------------------------------------------------------
      // MINIMUM FIRE SIZE PARAMETER
      // ----------------------------------------------------------------------
      //
      // We compare against an empty string rather than simply using:
      //
      //   if (minSize)
      //
      // because zero is a valid non-negative threshold.

      if (minSize !== '') {
        parameters.set(
          'minSize',
          minSize
        );
      }


      // ----------------------------------------------------------------------
      // FIRE-ZONE PARAMETER
      // ----------------------------------------------------------------------
      //
      // This sends the textual fire-zone name.
      //
      // Example:
      //
      //   fireZone=Boundary Fire Zone
      //
      // URLSearchParams automatically handles URL encoding.

      if (fireZone) {
        parameters.set(
          'fireZone',
          fireZone
        );
      }


      try {
        setError(null);


        // --------------------------------------------------------------------
        // REQUEST FILTERED WILDFIRE GEOJSON
        // --------------------------------------------------------------------

        const response = await fetch(
          `/api/fire-map?${parameters.toString()}`,
          {
            signal: controller.signal,
          }
        );


        if (!response.ok) {
          throw new Error(
            `Wildfire request failed with status ${response.status}.`
          );
        }


        const data =
          await response.json();


        // --------------------------------------------------------------------
        // UPDATE THE MAP
        // --------------------------------------------------------------------

        if (!controller.signal.aborted) {
          setWildfires(data);


          setGeoJsonVersion(
            (currentVersion) =>
              currentVersion + 1
          );


          // ------------------------------------------------------------------
          // DEVELOPMENT OUTPUT
          // ------------------------------------------------------------------
          //
          // Keep this visible while the application is under development.
          //
          // It lets us verify:
          //
          //   matched count
          //   returned count
          //   truncation
          //   filters received by Express

          console.log(
            'Wildfire viewport response:',
            {
              matched:
                data.matched,

              returned:
                data.returned,

              truncated:
                data.truncated,

              filters:
                data.filters,
            }
          );
        }
      } catch (requestError) {
        // Ignore intentional request cancellation.

        if (
          requestError.name ===
          'AbortError'
        ) {
          return;
        }


        console.error(
          'Failed to load wildfire map data:',
          requestError
        );


        setError(
          requestError.message
        );
      }
    },


    // A change to any filter creates a new version of this callback.
    //
    // MapViewportWatcher receives the new callback and reports the current map
    // bounds again, which automatically refreshes the wildfire layer.

    [
      cause,
      minYear,
      maxYear,
      minSize,
      fireZone,
    ]
  );


  // ==========================================================================
  // MAP VIEWPORT CHANGE HANDLER
  // ==========================================================================

  const handleViewportChange = useCallback(
    (viewport) => {
      console.log(
        'Map viewport changed:',
        viewport
      );


      loadWildfiresForViewport(
        viewport
      );
    },

    [loadWildfiresForViewport]
  );


  // ==========================================================================
  // APPLICATION INTERFACE
  // ==========================================================================

  return (
    <MapContainer
      // Approximate geographic centre of British Columbia.

      center={[53.7, -127.6]}


      // Province-scale initial view.

      zoom={5}


      // Fill the browser viewport.

      style={{
        height: '100vh',
        width: '100%',
      }}
    >
      {/* ================================================================== */}
      {/* BASEMAP                                                            */}
      {/* ================================================================== */}

      <TileLayer
        attribution="&copy; OpenStreetMap contributors"
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />


      {/* ================================================================== */}
      {/* VIEWPORT WATCHER                                                   */}
      {/* ================================================================== */}

      <MapViewportWatcher
        onViewportChange={
          handleViewportChange
        }
      />


      {/* ================================================================== */}
      {/* WILDFIRE FILTER PANEL                                              */}
      {/* ================================================================== */}

      <div
        style={{
          position: 'absolute',
          top: '12px',
          right: '12px',
          zIndex: 1000,
          width: '240px',
          background: 'white',
          padding: '14px',
          borderRadius: '6px',
          boxShadow:
            '0 1px 5px rgba(0, 0, 0, 0.35)',
          fontFamily:
            'Arial, sans-serif',
        }}
      >
        {/* ---------------------------------------------------------------- */}
        {/* FILTER PANEL TITLE                                               */}
        {/* ---------------------------------------------------------------- */}

        <div
          style={{
            fontSize: '16px',
            fontWeight: 'bold',
            marginBottom: '14px',
          }}
        >
          Wildfire Filters
        </div>


        {/* ---------------------------------------------------------------- */}
        {/* CAUSE FILTER                                                     */}
        {/* ---------------------------------------------------------------- */}

        <div
          style={{
            marginBottom: '14px',
          }}
        >
          <label
            htmlFor="cause-filter"
            style={{
              display: 'block',
              fontSize: '13px',
              fontWeight: 'bold',
              marginBottom: '5px',
            }}
          >
            Cause
          </label>

          <select
            id="cause-filter"
            value={cause}
            onChange={(event) => {
              setCause(
                event.target.value
              );
            }}
            style={{
              width: '100%',
              padding: '7px',
              fontSize: '14px',
            }}
          >
            <option value="">
              All causes
            </option>

            <option value="Person">
              Person
            </option>

            <option value="Lightning">
              Lightning
            </option>

            <option value="Unknown">
              Unknown
            </option>
          </select>
        </div>


        {/* ---------------------------------------------------------------- */}
        {/* YEAR RANGE FILTER                                                */}
        {/* ---------------------------------------------------------------- */}

        <div
          style={{
            marginBottom: '14px',
          }}
        >
          <div
            style={{
              display: 'block',
              fontSize: '13px',
              fontWeight: 'bold',
              marginBottom: '5px',
            }}
          >
            Fire year
          </div>


          <div
            style={{
              display: 'flex',
              gap: '8px',
            }}
          >
            {/* ------------------------------------------------------------ */}
            {/* MINIMUM / FROM YEAR                                          */}
            {/* ------------------------------------------------------------ */}

            <div
              style={{
                flex: 1,
              }}
            >
              <label
                htmlFor="min-year-filter"
                style={{
                  display: 'block',
                  fontSize: '12px',
                  marginBottom: '4px',
                }}
              >
                From
              </label>

              <input
                id="min-year-filter"
                type="number"
                min="1917"
                max="2022"
                placeholder="1917"
                value={minYear}
                onChange={(event) => {
                  setMinYear(
                    event.target.value
                  );
                }}
                style={{
                  width: '100%',
                  padding: '7px',
                  fontSize: '14px',
                }}
              />
            </div>


            {/* ------------------------------------------------------------ */}
            {/* MAXIMUM / TO YEAR                                            */}
            {/* ------------------------------------------------------------ */}

            <div
              style={{
                flex: 1,
              }}
            >
              <label
                htmlFor="max-year-filter"
                style={{
                  display: 'block',
                  fontSize: '12px',
                  marginBottom: '4px',
                }}
              >
                To
              </label>

              <input
                id="max-year-filter"
                type="number"
                min="1917"
                max="2022"
                placeholder="2022"
                value={maxYear}
                onChange={(event) => {
                  setMaxYear(
                    event.target.value
                  );
                }}
                style={{
                  width: '100%',
                  padding: '7px',
                  fontSize: '14px',
                }}
              />
            </div>
          </div>
        </div>


        {/* ---------------------------------------------------------------- */}
        {/* MINIMUM FIRE SIZE FILTER                                         */}
        {/* ---------------------------------------------------------------- */}

        <div
          style={{
            marginBottom: '14px',
          }}
        >
          <label
            htmlFor="min-size-filter"
            style={{
              display: 'block',
              fontSize: '13px',
              fontWeight: 'bold',
              marginBottom: '5px',
            }}
          >
            Minimum size (ha)
          </label>

          <input
            id="min-size-filter"
            type="number"
            min="0"
            step="any"
            placeholder="No minimum"
            value={minSize}
            onChange={(event) => {
              setMinSize(
                event.target.value
              );
            }}
            style={{
              width: '100%',
              padding: '7px',
              fontSize: '14px',
            }}
          />
        </div>


        {/* ---------------------------------------------------------------- */}
        {/* FIRE-ZONE FILTER                                                 */}
        {/* ---------------------------------------------------------------- */}

        <div>
          <label
            htmlFor="fire-zone-filter"
            style={{
              display: 'block',
              fontSize: '13px',
              fontWeight: 'bold',
              marginBottom: '5px',
            }}
          >
            Fire zone
          </label>


          <select
            id="fire-zone-filter"
            value={fireZone}
            onChange={(event) => {
              setFireZone(
                event.target.value
              );
            }}
            style={{
              width: '100%',
              padding: '7px',
              fontSize: '14px',
            }}
          >
            {/* Empty value means no fire-zone restriction. */}

            <option value="">
              All fire zones
            </option>


            {/* ------------------------------------------------------------ */}
            {/* FIRE-ZONE OPTIONS                                            */}
            {/* ------------------------------------------------------------ */}
            //
            // IMPORTANT:
            //
            // The option value is zone.fire_zone because that is the text
            // expected by /api/fire-map.
            //
            // The Fire Centre is also displayed to give the user useful
            // administrative context.

            {fireZones.map(
              (zone) => (
                <option
                  key={zone.id}
                  value={zone.fire_zone}
                >
                  {zone.fire_zone}
                  {' — '}
                  {zone.fire_centre}
                </option>
              )
            )}
          </select>


          {/* -------------------------------------------------------------- */}
          {/* FIRE-ZONE REFERENCE-DATA ERROR                                 */}
          {/* -------------------------------------------------------------- */}

          {fireZonesError && (
            <div
              style={{
                marginTop: '5px',
                fontSize: '11px',
                color: '#b91c1c',
              }}
            >
              Unable to load fire zones.
            </div>
          )}
        </div>
      </div>


      {/* ================================================================== */}
      {/* HISTORICAL WILDFIRE POLYGONS                                       */}
      {/* ================================================================== */}

      {wildfires && (
        <GeoJSON
          // Rebuild the Leaflet layer whenever new GeoJSON arrives.

          key={geoJsonVersion}


          // FeatureCollection returned by /api/fire-map.

          data={wildfires}


          // Temporary common wildfire symbology.
          //
          // Later we can style features based on:
          //
          //   fire cause
          //   fire year
          //   selection state
          //   interaction state

          style={{
            color: '#b91c1c',
            weight: 1,
            fillColor: '#ef4444',
            fillOpacity: 0.35,
          }}
        />
      )}


      {/* ================================================================== */}
      {/* WILDFIRE API ERROR MESSAGE                                         */}
      {/* ================================================================== */}

      {error && (
        <div
          style={{
            position: 'absolute',
            top: '10px',
            left: '50px',
            zIndex: 1000,
            background: 'white',
            padding: '8px 12px',
            borderRadius: '4px',
            boxShadow:
              '0 1px 5px rgba(0, 0, 0, 0.25)',
            fontFamily:
              'Arial, sans-serif',
          }}
        >
          Failed to load wildfire data: {error}
        </div>
      )}
    </MapContainer>
  );
}


export default App;