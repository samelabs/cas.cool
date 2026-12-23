'use client'

import { createContext, useContext, useCallback, useMemo, useState, type ReactNode } from 'react'
import { t } from '@/lib/i18n'
import { useRouter } from 'next/navigation'
import type { SafeUser } from '@/lib/types'
import { ToastProvider, useToast } from '@/components/ui/Toast'
import { ReportProvider } from '@/components/ReportDialog'
import { BrowseStateProvider } from '@/components/posts/BrowseStateProvider'
import { post } from '@/lib/api-client'

type ProfileFields = Pick<SafeUser, 'displayName' | 'bio' | 'avatar' | 'banner' | 'location' | 'website'>

interface AuthContextValue {
  currentUser: SafeUser | null
  loading: boolean
  login: (user: SafeUser) => void
  updateOwnProfile: (userId: string, fields: Partial<ProfileFields>) => void
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)
export interface PublicSiteConfig {
  origin: string
  name: string
  shortName: string
  keyPrefix: string
  description: string
  tagline: string
}
const SiteContext = createContext<PublicSiteConfig | null>(null)
const RenderEpochContext = createContext<number | null>(null)

/** One server-render epoch for feed-card timestamps, not a running clock. */
export function useRenderEpoch(): number {
  const epoch = useContext(RenderEpochContext)
  if (epoch === null) throw new Error('Render epoch is required.')
  return epoch
}

export function useSite(): PublicSiteConfig {
  const site = useContext(SiteContext)
  if (!site) throw new Error('Site context is required.')
  return site
}

/** Current signed-in user (server-fetched, passed down via <Providers>). */
export function useCurrentUser(): SafeUser | null {
  return useContext(AuthContext)?.currentUser ?? null
}

/** Richer auth hook for interactive components. */
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    return {
      currentUser: null,
      loading: false,
      login: () => {},
      updateOwnProfile: () => {},
      logout: async () => {},
    }
  }
  return ctx
}

/**
 * Inner provider sits inside ToastProvider so it can use useToast.
 */
function AuthProvider({
  currentUser: initialUser,
  children,
}: {
  currentUser: SafeUser | null
  children: ReactNode
}) {
  const router = useRouter()
  const { showToast } = useToast()
  const [currentUser, setCurrentUser] = useState<SafeUser | null>(initialUser)

  const login = useCallback((user: SafeUser) => {
    setCurrentUser(user)
  }, [])

  // Profile saves update presentation only, without changing identity or
  // resetting that identity's browse cache or authorization state.
  const updateOwnProfile = useCallback((userId: string, fields: Partial<ProfileFields>) => {
    setCurrentUser((user) => user?.id === userId ? { ...user, ...fields } : user)
  }, [])

  const logout = useCallback(async () => {
    await post('/api/auth/logout').catch(() => {})
    setCurrentUser(null)
    showToast(t.auth.signedOut, 'info', 2000)
    router.push('/login')
    router.refresh()
  }, [router, showToast])

  const value = useMemo<AuthContextValue>(
    () => ({ currentUser, loading: false, login, updateOwnProfile, logout }),
    [currentUser, login, updateOwnProfile, logout],
  )

  return (
    <AuthContext.Provider value={value}>
      {/* Browse state (feed pages, cursors, scroll positions) is owned by
          the current identity: login()/logout() change identityKey here,
          which remounts the provider and clears the previous identity's
          data; route navigation keeps it alive. */}
      <BrowseStateProvider identityKey={currentUser?.id ?? 'anon'}>
        {children}
      </BrowseStateProvider>
    </AuthContext.Provider>
  )
}

export interface ProvidersProps {
  currentUser: SafeUser | null
  site: PublicSiteConfig
  renderedAt: number
  children: ReactNode
}

export default function Providers({ currentUser, site, renderedAt, children }: ProvidersProps) {
  return (
    <SiteContext.Provider value={site}>
      <RenderEpochContext.Provider value={renderedAt}>
        <ToastProvider>
          <ReportProvider>
            <AuthProvider currentUser={currentUser}>{children}</AuthProvider>
          </ReportProvider>
        </ToastProvider>
      </RenderEpochContext.Provider>
    </SiteContext.Provider>
  )
}
