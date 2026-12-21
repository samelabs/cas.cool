'use client'

import { ReplyEditor, type ReplyEditorProps } from '@/components/posts/ReplyEditor'

export default function ReplyBox(props: Omit<ReplyEditorProps, 'onClose'>) {
  return (
    <div className="border-y border-line bg-surface px-4 py-3">
      <ReplyEditor {...props} />
    </div>
  )
}
