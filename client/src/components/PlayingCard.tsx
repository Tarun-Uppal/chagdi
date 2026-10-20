import type { CSSProperties } from 'react'
import { type Card, SUIT_SYMBOLS, cardName, rankLabel, suitOf } from '../../../shared/game/index.ts'
import { isRed } from '../names.ts'

interface Props {
  card: Card
  size?: 'sm' | 'md' | 'lg'
  playable?: boolean
  dimmed?: boolean
  badge?: string
  highlight?: boolean
  className?: string
  style?: CSSProperties
  onClick?: () => void
}

export function PlayingCard({ card, size = 'md', playable, dimmed, badge, highlight, className = '', style, onClick }: Props) {
  const symbol = SUIT_SYMBOLS[suitOf(card)]
  const classes = [
    'card', `card-${size}`, isRed(card) ? 'red' : 'black',
    playable && 'playable', dimmed && 'dimmed', highlight && 'highlight', className,
  ].filter(Boolean).join(' ')
  const content = (
    <>
      <span className="corner">
        <span className="rank">{rankLabel(card)}</span>
        <span className="suit">{symbol}</span>
      </span>
      <span className="pip">{symbol}</span>
      {badge && <span className="card-badge">{badge}</span>}
    </>
  )
  if (onClick) {
    return (
      <button type="button" className={classes} style={style} onClick={onClick} disabled={!playable} aria-label={cardName(card)}>
        {content}
      </button>
    )
  }
  return <div className={classes} style={style} aria-label={cardName(card)} role="img">{content}</div>
}

export function CardBack({ size = 'sm', style, className = '' }: { size?: 'sm' | 'md'; style?: CSSProperties; className?: string }) {
  return <div className={`card card-${size} back ${className}`} style={style} aria-hidden />
}
