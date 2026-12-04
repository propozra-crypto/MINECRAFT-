import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'
import { getAtlasCanvas } from './game/textures'

// Warm the procedural atlas before the first frame so the menu icons are ready.
getAtlasCanvas()

const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('Root element #root not found')

// Prevent iOS double-tap zoom / long-press callout inside the game surface.
document.addEventListener('gesturestart', (event) => event.preventDefault())
document.addEventListener('contextmenu', (event) => {
  if ((event.target as HTMLElement)?.closest('.game-root')) event.preventDefault()
})

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
