import { createApp, watch } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { LocalRouteRepository } from './services/persistence/localRouteRepository'
import { createActiveRouteAutosave, restoreActiveRoute } from './services/persistence/activeRoutePersistence'
import { useRouteStore } from './stores/routeStore'
import 'maplibre-gl/dist/maplibre-gl.css'
import './style.css'

// The main entry point for the web application. 
// This file sets up the Vue application, integrates Pinia for state
// management, and handles the restoration and autosaving of the active route.
async function bootstrapApplication() {
  const app = createApp(App)
  const pinia = createPinia()
  app.use(pinia)
  const routeStore = useRouteStore(pinia)
  app.provide('erp-demo-route', JSON.stringify(routeStore.route))
  const repository = new LocalRouteRepository()
  // Both local and hosted modes currently own their working route in the browser.
  await restoreActiveRoute(repository, route => {
    routeStore.route = route
    routeStore.setNotice(`Restored “${route.name}” from this browser.`)
  }, message => routeStore.setNotice(message))
  const autosave = createActiveRouteAutosave(repository, () => routeStore.route, message => routeStore.setNotice(message))
  watch(() => routeStore.route, autosave.schedule, { deep: true, flush: 'sync' })
  window.addEventListener('pagehide', () => { void autosave.flush() })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void autosave.flush()
  })
  app.mount('#app')
}
void bootstrapApplication()
