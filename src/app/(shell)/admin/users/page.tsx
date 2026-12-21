'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { ListPager } from '@/components/ui/ListPager'
import { t } from '@/lib/i18n'
import Link from 'next/link'
import { Avatar } from '@/components/ui/Avatar'
import { useToast } from '@/components/ui/Toast'
import { swrFetcher, post, patch } from '@/lib/api-client'

function usersUrl(q: string, status: string, page: number): string {
  const p = new URLSearchParams()
  if (q) p.set('q', q)
  if (status) p.set('status', status)
  p.set('page', String(page))
  return `/api/admin/users?${p.toString()}`
}

interface AdminUser {
  id: string
  username: string
  displayName: string | null
  avatar: string | null
  email: string
  role: string
  verificationStatus: string
  status: string
  createdAt: string
  postCount: number
}

const STATUS_STYLES: Record<string, string> = {
  active: 'bg-success-tint text-success',
  restricted: 'bg-warning-tint text-warning',
  suspended: 'bg-danger-tint text-danger',
}

const STATUS_LABELS: Record<string, string> = {
  active: t.common.active,
  restricted: t.common.restricted,
  suspended: t.common.suspended,
}

export default function AdminUsersPage() {
  const { showToast } = useToast()
  const [page, setPage] = useState(1)
  const [searchInput, setSearchInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [acting, setActing] = useState<string | null>(null)

  const query = searchQuery || statusFilter ? usersUrl(searchQuery, statusFilter, page) : null
  const { data, error, isLoading: loading, mutate } = useSWR<{ users: AdminUser[]; total: number; pageSize: number }>(query, swrFetcher)
  const users = data?.users ?? []
  const hasNext = !!data && page * data.pageSize < data.total

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault()
    setPage(1)
    setSearchQuery(searchInput.trim())
  }

  const changeStatus = async (userId: string, newStatus: string) => {
    setActing(userId)
    try {
      const result = await patch(`/api/admin/users/${userId}`, { status: newStatus })
      if (!result.ok) {
        throw new Error(result.error || t.errors.failed)
      }
      showToast(t.admin.statusChangedTo(STATUS_LABELS[newStatus] ?? newStatus), 'success')
      void mutate()
    } catch (err) {
      showToast(err instanceof Error ? err.message : t.errors.failed, 'error')
    } finally {
      setActing(null)
    }
  }

  const toggleVerify = async (userId: string, currentlyVerified: boolean) => {
    setActing(userId)
    try {
      const result = currentlyVerified
        ? await post(`/api/admin/users/${userId}/revoke-verification`)
        : await post(`/api/admin/users/${userId}/verify`)
      if (!result.ok) {
        throw new Error(result.error || t.errors.failed)
      }
      showToast(currentlyVerified ? t.admin.verificationRevoked : t.admin.userVerified, 'success')
      void mutate()
    } catch (err) {
      showToast(err instanceof Error ? err.message : t.errors.failed, 'error')
    } finally {
      setActing(null)
    }
  }

  const filters = [
    { id: 'active', label: t.common.active },
    { id: 'restricted', label: t.common.restricted },
    { id: 'suspended', label: t.common.suspended },
  ]

  return (
    <div className="px-4 py-4">
      {/* Search + filter */}
      <div className="mb-4 space-y-2">
        <form onSubmit={handleSearch}>
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={t.admin.searchUsername}
            className="w-full max-w-sm rounded-full border border-line-strong bg-canvas px-4 py-1.5 text-base text-ink placeholder:text-ink-faint focus:border-brand focus:outline-none"
          />
        </form>
        <div className="flex gap-1 overflow-x-auto">
          {filters.map((f) => (
            <button
              key={f.id}
              onClick={() => { setPage(1); setStatusFilter(f.id) }}
              className={`shrink-0 rounded-full px-3 py-1 text-sm font-semibold transition-colors ${
                statusFilter === f.id
                  ? 'bg-brand text-white'
                  : 'bg-surface-hover text-ink-muted hover:text-ink'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* User list */}
      {loading ? (
        <p className="py-8 text-center text-ink-muted">{t.common.loadingEllipsis}</p>
      ) : error ? (
        <div role="alert" className="py-8 text-center text-ink-muted">{t.admin.usersLoadFailed} <button type="button" className="text-brand" onClick={() => void mutate()}>{t.common.retry}</button></div>
      ) : users.length === 0 ? (
        <p className="py-8 text-center text-ink-muted">
          {searchQuery || statusFilter  ? t.admin.noUsersFound : t.admin.searchHint }
        </p>
      ) : (
        <div className="space-y-2">
          {users.map((user) => (
            <div key={user.id} className="rounded-xl border border-line bg-surface p-3">
              <div className="flex items-center gap-3">
                <Link href={`/u/${user.username}`} className="shrink-0">
                  <Avatar
                    src={user.avatar}
                    name={user.displayName || user.username}
                    username={user.username}
                    size="md"
                  />
                </Link>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <Link href={`/u/${user.username}`} className="truncate font-semibold text-ink hover:underline">
                      {user.displayName || user.username}
                    </Link>
                    {user.verificationStatus === 'verified' && (
                      <span className="text-xs text-brand">✓</span>
                    )}
                  </div>
                  <p className="truncate text-sm text-ink-faint">
                    @{user.username} · {t.common.postsCount(user.postCount)}
                  </p>
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLES[user.status] ?? ''}`}>
                  {STATUS_LABELS[user.status] ?? user.status}
                </span>
              </div>

              {/* Actions row */}
              <div className="mt-2 flex items-center gap-2 border-t border-line pt-2">
                <button
                  onClick={() => toggleVerify(user.id, user.verificationStatus === 'verified')}
                  disabled={acting === user.id}
                  className={`shrink-0 rounded-lg px-3 py-1 text-xs font-semibold transition-colors disabled:opacity-50 ${
                    user.verificationStatus === 'verified'
                      ? 'bg-brand-tint text-brand-ink hover:bg-brand hover:text-white'
                      : 'border border-line-strong text-ink-muted hover:border-brand hover:text-brand'
                  }`}
                >
                  {user.verificationStatus === 'verified' ? t.admin.verifiedBtn : t.admin.verifyBtn}
                </button>
                <select
                  value={user.status}
                  disabled={acting === user.id}
                  onChange={(e) => changeStatus(user.id, e.target.value)}
                  className="rounded-lg border border-line-strong bg-canvas px-2 py-1 text-sm text-ink focus:border-brand focus:outline-none disabled:opacity-50"
                >
                  <option value="active">{t.common.active}</option>
                  <option value="restricted">{t.common.restricted}</option>
                  <option value="suspended">{t.common.suspended}</option>
                </select>
              </div>
            </div>
          ))}
        </div>
      )}
      <ListPager previous={page > 1 ? () => setPage(page - 1) : undefined} next={hasNext ? () => setPage(page + 1) : undefined} disabled={loading || !!acting} />
    </div>
  )
}
