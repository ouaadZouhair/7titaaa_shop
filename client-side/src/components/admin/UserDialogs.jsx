import { useEffect, useId, useRef, useState } from 'react'
import { Check, KeyRound, Loader2, X } from 'lucide-react'
import api from '../../lib/api'

const input = 'w-full rounded-md border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm outline-none transition-colors focus:border-black focus:bg-white disabled:opacity-50'
const label = 'mb-1.5 block font-mono text-[10px] uppercase tracking-widest text-gray-500'
const primary = 'inline-flex items-center justify-center gap-2 rounded-md bg-black px-4 py-2.5 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-40'

function UserDialog({ title, description, busy, onClose, children }) {
  const dialogRef = useRef(null)
  const titleId = useId()
  const descriptionId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    dialog.showModal()
    return () => dialog.close()
  }, [])

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={event => { event.preventDefault(); if (!busy) onClose() }}
      onClick={event => { if (event.target === event.currentTarget && !busy) onClose() }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-lg overflow-y-auto rounded-xl border border-gray-200 bg-white p-0 text-gray-900 shadow-xl backdrop:bg-black/50"
    >
      <div className="p-5 sm:p-6">
        <div className="mb-5 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-xl font-semibold">{title}</h2>
            <p id={descriptionId} className="mt-1 break-words text-sm text-gray-500">{description}</p>
          </div>
          <button type="button" aria-label="Close dialog" disabled={busy} onClick={onClose} className="rounded-md p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-900 disabled:opacity-40">
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

function FormError({ message }) {
  return message && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{message}</p>
}

export function EditUserDialog({ user, currentUser, onClose, onSaved }) {
  const [name, setName] = useState(user.name)
  const [email, setEmail] = useState(user.email)
  const [role, setRole] = useState(user.role)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const isSelf = String(currentUser.id) === String(user.id)

  const submit = async event => {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const { data } = await api.put(`/users/${user.id}`, { name: name.trim(), email: email.trim(), role })
      onSaved(data.user)
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to save this user. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <UserDialog title="Edit user" description={user.email} busy={busy} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <FormError message={error} />
        <div>
          <label htmlFor="user-name" className={label}>Name</label>
          <input id="user-name" required maxLength={100} value={name} onChange={event => setName(event.target.value)} disabled={busy} autoComplete="name" className={input} />
        </div>
        <div>
          <label htmlFor="user-email" className={label}>Email</label>
          <input id="user-email" required type="email" maxLength={190} value={email} onChange={event => setEmail(event.target.value)} disabled={busy} autoComplete="email" className={input} />
        </div>
        <div>
          <label htmlFor="user-role" className={label}>Role</label>
          <select id="user-role" value={role} onChange={event => setRole(event.target.value)} disabled={busy || isSelf} className={input}>
            <option value="user">User</option>
            <option value="admin">Admin</option>
            {currentUser.role === 'super_admin' && <option value="super_admin">Super admin</option>}
          </select>
          {isSelf && <p className="mt-1.5 text-xs text-gray-500">You cannot change your own role.</p>}
        </div>
        <div className="flex justify-end gap-3 border-t border-gray-100 pt-4">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-md border border-gray-200 px-4 py-2.5 text-sm hover:bg-gray-50 disabled:opacity-40">Cancel</button>
          <button type="submit" disabled={busy} className={primary}>
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
            {busy ? 'Saving...' : 'Save changes'}
          </button>
        </div>
      </form>
    </UserDialog>
  )
}

export function UserPasswordDialog({ user, onClose, onSaved }) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async event => {
    event.preventDefault()
    setError('')
    if (password !== confirm) {
      setError('Passwords do not match.')
      return
    }
    setBusy(true)
    try {
      await api.put(`/users/${user.id}/password`, { newPassword: password })
      onSaved()
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to change this password. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <UserDialog title="Change password" description={`Set a new sign-in password for ${user.email}.`} busy={busy} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <FormError message={error} />
        <div>
          <label htmlFor="user-new-password" className={label}>New password</label>
          <input id="user-new-password" required type="password" minLength={6} maxLength={72} value={password} onChange={event => setPassword(event.target.value)} disabled={busy} autoComplete="new-password" className={input} />
          <p className="mt-1.5 text-xs text-gray-500">Use at least 6 characters.</p>
        </div>
        <div>
          <label htmlFor="user-confirm-password" className={label}>Confirm new password</label>
          <input id="user-confirm-password" required type="password" minLength={6} maxLength={72} value={confirm} onChange={event => setConfirm(event.target.value)} disabled={busy} autoComplete="new-password" className={input} />
        </div>
        <div className="flex justify-end gap-3 border-t border-gray-100 pt-4">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-md border border-gray-200 px-4 py-2.5 text-sm hover:bg-gray-50 disabled:opacity-40">Cancel</button>
          <button type="submit" disabled={busy} className={primary}>
            {busy ? <Loader2 size={15} className="animate-spin" /> : <KeyRound size={15} />}
            {busy ? 'Updating...' : 'Change password'}
          </button>
        </div>
      </form>
    </UserDialog>
  )
}
