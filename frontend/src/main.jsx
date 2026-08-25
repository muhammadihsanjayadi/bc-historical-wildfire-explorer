// React entry point.
// This mounts the single App component into the <div id="root"> defined in index.html.
// StrictMode enables additional development-time checks.

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
