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
// Its job is to report the geographic area that is currently visible on the
// map.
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
// This keeps the frontend from downloading all 23,306 wildfire polygons every
// time the application loads.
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
  // This runs once when the map first loads.
  //
  // It also runs whenever onViewportChange changes.
  //
  // Because onViewportChange ultimately depends on the wildfire filter state,
  // changing a filter causes the currently visible map extent to be queried
  // again automatically.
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
  // It does not render anything visible.

  return null;
}


// ============================================================================
// MAIN APPLICATION
// ============================================================================

function App() {
  // ==========================================================================
  // WILDFIRE MAP DATA
  // ==========================================================================

  // Stores the GeoJSON FeatureCollection currently displayed on the map.

  const [wildfires, setWildfires] = useState(null);


  // Changing this value forces React Leaflet to recreate the GeoJSON layer.
  //
  // This ensures that each new API response completely replaces the previous
  // wildfire layer rather than leaving stale features behind.

  const [geoJsonVersion, setGeoJsonVersion] = useState(0);


  // Stores a visible error message if the wildfire request fails.

  const [error, setError] = useState(null);


  // ==========================================================================
  // WILDFIRE FILTERS
  // ==========================================================================


  // --------------------------------------------------------------------------
  // CAUSE FILTER
  // --------------------------------------------------------------------------
  //
  // Empty string means:
  //
  //   no cause restriction
  //
  // The historical wildfire dataset contains three categories:
  //
  //   Person
  //   Lightning
  //   Unknown

  const [cause, setCause] = useState('');


  // --------------------------------------------------------------------------
  // MINIMUM YEAR FILTER
  // --------------------------------------------------------------------------
  //
  // Empty string means:
  //
  //   no lower year restriction
  //
  // Example:
  //
  //   From = 2000
  //   To   = blank
  //
  // means:
  //
  //   show fires from 2000 onward

  const [minYear, setMinYear] = useState('');


  // --------------------------------------------------------------------------
  // MAXIMUM YEAR FILTER
  // --------------------------------------------------------------------------
  //
  // Empty string means:
  //
  //   no upper year restriction
  //
  // Example:
  //
  //   From = blank
  //   To   = 2000
  //
  // means:
  //
  //   show fires through 2000

  const [maxYear, setMaxYear] = useState('');


  // --------------------------------------------------------------------------
  // MINIMUM FIRE SIZE FILTER
  // --------------------------------------------------------------------------
  //
  // Empty string means:
  //
  //   no minimum fire-size restriction
  //
  // Example:
  //
  //   Minimum size = 100
  //
  // means:
  //
  //   only return wildfire polygons with size_ha >= 100
  //
  // We keep this as a string because HTML input controls naturally return
  // strings. The backend performs the final numeric parsing and validation.
  //
  // Decimal values are also allowed because wildfire sizes in the source
  // dataset are not limited to whole hectares.

  const [minSize, setMinSize] = useState('');


  // ==========================================================================
  // NETWORK REQUEST TRACKING
  // ==========================================================================

  // Stores the AbortController associated with the currently active wildfire
  // request.
  //
  // If the user pans, zooms, or changes a filter before the previous request
  // finishes, the older request is cancelled.
  //
  // This prevents stale responses from overwriting newer map results.

  const requestControllerRef = useRef(null);


  // ==========================================================================
  // LOAD WILDFIRES FOR THE CURRENT VIEWPORT
  // ==========================================================================

  const loadWildfiresForViewport = useCallback(
    async (viewport) => {
      // ----------------------------------------------------------------------
      // PREVENT REQUESTS FOR PARTIALLY TYPED YEARS
      // ----------------------------------------------------------------------
      //
      // React updates an input after every keystroke.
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
      // The backend correctly rejects the first three values because they are
      // not valid wildfire years.
      //
      // We therefore wait until a populated year contains exactly four digits.
      //
      // Empty year fields remain valid because an empty field simply means that
      // the corresponding year boundary is not being used.
      // ----------------------------------------------------------------------

      const minYearIsIncomplete =
        minYear !== '' && !/^\d{4}$/.test(minYear);

      const maxYearIsIncomplete =
        maxYear !== '' && !/^\d{4}$/.test(maxYear);


      if (minYearIsIncomplete || maxYearIsIncomplete) {
        return;
      }


      // ----------------------------------------------------------------------
      // CANCEL THE PREVIOUS REQUEST
      // ----------------------------------------------------------------------

      if (requestControllerRef.current) {
        requestControllerRef.current.abort();
      }


      // Create a controller for the new request.

      const controller = new AbortController();

      requestControllerRef.current = controller;


      // ----------------------------------------------------------------------
      // BUILD THE API QUERY
      // ----------------------------------------------------------------------
      //
      // Every wildfire-map request contains the current Leaflet extent.
      //
      // Depending on the selected controls, a request might look like:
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
      //   &limit=1000
      //
      // Optional filters are omitted entirely when their corresponding input
      // is blank.
      // ----------------------------------------------------------------------

      const parameters = new URLSearchParams({
        west: String(viewport.west),
        south: String(viewport.south),
        east: String(viewport.east),
        north: String(viewport.north),

        // --------------------------------------------------------------------
        // MAP RESPONSE SAFETY LIMIT
        // --------------------------------------------------------------------
        //
        // We currently restrict each interactive map response to a maximum of
        // 1,000 wildfire features.
        //
        // The API still reports how many records matched the query, so we know
        // when a map response has been truncated.
        //
        // Later we may replace or supplement this with additional
        // scale-dependent behaviour.

        limit: '1000',
      });


      // ----------------------------------------------------------------------
      // CAUSE PARAMETER
      // ----------------------------------------------------------------------

      if (cause) {
        parameters.set('cause', cause);
      }


      // ----------------------------------------------------------------------
      // MINIMUM YEAR PARAMETER
      // ----------------------------------------------------------------------

      if (minYear) {
        parameters.set('minYear', minYear);
      }


      // ----------------------------------------------------------------------
      // MAXIMUM YEAR PARAMETER
      // ----------------------------------------------------------------------

      if (maxYear) {
        parameters.set('maxYear', maxYear);
      }


      // ----------------------------------------------------------------------
      // MINIMUM FIRE SIZE PARAMETER
      // ----------------------------------------------------------------------
      //
      // Blank:
      //
      //   no size restriction
      //
      // 100:
      //
      //   size_ha >= 100
      //
      // We deliberately check against an empty string instead of using:
      //
      //   if (minSize)
      //
      // because a minimum size of 0 is conceptually a valid value.

      if (minSize !== '') {
        parameters.set('minSize', minSize);
      }


      try {
        // Remove an old error before beginning a fresh request.

        setError(null);


        // --------------------------------------------------------------------
        // REQUEST FILTERED WILDFIRE GEOJSON
        // --------------------------------------------------------------------
        //
        // Vite proxies requests beginning with /api to the Express backend
        // running on localhost:3001.

        const response = await fetch(
          `/api/fire-map?${parameters.toString()}`,
          {
            signal: controller.signal,
          }
        );


        // Convert an unsuccessful HTTP response into a JavaScript error.

        if (!response.ok) {
          throw new Error(
            `Wildfire request failed with status ${response.status}.`
          );
        }


        // Parse the JSON returned by Express.

        const data = await response.json();


        // --------------------------------------------------------------------
        // UPDATE THE MAP
        // --------------------------------------------------------------------
        //
        // Only update React state if this request was not cancelled.

        if (!controller.signal.aborted) {
          setWildfires(data);


          // Force React Leaflet to rebuild the GeoJSON layer.

          setGeoJsonVersion(
            (currentVersion) => currentVersion + 1
          );


          // ------------------------------------------------------------------
          // DEVELOPMENT OUTPUT
          // ------------------------------------------------------------------
          //
          // We are intentionally keeping this while the application is under
          // development.
          //
          // It lets us verify:
          //
          //   how many fires matched
          //   how many were returned
          //   whether the result was truncated
          //   which filters reached the backend

          console.log(
            'Wildfire viewport response:',
            {
              matched: data.matched,
              returned: data.returned,
              truncated: data.truncated,
              filters: data.filters,
            }
          );
        }
      } catch (requestError) {
        // --------------------------------------------------------------------
        // IGNORE INTENTIONAL REQUEST CANCELLATION
        // --------------------------------------------------------------------
        //
        // AbortError simply means a newer viewport or filter request replaced
        // an older request.

        if (requestError.name === 'AbortError') {
          return;
        }


        // Keep detailed information in the browser development console.

        console.error(
          'Failed to load wildfire map data:',
          requestError
        );


        // Store a simpler message for the visible error box.

        setError(requestError.message);
      }
    },


    // Changing any of these values creates a new version of the wildfire
    // request function.
    //
    // That change propagates to MapViewportWatcher, which immediately reports
    // the current map bounds again.
    //
    // The visible wildfire layer therefore refreshes automatically whenever a
    // filter changes.

    [
      cause,
      minYear,
      maxYear,
      minSize,
    ]
  );


  // ==========================================================================
  // MAP VIEWPORT CHANGE HANDLER
  // ==========================================================================

  const handleViewportChange = useCallback(
    (viewport) => {
      // Temporary development output.

      console.log(
        'Map viewport changed:',
        viewport
      );


      // Request wildfire data for the reported extent.

      loadWildfiresForViewport(viewport);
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


      // Make the Leaflet map fill the browser viewport.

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
        onViewportChange={handleViewportChange}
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
          boxShadow: '0 1px 5px rgba(0, 0, 0, 0.35)',
          fontFamily: 'Arial, sans-serif',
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
              setCause(event.target.value);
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
                  setMinYear(event.target.value);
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
                  setMaxYear(event.target.value);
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

        <div>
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

            // Wildfire size cannot meaningfully be negative.

            min="0"


            // The dataset contains decimal hectare values, so allow decimals.

            step="any"


            // This is only a visual hint.
            // It does not apply a filter until the user actually types a value.

            placeholder="No minimum"


            // Current React state.

            value={minSize}


            // Update the filter whenever the user changes the value.

            onChange={(event) => {
              setMinSize(event.target.value);
            }}


            style={{
              width: '100%',
              padding: '7px',
              fontSize: '14px',
            }}
          />
        </div>
      </div>


      {/* ================================================================== */}
      {/* HISTORICAL WILDFIRE POLYGONS                                       */}
      {/* ================================================================== */}

      {wildfires && (
        <GeoJSON
          // Recreate the Leaflet layer whenever fresh GeoJSON arrives.

          key={geoJsonVersion}


          // FeatureCollection returned by /api/fire-map.

          data={wildfires}


          // Temporary common wildfire symbology.
          //
          // Later we can introduce more meaningful styling based on things
          // such as:
          //
          //   fire cause
          //   fire year
          //   selected wildfire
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
      {/* API ERROR MESSAGE                                                  */}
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
            boxShadow: '0 1px 5px rgba(0, 0, 0, 0.25)',
            fontFamily: 'Arial, sans-serif',
          }}
        >
          Failed to load wildfire data: {error}
        </div>
      )}
    </MapContainer>
  );
}


export default App;