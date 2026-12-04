import React from 'react'
import App from './App.jsx'
import { SsrProvider } from './context/SsrContext.jsx'
import { CartProvider } from './context/CartContext.jsx'
import { AuthProvider } from './context/AuthContext.jsx'
import { BookingsProvider } from './context/BookingsContext.jsx'
import { ProfileProvider } from './context/ProfileContext.jsx'
import { ServicesProvider } from './context/ServicesContext.jsx'
import { LanguageProvider } from './context/LanguageContext.jsx'

export default function AppRoot({ seoCollector = null, initialData = null }) {
  return (
    <SsrProvider seoCollector={seoCollector} initialData={initialData}>
      <LanguageProvider>
        <AuthProvider>
          <CartProvider>
            <BookingsProvider>
              <ProfileProvider>
                <ServicesProvider>
                  <App />
                </ServicesProvider>
              </ProfileProvider>
            </BookingsProvider>
          </CartProvider>
        </AuthProvider>
      </LanguageProvider>
    </SsrProvider>
  )
}
