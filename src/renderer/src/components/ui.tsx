import type { ButtonHTMLAttributes, ComponentProps, ReactNode } from 'react'
import style from './ui.module.scss'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent-soft'

export function Button({
  variant = 'secondary',
  icon,
  children,
  className,
  ...props
}: ComponentProps<'button'> & {
  variant?: Variant
  icon?: ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={`${style.button} ${style[variant]} ${className ?? ''}`}
      {...props}
    >
      {icon}
      {children}
    </button>
  )
}

export function IconButton({
  label,
  children,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }): React.JSX.Element {
  return (
    <button
      type="button"
      className={`${style.iconButton} ${className ?? ''}`}
      aria-label={label}
      title={label}
      {...props}
    >
      {children}
    </button>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled
}: {
  checked: boolean
  onChange(checked: boolean): void
  label: string
  disabled?: boolean
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={style.toggle}
      onClick={() => onChange(!checked)}
    >
      <span className={style.thumb} />
    </button>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  disabled
}: {
  value: T
  options: { value: T; label: string }[]
  onChange(value: T): void
  label: string
  disabled?: boolean
}): React.JSX.Element {
  return (
    <div className={style.segmented} role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export type PillTone = 'success' | 'warning' | 'danger' | 'neutral' | 'accent' | 'lilac'

export function Pill({
  tone = 'neutral',
  dot,
  children
}: {
  tone?: PillTone
  dot?: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    <span className={`${style.pill} ${style[`pill-${tone}`]}`}>
      {dot && <span className={style.dot} />}
      {children}
    </span>
  )
}

export function Row({
  icon,
  title,
  detail,
  children
}: {
  icon?: ReactNode
  title: ReactNode
  detail?: ReactNode
  children?: ReactNode
}): React.JSX.Element {
  return (
    <div className={style.row}>
      {icon && <span className={style.rowIcon}>{icon}</span>}
      <div className={style.rowText}>
        <div className={style.rowTitle}>{title}</div>
        {detail && <div className={style.rowDetail}>{detail}</div>}
      </div>
      {children}
    </div>
  )
}
