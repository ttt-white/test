import '@/styles/index.css'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { config } from './config'
import { isWindows } from './lib/platform'

document.title = config.title

window.addEventListener('contextmenu', (event) => event.preventDefault(), true)
window.addEventListener(
  'keydown',
  (event) => {
    const reload = (isWindows ? event.ctrlKey && !event.metaKey : event.metaKey && !event.ctrlKey) && event.key.toLowerCase() === 'r'
    if (!event.altKey && !event.shiftKey && (reload || (isWindows && event.key === 'F5'))) {
      event.preventDefault()
    }
  },
  true,
)

createRoot(document.getElementById('root')!).render(<App />)
