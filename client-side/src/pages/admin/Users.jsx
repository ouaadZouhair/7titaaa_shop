import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, KeyRound, Pencil, RefreshCw, Search, Users as UsersIcon } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { EditUserDialog, UserPasswordDialog } from '../../components/admin/UserDialogs'
import api from '../../lib/api'

const PAGE_SIZE = 20
const ROLES = {
  user: { label: 'User', style: 'bg-gray-100 text-gray-600' },
  admin: { label: 'Admin', style: 'bg-blue-50 text-blue-700' },
  super_admin: { label: 'Super admin', style: 'bg-purple-50 text-purple-700' },
}

export default function Users() {
  const { user: currentUser, refreshUser } = useAuth()
  const [users, setUsers] = useState([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [role, setRole] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [dialog, setDialog] = useState(null)
  const requestId = useRef(0)

  const load = useCallback(signal => {
    const currentRequest = ++requestId.current
    let pageAdjusted = false
    return api.get('/users', {
      params: { q: query, role, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE },
      signal,
    })
      .then(({ data }) => {
        if (signal?.aborted || currentRequest !== requestId.current) return
        setError('')
        setUsers(data.users)
        setTotal(data.total)
        const lastPage = Math.max(1, Math.ceil(data.total / PAGE_SIZE))
        if (page > lastPage) {
          pageAdjusted = true
          setPage(lastPage)
        }
      })
      .catch(err => {
        if (!signal?.aborted && currentRequest === requestId.current) setError(err.response?.data?.message || 'Unable to load users. Please try again.')
      })
      .finally(() => {
        if (!signal?.aborted && currentRequest === requestId.current && !pageAdjusted) setLoading(false)
      })
  }, [page, query, role])

  const reload = () => {
    setLoading(true)
    setError('')
    load()
  }

  useEffect(() => {
    const controller = new AbortController()
    load(controller.signal)
    return () => controller.abort()
  }, [load])

  const saveUser = updated => {
    setDialog(null)
    setNotice('User details updated.')
    reload()
    if (String(updated.id) === String(currentUser.id)) {
      refreshUser().catch(() => setNotice('User details updated. Reload the page to refresh your profile.'))
    }
  }

  const searchUsers = event => {
    event.preventDefault()
    setNotice('')
    if (page === 1 && query === search.trim()) {
      reload()
      return
    }
    setLoading(true)
    setError('')
    setPage(1)
    setQuery(search.trim())
  }

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Users</h1>
          <p className="mt-1 text-sm text-gray-500">Manage user details, roles, and passwords.</p>
        </div>
        <button type="button" onClick={reload} disabled={loading} className="inline-flex items-center gap-2 rounded-md border border-gray-200 bg-white px-4 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-40">
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      {notice && <p role="status" className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{notice}</p>}
      {error && <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      <div className="mb-5 flex flex-col gap-3 sm:flex-row">
        <form onSubmit={searchUsers} role="search" className="flex flex-1 gap-2">
          <label htmlFor="users-search" className="sr-only">Search users by name or email</label>
          <div className="relative flex-1">
            <Search size={16} className="pointer-events-none absolute left-3 top-3 text-gray-400" />
            <input id="users-search" type="search" value={search} onChange={event => setSearch(event.target.value)} maxLength={190} placeholder="Search by name or email" className="w-full rounded-md border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-black" />
          </div>
          <button type="submit" className="rounded-md bg-black px-4 text-sm font-medium text-white hover:bg-gray-800">Search</button>
        </form>
        <label className="sr-only" htmlFor="users-role-filter">Filter users by role</label>
        <select id="users-role-filter" value={role} onChange={event => { setLoading(true); setError(''); setRole(event.target.value); setPage(1); setNotice('') }} className="rounded-md border border-gray-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-black">
          <option value="">All roles</option>
          {Object.entries(ROLES).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
        </select>
      </div>

      <div className="overflow-hidden rounded-lg border border-gray-200 bg-white" aria-busy={loading}>
        {loading ? (
          <p role="status" className="py-20 text-center text-sm text-gray-400">Loading users...</p>
        ) : error ? (
          <div className="py-16 text-center">
            <p className="mb-3 text-sm text-gray-500">The users list could not be loaded.</p>
            <button type="button" onClick={reload} className="text-sm font-medium underline">Try again</button>
          </div>
        ) : users.length === 0 ? (
          <div className="px-4 py-20 text-center">
            <UsersIcon size={30} className="mx-auto mb-3 text-gray-300" />
            <h2 className="font-semibold text-gray-700">No users found</h2>
            <p className="mt-1 text-sm text-gray-400">{query || role ? 'Try a different search or role filter.' : 'Registered users will appear here.'}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-100 bg-gray-50 font-mono text-[10px] uppercase tracking-widest text-gray-400">
                <tr>
                  <th scope="col" className="px-5 py-3">User</th>
                  <th scope="col" className="px-5 py-3">Role</th>
                  <th scope="col" className="hidden px-5 py-3 md:table-cell">Joined</th>
                  <th scope="col" className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {users.map(user => {
                  const canManage = currentUser.role === 'super_admin' || user.role !== 'super_admin'
                  const badge = ROLES[user.role] || ROLES.user
                  return (
                    <tr key={user.id} className="hover:bg-gray-50">
                      <td className="px-5 py-4">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-gray-900">{user.name}</span>
                          {String(currentUser.id) === String(user.id) && <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-500">You</span>}
                        </div>
                        <p className="mt-0.5 break-all text-xs text-gray-500">{user.email}</p>
                      </td>
                      <td className="px-5 py-4"><span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ${badge.style}`}>{badge.label}</span></td>
                      <td className="hidden whitespace-nowrap px-5 py-4 text-xs text-gray-500 md:table-cell">{user.created_at ? new Date(user.created_at).toLocaleDateString() : '-'}</td>
                      <td className="px-5 py-4 text-right">
                        <div className="flex justify-end gap-2">
                          <button type="button" disabled={!canManage} title={canManage ? `Edit ${user.name}` : 'Only super admins can manage this account'} onClick={() => { setDialog({ type: 'edit', user }); setNotice('') }} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-gray-200 px-3 py-2 text-xs font-medium hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40">
                            <Pencil size={13} />Edit
                          </button>
                          <button type="button" disabled={!canManage} title={canManage ? `Change password for ${user.name}` : 'Only super admins can manage this account'} onClick={() => { setDialog({ type: 'password', user }); setNotice('') }} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-gray-200 px-3 py-2 text-xs font-medium hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40">
                            <KeyRound size={13} />Password
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {!loading && !error && total > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-gray-500">
          <p>Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total} user{total === 1 ? '' : 's'}</p>
          <div className="flex items-center gap-3">
            <button type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => { setLoading(true); setPage(value => value - 1) }} className="rounded-md border border-gray-200 bg-white p-2 disabled:opacity-30"><ChevronLeft size={15} /></button>
            <span>Page {page} of {pages}</span>
            <button type="button" aria-label="Next page" disabled={page >= pages} onClick={() => { setLoading(true); setPage(value => value + 1) }} className="rounded-md border border-gray-200 bg-white p-2 disabled:opacity-30"><ChevronRight size={15} /></button>
          </div>
        </div>
      )}

      {dialog?.type === 'edit' && <EditUserDialog user={dialog.user} currentUser={currentUser} onClose={() => setDialog(null)} onSaved={saveUser} />}
      {dialog?.type === 'password' && <UserPasswordDialog user={dialog.user} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); setNotice(`Password updated for ${dialog.user.email}.`) }} />}
    </div>
  )
}
