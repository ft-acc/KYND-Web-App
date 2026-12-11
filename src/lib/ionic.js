// Ionic initialisation. Only a few lazily-loaded pages (Cities, Support,
// DeleteAccount) render Ionic components, so setup lives here instead of in
// main.jsx: `@ionic/react` is a ~1.1MB chunk and keeping it out of the entry
// graph means the storefront's first load no longer pays for it. Importing this
// module from those pages runs the setup before their first render.
import { setupIonicReact } from '@ionic/react'

setupIonicReact({ mode: 'md' }) // 'md' = Material Design (Android look) | 'ios' for iOS
