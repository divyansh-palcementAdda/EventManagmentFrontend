import React, { useState, useEffect } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import {
  LayoutDashboard,
  Users,
  Calendar,
  Shield,
  LogOut,
  QrCode,
  Tags,
  UserPlus,
  MessageSquare,
  FlaskConical,
  X
} from 'lucide-react'
import authService from '../../Api-Services/authService.js'
import { usePermissions } from '../../permissionContext/permissionContext.jsx'

const Sidebar = ({ isOpen, onClose }) => {
  const navigate = useNavigate()
  const location = useLocation()
  const { canRead, hasPermission, clearPermissions, permissions } = usePermissions()
  const [activeItem, setActiveItem] = useState('dashboard')

  console.log('Sidebar permissions:', permissions)

  useEffect(() => {
    const routeToItemMap = [
      { route: '/dashboard', item: 'dashboard' },
      { route: '/admin/attendees', item: 'attendees' },
      { route: '/admin/events', item: 'events' },
      { route: '/admin/checkin-test', item: 'checkin-test' },
      { route: '/admin/checkin', item: 'checkin' },
      { route: '/admin/users', item: 'users' },
      { route: '/admin/roles', item: 'roles' },
      { route: '/admin/categories', item: 'categories' },
      { route: '/admin/walkin', item: 'walkin' },
      { route: '/admin/whatsapp', item: 'whatsapp' },
      { route: '/admin', item: 'dashboard' }
    ]
    const currentRoute = location.pathname

    // Find the matching route by checking if currentRoute starts with any key
    let matchedItem = 'dashboard'
    for (const { route, item } of routeToItemMap) {
      if (currentRoute === route || currentRoute.startsWith(route + '/')) {
        matchedItem = item
        break
      }
    }
    setActiveItem(matchedItem)
  }, [location.pathname])

  const menuItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, color: '#6366f1', route: '/dashboard', permission: null },
    { id: 'events', label: 'Events', icon: Calendar, color: '#10b981', route: '/admin/events', permission: 'EVENT' },
    { id: 'categories', label: 'Pass Categories', icon: Tags, color: '#8b5cf6', route: '/admin/categories', permission: 'PASS_CATEGORY_VIEW' },
    { id: 'checkin', label: 'Gate Scanner', icon: QrCode, color: '#ec4899', route: '/admin/checkin', permission: 'CHECKIN', action: 'SCAN' },
    { id: 'walkin', label: 'Walk-In Admission', icon: UserPlus, color: '#f59e0b', route: '/admin/walkin', permission: 'WALKIN', action: 'REGISTER' },
    { id: 'attendees', label: 'Attendees', icon: Users, color: '#3b82f6', route: '/admin/attendees', permission: 'ATTENDEE' },
    { id: 'users', label: 'Users', icon: Users, color: '#7c3aed', route: '/admin/users', permission: 'USER' },
    { id: 'roles', label: 'Roles & Permissions', icon: Shield, color: '#f59e0b', route: '/admin/roles', permission: 'ROLE' },
    { id: 'whatsapp', label: 'WhatsApp Settings', icon: MessageSquare, color: '#10b981', route: '/admin/whatsapp', permission: 'WHATSAPP' },
    // { id: 'checkin-test', label: 'Check-In API Tester', icon: FlaskConical, color: '#9333ea', route: '/admin/checkin-test', permission: 'CHECKIN', action: 'SCAN' },
  ]

  // Filter menu items based on permissions
  const filteredMenuItems = menuItems.filter(item => {
    if (!item.permission) return true
    if (item.action) {
      return hasPermission(item.permission, item.action) || canRead(item.permission)
    }
    if (item.permission === 'PASS_CATEGORY') {
      return canRead('PASS_CATEGORY') || canRead('CATEGORY') || canRead('EVENT')
    }
    const allowed = canRead(item.permission)
    console.log(`Menu item "${item.label}" (permission: ${item.permission}):`, allowed)
    return allowed
  })

  const handleItemClick = (item) => {
    setActiveItem(item.id)
    navigate(item.route)
    if (onClose) onClose()
  }

  const handleLogout = () => {
    clearPermissions()
    authService.logout()
  }

  return (
    <>
      {/* Mobile Overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-opacity-50 backdrop-blur-sm z-40 lg:hidden"
          onClick={onClose}
        />
      )}

      {/* Mobile Sidebar - Fixed, only visible when open */}
      {isOpen && (
        <aside
          className="lg:hidden fixed inset-y-0 left-0 z-50 w-64 bg-white shadow-xl transform transition-transform duration-300 ease-in-out translate-x-0"
        >
          <div className="h-full flex flex-col">
            {/* Header */}
            <div className="p-6 border-b border-gray-200">
              <div className="flex items-center justify-between">
                <h1 className="text-xl font-bold text-gray-900">Event Pass System</h1>
                <button
                  onClick={onClose}
                  className="p-2 rounded-lg hover:bg-gray-100"
                >
                  <X className="w-5 h-5 text-gray-600" />
                </button>
              </div>
            </div>

            {/* Navigation */}
            <nav className="flex-1 p-4 overflow-y-auto hide-scrollbar">
              <ul className="space-y-2">
                {filteredMenuItems.map((item) => {
                  const Icon = item.icon
                  return (
                    <li key={item.id}>
                      <button
                        onClick={() => handleItemClick(item)}
                        className={`
                          w-full flex items-center gap-3 px-4 py-3 rounded-lg
                          transition-all duration-200
                          ${activeItem === item.id
                            ? 'bg-purple-50 text-purple-700 shadow-sm'
                            : 'text-gray-700 hover:bg-gray-100'
                          }
                        `}
                      >
                        <Icon
                          className="w-5 h-5"
                          style={{ color: item.color }}
                        />
                        <span className="font-normal text-sm">{item.label}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </nav>

            {/* Footer */}
            <div className="p-4 border-t border-gray-200">
              <button
                onClick={handleLogout}
                className="w-full flex items-center gap-3 px-4 py-3 rounded-lg text-gray-700 hover:bg-red-50 hover:text-red-600 transition-all duration-200"
              >
                <LogOut className="w-5 h-5 text-red-500" />
                <span className="font-medium">Logout</span>
              </button>
            </div>
          </div>
        </aside>
      )}

      {/* Desktop Sidebar - Fixed, always visible on large screens */}
      <aside className="hidden lg:flex lg:flex-col fixed left-0 top-0 h-screen w-64 bg-white border-r border-gray-200 z-30">
        {/* Header */}
        <div className="p-6 border-b border-gray-200">
          <h1 className="text-xl font-bold text-gray-900">Event Pass System</h1>
        </div>

        {/* Navigation */}
        <nav className="flex-1 p-4 overflow-y-auto hide-scrollbar">
          <ul className="space-y-2">
            {filteredMenuItems.map((item) => {
              const Icon = item.icon
              return (
                <li key={item.id}>
                  <button
                    onClick={() => handleItemClick(item)}
                    className={`
                      w-full flex items-center gap-3 px-4 py-3 rounded-lg
                      transition-all duration-200
                      ${activeItem === item.id
                        ? 'bg-purple-50 text-purple-700 shadow-sm'
                        : 'text-gray-700 hover:bg-gray-100'
                      }
                    `}
                  >
                    <Icon
                      className="w-5 h-5"
                      style={{ color: item.color }}
                    />
                    <span className="font-medium text-sm">{item.label}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </nav>

        {/* Footer */}
        <div className="p-4 border-t border-gray-200">
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-4 py-3 rounded-lg text-gray-700 hover:bg-red-50 hover:text-red-600 transition-all duration-200"
          >
            <LogOut className="w-5 h-5 text-red-500" />
            <span className="font-medium">Logout</span>
          </button>
        </div>
      </aside>
    </>
  )
}

export default Sidebar
