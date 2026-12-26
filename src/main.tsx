import '@/styles/index.css'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { config } from './config'

document.title = config.title

createRoot(document.getElementById('root')!).render(<App />)
