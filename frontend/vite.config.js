import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Vite handles the frontend development server and production build.
// During local development, requests beginning with /api are forwarded to the Express backend on port 3001 so frontend code can use relative API URLs.
export default defineConfig({
  plugins: [react()],

  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
});
