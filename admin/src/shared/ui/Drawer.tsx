import { X } from 'lucide-react'
import type { ReactNode, Ref } from 'react'
import { closeLabel } from '../constants'

export function Drawer({
  title,
  children,
  ref,
}: {
  title: string
  children: ReactNode
  ref: Ref<HTMLDialogElement>
}) {
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          event.currentTarget.close()
        }
      }}
    >
      <div className="drawer-body form-stack">
        <div className="page-heading">
          <h2>{title}</h2>
          <button
            className="icon"
            type="button"
            aria-label={closeLabel}
            onClick={(e) => e.currentTarget.closest('dialog')?.close()}
          >
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
