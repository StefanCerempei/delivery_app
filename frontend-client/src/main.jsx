import React from 'react'
import ReactDOM from 'react-dom/client'
// Fonturi găzduite pe serverul nostru (nu de pe Google): niciun IP de vizitator nu ajunge la Google
import '@fontsource-variable/bricolage-grotesque/opsz.css'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import App from './App.jsx'
import { initAnalytics } from './utils/analytics'
import { reloadForNewVersion } from './components/AppErrorBoundary'

// Vite: un fișier al unei pagini nu s-a putut încărca (deploy nou peste un tab vechi) → reîncărcăm o dată
window.addEventListener('vite:preloadError', (event) => {
    if (reloadForNewVersion()) event.preventDefault()
})

initAnalytics()

ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
        <App />
    </React.StrictMode>,
)