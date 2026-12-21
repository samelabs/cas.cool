import { MAX_PRIVATE_PAGE, normalizePrivatePage } from '@/lib/pagination'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { t } from '@/lib/i18n'
import { getCurrentUser } from '@/lib/auth'
import PageHeader from '@/components/layout/PageHeader'
import ConversationList from '@/components/messages/ConversationList'
import { getConversationList } from '@/lib/services/message.service'

export const metadata = { title: t.messages.title }
export const dynamic = 'force-dynamic'

export default async function MessagesPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const me = await getCurrentUser()
  if (!me) redirect('/login')

  // Fetch conversations + participants + last message + unread counts
  // (all handled by the service — no N+1 queries).
  const page = normalizePrivatePage((await searchParams).page)
  const conversations = await getConversationList(me.id, 51, (page - 1) * 50)
  const hasNext = page < MAX_PRIVATE_PAGE && conversations.length > 50

  // Map to the ConversationItem shape expected by ConversationList.
  const items = conversations.slice(0, 50).map((c) => ({
    id: c.id,
    other: c.otherUser,
    lastMsg: c.lastMessage
      ? { content: c.lastMessage.content, createdAt: c.lastMessage.createdAt.toISOString(), senderId: c.lastMessage.senderId }
      : null,
    unread: c.unreadCount,
  }))

  return (
    <>
      <PageHeader title={t.messages.title} backHref="/" />
      <ConversationList key={page} items={items} currentUserId={me.id} />
      {(page > 1 || hasNext) && (
        <nav aria-label="Pagination" className="flex justify-between gap-3 p-4">
          {page > 1 ? <Link href={`/messages?page=${page - 1}`} className="rounded-lg border border-line px-4 py-2 text-sm">{t.common.previous}</Link> : <span />}
          {hasNext && <Link href={`/messages?page=${page + 1}`} className="rounded-lg border border-line px-4 py-2 text-sm">{t.common.next}</Link>}
        </nav>
      )}
    </>
  )
}
