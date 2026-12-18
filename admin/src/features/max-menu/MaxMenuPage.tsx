import { useState } from 'react'
import { renderWelcome, fitsMaxWelcome } from '../../../../server/src/dialogs/max-menu'
import { useAdminAction, useAdminData } from '../../shared/api/admin-data'
import { formatMoscowTime } from '../../shared/format'
import { Loading, RequestFeedback } from '../../shared/ui/RequestFeedback'
import { loadMenu, publishMenu, restoreMenu, saveMenu, type MenuDocument } from './api'
import { menuText as copy } from './constants'

const labels = Object.keys(copy.labels) as (keyof typeof copy.labels)[]

export function MaxMenuPage() {
  const menu = useAdminData(loadMenu)
  return (
    <>
      <h1>{copy.title}</h1>
      <RequestFeedback error={menu.error} reload={menu.reload} />
      {menu.loading ? <Loading /> : menu.data && <Editor data={menu.data} reload={menu.reload} />}
    </>
  )
}

function Editor({ data, reload }: { data: MenuDocument; reload: () => void }) {
  const { revision, history } = data
  const [draft, setDraft] = useState(data.draft)
  const [hasDraft, setHasDraft] = useState(false)
  const operation = useAdminAction()
  const fields = ['welcome', ...labels] as const
  const changed = fields.some((key) => draft[key] !== data.draft[key])
  const published = fields.every((key) => data.draft[key] === history[0].content[key])
  const tooLong = !fitsMaxWelcome(draft.welcome)
  const valid =
    draft.welcome.trim() &&
    !/[{}]/.test(renderWelcome(draft.welcome, copy.example)) &&
    labels.every((key) => draft[key].trim() && !/[{}]/.test(draft[key]))
  function run(action: () => Promise<unknown>) {
    void operation.run(async () => {
      await action()
      reload()
    })
  }
  return (
    <>
      <div className="workspace">
        <section className="panel form-stack">
          <h2>{copy.draft}</h2>
          <label>
            {copy.welcome}
            <textarea
              rows={4}
              maxLength={1000}
              value={draft.welcome}
              onChange={(event) => setDraft({ ...draft, welcome: event.target.value })}
            />
            <small>{copy.hint}</small>
          </label>
          <div className="form-grid">
            {labels.map((key) => (
              <label key={key}>
                {copy.labels[key]}
                <input
                  maxLength={40}
                  value={draft[key]}
                  onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
                />
              </label>
            ))}
          </div>
          <RequestFeedback
            error={tooLong ? copy.tooLong : !valid ? copy.invalid : operation.error}
            reload={operation.error ? reload : undefined}
          />
          <small>{copy.info}</small>
          <div className="form-actions">
            <button
              disabled={operation.pending || !changed || !valid || tooLong}
              onClick={() => run(() => saveMenu(revision, draft))}
            >
              {copy.save}
            </button>
            <button
              className="primary"
              disabled={operation.pending || changed || published}
              onClick={() => run(() => publishMenu(revision))}
            >
              {copy.publish}
            </button>
          </div>
        </section>
        <aside className="panel form-stack">
          <h2>{copy.preview}</h2>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={hasDraft}
              onChange={(event) => setHasDraft(event.target.checked)}
            />
            {copy.withDraft}
          </label>
          <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {renderWelcome(draft.welcome, copy.example)}
          </div>
          {(hasDraft ? [draft.continueDraft, draft.deleteDraft] : [draft.newRequest])
            .concat(draft.myRequests)
            .map((label, index) => (
              <button key={index} disabled>
                {label}
              </button>
            ))}
        </aside>
      </div>
      <section className="panel form-stack">
        <h2>{copy.history}</h2>
        {history.map(({ version, author, at, content }, index) => (
          <details key={version}>
            <summary>
              №{version} · {formatMoscowTime(at)} · {author ?? copy.initial}{' '}
              {index === 0 && copy.active}
            </summary>
            <p>{content.welcome}</p>
            {labels.map((key) => (
              <div key={key}>
                {copy.labels[key]} — {content[key]}
              </div>
            ))}
            {index > 0 && (
              <button
                disabled={operation.pending}
                onClick={() => {
                  if (window.confirm(copy.confirm + version + '?')) {
                    run(() => restoreMenu(revision, version))
                  }
                }}
              >
                {copy.restore}
              </button>
            )}
          </details>
        ))}
      </section>
    </>
  )
}
