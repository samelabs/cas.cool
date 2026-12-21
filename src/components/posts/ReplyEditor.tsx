'use client'

import { useId } from 'react'
import { Avatar } from '@/components/ui/Avatar'
import { AutoResizeTextarea } from '@/components/ui/AutoResizeTextarea'
import { Button } from '@/components/ui/Button'
import type { ReplyComposer } from '@/components/posts/useReplyComposer'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import type { SafeUser } from '@/lib/types'

export interface ReplyEditorProps {
  target: string
  author: SafeUser
  composer: ReplyComposer
  onClose?: () => void
}

export function ReplyEditor({ target, author, composer, onClose }: ReplyEditorProps) {
  const input = useId()
  const limitHelp = `${input}-limit`
  const errorMessage = `${input}-error`
  const { content, change, error, limit, remaining, submitting, canSubmit, send } = composer

  return (
    <form
      aria-busy={submitting}
      onSubmit={async (event) => {
        event.preventDefault()
        if (await send()) onClose?.()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && onClose && !submitting) {
          event.preventDefault()
          onClose()
        }
      }}
      className="flex gap-3"
    >
      <Avatar
        src={author.avatar}
        name={author.displayName || author.username}
        username={author.username}
        size={onClose ? 'sm' : 'md'}
      />
      <div className="min-w-0 flex-1">
        <label htmlFor={input} className="mb-1 block text-sm text-ink-muted">
          {t.postCard.replyingTo} <span className="break-all font-semibold text-ink">@{target}</span>
        </label>
        <div className={cn(
          'rounded-xl border bg-surface-hover',
          remaining < 0 ? 'border-danger' : 'border-line-strong focus-within:border-brand',
        )}>
          <AutoResizeTextarea
            id={input}
            value={content}
            onChange={(event) => change(event.target.value)}
            readOnly={submitting}
            minRows={2}
            maxHeight={176}
            maxLength={limit + 50}
            placeholder={t.messages.replyPlaceholder}
            aria-invalid={remaining < 0}
            aria-describedby={error ? `${limitHelp} ${errorMessage}` : limitHelp}
            className="block rounded-xl px-3 py-2"
          />
        </div>
        {error && <p id={errorMessage} role="alert" className="mt-1 text-sm text-danger">{error}</p>}
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <p id={limitHelp} aria-live={remaining < 0 ? 'polite' : 'off'}
            className={cn('text-xs tabular-nums', remaining < 0 ? 'text-danger' : 'text-ink-muted', remaining > 50 && 'sr-only')}>
            {remaining < 0 ? t.messages.replyOverLimit(-remaining) : t.messages.replyRemaining(remaining)}
          </p>
          <div className="ml-auto flex items-center gap-2">
            {onClose && (
              <Button type="button" variant="ghost" size="sm" onClick={onClose}
                disabled={submitting} className="min-h-11">{t.common.close}</Button>
            )}
            <Button type="submit" size="sm" loading={submitting} disabled={!canSubmit}
              className={cn(onClose && 'min-h-11')}>
              {t.compose.reply}
            </Button>
          </div>
        </div>
      </div>
    </form>
  )
}
