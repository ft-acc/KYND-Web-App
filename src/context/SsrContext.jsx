import { createContext, useContext } from 'react'

const SsrContext = createContext({
  seoCollector: null,
  initialData: null,
})

export function SsrProvider({ seoCollector = null, initialData = null, children }) {
  return (
    <SsrContext.Provider value={{ seoCollector, initialData }}>
      {children}
    </SsrContext.Provider>
  )
}

export function useSsrContext() {
  return useContext(SsrContext)
}

export function getInitialData() {
  if (typeof window !== 'undefined' && window.__INITIAL_DATA__) {
    return window.__INITIAL_DATA__
  }
  return null
}
