import { useEffect, useState } from 'react';
import {
  GeoJSON,
  MapContainer,
  TileLayer,
} from 'react-leaflet';

import 'leaflet/dist/leaflet.css';

function App() {
  const [wildfires, setWildfires] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    async function loadWildfires() {
      try {
        // Request wildfire GeoJSON through the Vite /api proxy.
        //
        // We are deliberately limiting the first map test to 250 fires.
        // Later, the map will request fires according to the visible
        // map extent instead of downloading the entire dataset at once.
        const response = await fetch('/api/fire-map?limit=250');

        if (!response.ok) {
          throw new Error(
            `Wildfire request failed with status ${response.status}.`
          );
        }

        const data = await response.json();

        setWildfires(data);
      } catch (requestError) {
        console.error(
          'Failed to load wildfire map data:',
          requestError
        );

        setError(requestError.message);
      }
    }

    loadWildfires();
  }, []);

  return (
    <MapContainer
      center={[53.7, -127.6]}
      zoom={5}
      style={{
        height: '100vh',
        width: '100%',
      }}
    >
      <TileLayer
        attribution="&copy; OpenStreetMap contributors"
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />

      {wildfires && (
        <GeoJSON
          data={wildfires}
          style={{
            color: '#b91c1c',
            weight: 1,
            fillColor: '#ef4444',
            fillOpacity: 0.35,
          }}
        />
      )}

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
          }}
        >
          Failed to load wildfire data: {error}
        </div>
      )}
    </MapContainer>
  );
}

export default App;