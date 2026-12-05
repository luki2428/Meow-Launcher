import { useEffect, useRef } from 'react'
import type { ConfirmOptions } from '../lib/app'
import style from './ConfirmDialog.module.scss'
import { Button } from './ui'

/** Modal question before an irreversible action. Escape and the scrim cancel. */
export function ConfirmDialog({
  title,
  message,
  confirm,
  tone = 'accent',
  onClose
}: ConfirmOptions & { onClose(confirmed: boolean): void }): React.JSX.Element {
  const cancel = useRef<HTMLButtonElement>(null)
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  })

  useEffect(() => {
    // The safe choice gets focus once, so Enter never confirms by accident.
    cancel.current?.focus()
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') closeRef.current(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div
      className={style.scrim}
      onMouseDown={(event) => event.target === event.currentTarget && onClose(false)}
    >
      <div
        className={style.dialog}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-message"
      >
        <h2 id="confirm-title" className={style.title}>
          {title}
        </h2>
        <p id="confirm-message" className={style.message}>
          {message}
        </p>
        <div className={style.actions}>
          <Button ref={cancel} variant="ghost" onClick={() => onClose(false)}>
            Anuluj
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={() => onClose(true)}>
            {confirm}
          </Button>
        </div>
      </div>
    </div>
  )
}
