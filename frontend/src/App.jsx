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
// It reports the geographic bounds currently visible to the user:
//
//   west
//   south
//   east
//   north
//
// These coordinates are sent to our /api/fire-map endpoint so PostGIS only
// returns wildfire polygons that intersect the visible map extent.
//
// The bounds are reported:
//
//   1. when the map initially loads
//   2. whenever the user finishes panning
//   3. whenever the user finishes zooming
//   4. whenever a wildfire filter changes
//
// The last behaviour happens because onViewportChange changes whenever one
// of our filter-dependent request functions changes.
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
  // REPORT THE CURRENT EXTENT
  // --------------------------------------------------------------------------
  //
  // This runs when the component first loads.
  //
  // It also runs again whenever onViewportChange changes. Because
  // onViewportChange ultimately depends on our wildfire filters, changing a
  // filter causes the current map extent to be queried again automatically.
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
  // It does not render any visible interface.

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


  // Incrementing this value forces React Leaflet to rebuild the GeoJSON layer
  // whenever a fresh API response arrives.

  const [geoJsonVersion, setGeoJsonVersion] = useState(0);


  // Stores a message if the wildfire request fails.

  const [error, setError] = useState(null);


  // ==========================================================================
  // WILDFIRE FILTERS
  // ==========================================================================


  // --------------------------------------------------------------------------
  // CAUSE
  // --------------------------------------------------------------------------
  //
  // Empty string = no cause restriction.
  //
  // The historical wildfire dataset contains:
  //
  //   Person
  //   Lightning
  //   Unknown

  const [cause, setCause] = useState('');


  // --------------------------------------------------------------------------
  // MINIMUM YEAR
  // --------------------------------------------------------------------------
  //
  // Empty string = no lower year restriction.
  //
  // Examples:
  //
  //   2000 + blank maximum
  //   means:
  //   "show fires from 2000 onward"
  //
  // The historical dataset currently spans 1917 through 2022.

  const [minYear, setMinYear] = useState('');


  // --------------------------------------------------------------------------
  // MAXIMUM YEAR
  // --------------------------------------------------------------------------
  //
  // Empty string = no upper year restriction.
  //
  // Example:
  //
  //   blank minimum + 2000
  //   means:
  //   "show fires up to and including 2000"

  const [maxYear, setMaxYear] = useState('');


  // ==========================================================================
  // NETWORK REQUEST TRACKING
  // ==========================================================================

  // Stores the AbortController associated with the current wildfire request.
  //
  // If the user pans, zooms, or changes filters while an older request is
  // still running, we cancel the older request before starting the new one.
  //
  // This prevents stale responses from overwriting newer map data.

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
      // HTML input fields update React state after every keystroke.
      //
      // Therefore, when the user types:
      //
      //   2022
      //
      // React temporarily sees:
      //
      //   2
      //   20
      //   202
      //   2022
      //
      // Previously, the first three temporary values were immediately sent to
      // the API. The backend correctly rejected them because they are not
      // sensible wildfire years, producing temporary 400 responses.
      //
      // We now wait until a non-empty year contains exactly four digits before
      // requesting wildfire data.
      //
      // Importantly, an EMPTY value remains completely valid.
      //
      // This means all of these still work:
      //
      //   From 2000 | To blank
      //   From blank | To 2000
      //   From 2000 | To 2022
      //   From blank | To blank
      // ----------------------------------------------------------------------

      const minYearIsIncomplete =
        minYear !== '' && !/^\d{4}$/.test(minYear);

      const maxYearIsIncomplete =
        maxYear !== '' && !/^\d{4}$/.test(maxYear);


      // If either populated field is still incomplete, wait for the user to
      // finish entering the year.

      if (minYearIsIncomplete || maxYearIsIncomplete) {
        return;
      }


      // ----------------------------------------------------------------------
      // CANCEL ANY PREVIOUS REQUEST
      // ----------------------------------------------------------------------

      if (requestControllerRef.current) {
        requestControllerRef.current.abort();
      }


      // Create a controller for the request we are about to send.

      const controller = new AbortController();

      requestControllerRef.current = controller;


      // ----------------------------------------------------------------------
      // BUILD THE API QUERY
      // ----------------------------------------------------------------------
      //
      // Every request includes the visible Leaflet extent.
      //
      // A complete request might look conceptually like:
      //
      // /api/fire-map
      //   ?west=-121
      //   &south=49
      //   &east=-119
      //   &north=51
      //   &cause=Lightning
      //   &minYear=2000
      //   &maxYear=2022
      //   &limit=1000
      //
      // Optional filters are omitted entirely if the corresponding control is
      // blank.
      // ----------------------------------------------------------------------

      const parameters = new URLSearchParams({
        west: String(viewport.west),
        south: String(viewport.south),
        east: String(viewport.east),
        north: String(viewport.north),

        // Interactive-map safety limit.
        //
        // This prevents very large GeoJSON responses when the visible extent
        // contains thousands of historical fires.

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
      //
      // A blank minimum year means there is no lower bound.

      if (minYear) {
        parameters.set('minYear', minYear);
      }


      // ----------------------------------------------------------------------
      // MAXIMUM YEAR PARAMETER
      // ----------------------------------------------------------------------
      //
      // A blank maximum year means there is no upper bound.

      if (maxYear) {
        parameters.set('maxYear', maxYear);
      }


      try {
        // Clear an old error before starting a fresh request.

        setError(null);


        // --------------------------------------------------------------------
        // REQUEST FILTERED GEOJSON
        // --------------------------------------------------------------------
        //
        // Vite proxies requests beginning with /api to our Express backend on
        // localhost:3001.

        const response = await fetch(
          `/api/fire-map?${parameters.toString()}`,
          {
            signal: controller.signal,
          }
        );


        // Any HTTP response outside the successful range becomes an error.

        if (!response.ok) {
          throw new Error(
            `Wildfire request failed with status ${response.status}.`
          );
        }


        // Parse the JSON response returned by Express.

        const data = await response.json();


        // --------------------------------------------------------------------
        // UPDATE THE MAP
        // --------------------------------------------------------------------
        //
        // Only update React state if this request has not been superseded by a
        // newer request.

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
          // This remains useful while we build the explorer because it lets us
          // verify that the UI filters are reaching the API correctly.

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
        // AbortError simply means a newer viewport/filter request replaced the
        // previous request.

        if (requestError.name === 'AbortError') {
          return;
        }


        // Keep detailed information available in the development console.

        console.error(
          'Failed to load wildfire map data:',
          requestError
        );


        // Store a simpler message for the visible map error box.

        setError(requestError.message);
      }
    },


    // Changing any of these values creates a new version of the request
    // function.
    //
    // That eventually causes MapViewportWatcher to report the current map
    // extent again, automatically refreshing the wildfire layer.

    [
      cause,
      minYear,
      maxYear,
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


      // Request wildfire data for this extent.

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


      // Province-scale initial zoom.

      zoom={5}


      // Make the Leaflet map fill the browser.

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
      {/* MAP VIEWPORT WATCHER                                               */}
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
        {/* PANEL TITLE                                                      */}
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

        <div>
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
      </div>


      {/* ================================================================== */}
      {/* HISTORICAL WILDFIRE POLYGONS                                       */}
      {/* ================================================================== */}

      {wildfires && (
        <GeoJSON
          // Recreate the layer whenever fresh GeoJSON arrives.

          key={geoJsonVersion}


          // GeoJSON FeatureCollection returned by /api/fire-map.

          data={wildfires}


          // Temporary common wildfire symbology.
          //
          // Later we can replace this with styling based on cause, year,
          // selection state, or another meaningful wildfire characteristic.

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