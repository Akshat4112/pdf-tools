import { SITE_BASE } from './lib/siteConfig.ts'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { loadLocale, localeForPath } from './i18n'

const root = document.getElementById('root')!
const render = () => createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

const locale = localeForPath(window.location.pathname)
const pending = loadLocale(locale)
if (pending) void pending.then(render, () => {
  const alert = document.createElement('main')
  alert.id = 'main-content'
  alert.setAttribute('role', 'alert')
  const link = document.createElement('a')
  link.href = SITE_BASE
  link.hreflang = 'en'
  link.textContent = locale === 'es' ? 'Abrir herramientas en inglés' : 'Englische Werkzeuge öffnen'
  alert.append(locale === 'es' ? 'No se pudo cargar el idioma. Recarga esta página o abre la versión en inglés. ' : 'Die Sprache konnte nicht geladen werden. Lade die Seite neu oder öffne die englische Version. ', link)
  root.replaceChildren(alert)
})
else render()
