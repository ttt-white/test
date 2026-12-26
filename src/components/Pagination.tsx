import type { Paging } from '@/lib/history'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from './ui/button'
export function Pagination({ page: { offset, total, limit }, paginate, label = '批次' }: Paging & { label?: string }) {
  if (total <= limit) return null
  return (
    <nav className="batch-pager" aria-label={label + '分页'}>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={label + '上一页'}
        disabled={offset === 0}
        onClick={() => paginate(offset - limit)}
      >
        <ChevronLeft />
      </Button>
      <span aria-live="polite">
        {offset + 1}–{Math.min(offset + limit, total)} / {total}
      </span>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={label + '下一页'}
        disabled={offset + limit >= total}
        onClick={() => paginate(offset + limit)}
      >
        <ChevronRight />
      </Button>
    </nav>
  )
}
