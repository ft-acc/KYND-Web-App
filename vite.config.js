import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const api = 'http://127.0.0.1:3001'

export default defineConfig({
  plugins: [react()],
  base: process.env.VITE_BASE || '/',
  build: {
    outDir: 'dist',
    rollupOptions: {
      output: {
        // Long-lived libraries get their own chunks: app code changes on every
        // deploy, react/router and ionic do not, so a returning visitor keeps
        // them cached. Route-level lazy imports (src/App.jsx) split the rest.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          // CSS follows its importer: grouping stylesheets here would make the
          // entry import the ionic CSS chunk, and Vite would then preload the
          // whole ionic JS chunk on every page load.
          if (id.endsWith('.css')) return undefined
          if (/[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(id)) {
            return 'react-vendor'
          }
          if (/[\\/]node_modules[\\/](@ionic|ionicons|@stencil)[\\/]/.test(id)) return 'ionic'
          return 'vendor'
        },
      },
    },
  },
  ssr: {
    noExternal: ['@ionic/react', '@ionic/core', 'ionicons', '@stencil/core'],
  },
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: api, changeOrigin: true },
      '/images': { target: api, changeOrigin: true },
      '/admin': { target: 'http://127.0.0.1:5174', changeOrigin: true, ws: true },
      '/provider': { target: 'http://127.0.0.1:5175', changeOrigin: true, ws: true },
      '/vendor': { target: 'http://127.0.0.1:5176', changeOrigin: true, ws: true },
      '/superadmin': { target: 'http://127.0.0.1:5177', changeOrigin: true, ws: true },
    },
  },
})
