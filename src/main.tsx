import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles/global.css'
import './styles/landing.css'
import './styles/design.css'
import './styles/desktop.css'

if (/\bElectron\//.test(navigator.userAgent)) {
  document.documentElement.classList.add('desktop-client')
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
