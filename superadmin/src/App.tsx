import { Navigate, Route, Routes } from 'react-router-dom'
import AdminLayout from './components/AdminLayout'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Clients from './pages/Clients'
import Orders from './pages/Orders'
import Addons from './pages/Addons'
import Bundles from './pages/Bundles'
import CatalogServices from './pages/CatalogServices'
import Pro from './pages/Pro'
import VendorManagement from './pages/VendorManagement'
import VendorDetail from './pages/VendorDetail'
import Analytics from './pages/Analytics'
import CityServices from './pages/CityServices'
import ServiceSubcategories from './pages/ServiceSubcategories'
import Settings from './pages/Settings'
import Users from './pages/Users'
import PagesCms from './pages/PagesCms'

export default function App() {
  return (
    <Routes>
      {/* Login lives at /login under the /superadmin basename → /superadmin/login */}
      <Route path="/login" element={<Login />} />
      <Route path="/superadmin" element={<Navigate to="/login" replace />} />

      <Route element={<AdminLayout />}>
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/clients" element={<Clients />} />
        <Route path="/orders" element={<Orders />} />
        <Route path="/catalog-services" element={<CatalogServices />} />
        <Route path="/addons" element={<Addons />} />
        <Route path="/bundles" element={<Bundles />} />
        <Route path="/help-moments" element={<ServiceSubcategories />} />
        <Route path="/pro" element={<Pro />} />
        <Route path="/vendors" element={<VendorManagement />} />
        <Route path="/vendors/:id" element={<VendorDetail />} />
        {/* Legacy links land on the matching tab of the consolidated page. */}
        <Route path="/vendor-services" element={<Navigate to="/vendors?tab=pricing" replace />} />
        <Route path="/vendor-payouts" element={<Navigate to="/vendors?tab=payouts" replace />} />
        <Route path="/analytics" element={<Analytics />} />
        <Route path="/city-services" element={<CityServices />} />
        <Route path="/pages" element={<PagesCms />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/users" element={<Users />} />
      </Route>

      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  )
}