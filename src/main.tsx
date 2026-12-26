import '@/styles/index.css'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { config } from './config'

document.title = config.title

window.addEventListener('contextmenu', (event) => event.preventDefault(), true)
window.addEventListener(
  'keydown',
  (event) => {
    if (event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'r') {
      event.preventDefault()
    }
  },
  true,
)

createRoot(document.getElementById('root')!).render(<App />)
