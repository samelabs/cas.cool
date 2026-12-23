'use client'

import { useCallback, useState } from 'react'
import Link from 'next/link'
import { getInitials } from '@/lib/utils'
import { cn } from '@/lib/cn'
import type { SafeUser } from '@/lib/types'

type AvatarSize = 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl'

export interface AvatarProps {
  user?: SafeUser
  src?: string | null
  name?: string
  username?: string
  size?: AvatarSize
  href?: string
  className?: string
}

const SIZE_BOX: Record<AvatarSize, string> = {
  sm: 'w-8 h-8',
  md: 'w-10 h-10',
  lg: 'w-12 h-12',
  xl: 'w-24 h-24',
  '2xl': 'w-32 h-32',
  '3xl': 'w-40 h-40',
}

const SIZE_PIXELS: Record<AvatarSize, number> = {
  sm: 32, md: 40, lg: 48, xl: 96, '2xl': 128, '3xl': 160,
}

const SIZE_TEXT: Record<AvatarSize, string> = {
  sm: 'text-xs',
  md: 'text-sm',
  lg: 'text-base',
  xl: 'text-3xl',
  '2xl': 'text-4xl',
  '3xl': 'text-5xl',
}

function hueFor(seed: string): number {
  let h = 0
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) % 360
  }
  return h
}

export function Avatar({
  user,
  src,
  name,
  username,
  size = 'md',
  href,
  className,
}: AvatarProps) {
  const imageSrc = src ?? user?.avatar ?? null
  const resolvedName = name ?? user?.displayName ?? user?.username ?? '?'
  const resolvedUsername = username ?? user?.username
  const initials = getInitials(resolvedName) || '?'
  const seed = resolvedUsername || resolvedName || 'user'
  const bg = `hsl(${hueFor(seed)} 55% 45%)`

  // A failed previous URL must never suppress a newly uploaded/replaced
  // avatar. Inspect complete images at hydration as well as future errors.
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const showImage = imageSrc && failedSrc !== imageSrc
  const inspectImage = useCallback((img: HTMLImageElement | null) => {
    if (img?.complete && img.naturalWidth === 0 && imageSrc) setFailedSrc(imageSrc)
  }, [imageSrc])

  const inner = showImage ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={imageSrc}
      ref={inspectImage}
      src={imageSrc}
      alt=""
      width={SIZE_PIXELS[size]}
      height={SIZE_PIXELS[size]}
      className="block h-full w-full rounded-[inherit] bg-surface-hover object-cover"
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailedSrc(imageSrc)}
    />
  ) : (
    <span
      className={cn(
        'flex h-full w-full items-center justify-center rounded-[inherit] font-bold text-white',
        SIZE_TEXT[size],
      )}
      style={{ backgroundColor: bg }}
    >
      {initials}
    </span>
  )

  // Padding-based seal: the container provides a thin solid background ring
  // (p-0.5 + bg-surface) that closes the sub-pixel anti-alias gap at the
  // rounded edge. The image rounds itself via rounded-[inherit] — no
  // overflow-hidden clipping, so no container-edge sampling seam.
  const node = (
    <span
      role="img"
      aria-label={resolvedName}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-surface p-0.5',
        SIZE_BOX[size],
        className,
      )}
    >
      {inner}
    </span>
  )

  const linkHref = href ?? (user ? `/u/${user.username}` : undefined)

  if (linkHref) {
    return (
      <Link href={linkHref} prefetch={false} className={cn('shrink-0 rounded-full hover:opacity-90 transition-opacity', className)}>
        {node}
      </Link>
    )
  }
  return node
}

export default Avatar
