import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import AppRoot from './AppRoot.jsx'
import { getInitialData } from './context/SsrContext.jsx'

/* Ionic core CSS — required.
   NOTE: structure.css is intentionally NOT imported because it sets
   html/body { height:100%; overflow:hidden; position:fixed } which is
   only appropriate for full Ionic shells (IonApp + IonContent). We use
   Ionic as a UI layer inside a normal scrollable page. */
import '@ionic/react/css/core.css'
import '@ionic/react/css/normalize.css'
import '@ionic/react/css/typography.css'

/* Ionic optional utility CSS */
import '@ionic/react/css/padding.css'
import '@ionic/react/css/float-elements.css'
import '@ionic/react/css/text-alignment.css'
import '@ionic/react/css/text-transformation.css'
import '@ionic/react/css/flex-utils.css'
import '@ionic/react/css/display.css'

import './index.css'
import { initNative } from './native.js'

// Ionic's JS is initialised in src/lib/ionic.js, which only the Ionic-based
// pages import, so @ionic/react stays out of this entry chunk.
initNative()

const container = document.getElementById('root')
const initialData = getInitialData()
const tree = (
  <React.StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '') || undefined}>
      <AppRoot initialData={initialData} />
    </BrowserRouter>
  </React.StrictMode>
)

// Hydrate when the server pre-rendered HTML into #root; otherwise mount fresh
// (dev server, Capacitor native shell, or static fallback).
const hasSsrMarkup =
  container.hasChildNodes() &&
  !(container.childNodes.length === 1 && container.firstChild.nodeType === 8)

if (hasSsrMarkup) {
  ReactDOM.hydrateRoot(container, tree)
} else {
  ReactDOM.createRoot(container).render(tree)
}
