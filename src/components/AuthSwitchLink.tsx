'use client'

import { Suspense, type ReactNode } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { authReturnPath, authSwitchHref } from '@/lib/auth-return'

type Props = { path: '/login' | '/register'; children: ReactNode }

const className = 'font-semibold text-brand hover:underline'

function QueryLink({ path, children }: Props) {
  const next = authReturnPath(useSearchParams().get('next'))
  return <Link href={authSwitchHref(path, next)} className={className}>{children}</Link>
}

/** Only the link depends on the address bar; prerender the entire form. */
export function AuthSwitchLink(props: Props) {
  return (
    <Suspense fallback={<Link href={props.path} className={className}>{props.children}</Link>}>
      <QueryLink {...props} />
    </Suspense>
  )
}
