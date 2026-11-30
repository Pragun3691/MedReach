const articleStatusStyles = {
  draft: 'bg-slate-100 text-slate-700 ring-slate-200',
  pending_review: 'bg-amber-50 text-amber-800 ring-amber-200',
  published: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  rejected: 'bg-rose-50 text-rose-700 ring-rose-200',
  archived: 'bg-slate-200 text-slate-700 ring-slate-300',
}

const articleStatusLabels = {
  draft: 'Draft',
  pending_review: 'Pending review',
  published: 'Published',
  rejected: 'Rejected',
  archived: 'Archived',
}

const pillClassName = 'inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset'

export function ArticleStatusBadge({ status, lastEditedAfterPublishAt = null }) {
  const showEditedAfterPublish = status === 'published' && Boolean(lastEditedAfterPublishAt)

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className={`${pillClassName} ${articleStatusStyles[status] ?? articleStatusStyles.draft}`}>
        {articleStatusLabels[status] ?? status}
      </span>
      {showEditedAfterPublish && (
        <span className={`${pillClassName} bg-blue-50 text-blue-700 ring-blue-200`}>
          Edited after publish
        </span>
      )}
    </span>
  )
}
