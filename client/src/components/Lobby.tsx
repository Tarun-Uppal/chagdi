import { useState } from 'react'
import { type PublicPlayer, type RoomView, RULES, type TeamId, canStartGame, variantLabel } from '../../../shared/game/index.ts'
import type { ClientAction } from '../../../shared/protocol.ts'
import { TimerSettings } from './TimerSettings.tsx'

interface Props {
  view: RoomView
  act: (a: ClientAction) => Promise<unknown>
}

const TEAMS: TeamId[] = ['A', 'B']
/** Seats are shown 1-based; Team A sits in seats 1, 3, (5) and Team B in 2, 4, (6). */
const seatLabel = (team: TeamId, i: number) => 2 * i + (team === 'A' ? 1 : 2)

export function Lobby({ view, act }: Props) {
  const isHost = view.hostId === view.you
  const me = view.players.find((p) => p.id === view.you)!
  const [copied, setCopied] = useState(false)
  const shareLink = `${window.location.origin}/?room=${view.code}`
  const check = canStartGame(view)
  const unassigned = view.players.filter((p) => !p.team)
  const count = view.players.length

  async function copy() {
    try {
      await navigator.clipboard.writeText(shareLink)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt('Copy this link', shareLink)
    }
  }

  return (
    <main className="lobby">
      <section className="panel lobby-head">
        <div>
          <div className="muted small">Room code</div>
          <div className="room-code">{view.code}</div>
        </div>
        <div className="share">
          <input readOnly value={shareLink} onFocus={(e) => e.target.select()} aria-label="Share link" />
          <button type="button" className="btn" onClick={copy}>{copied ? 'Copied!' : 'Copy link'}</button>
        </div>
        <div className="player-count" aria-live="polite">
          <div className="mode-label">{variantLabel(view.variant, view.playerCount)}</div>
          <strong>{count} / {view.playerCount}</strong> players joined
        </div>
      </section>

      {view.lastGame && (
        <section className="panel last-game" aria-label="Last game">
          Last game: {view.lastGame.teamNames.A} {view.lastGame.scores.A} - {view.lastGame.teamNames.B} {view.lastGame.scores.B}
          <span className="muted small"> · {view.lastGame.rounds} round{view.lastGame.rounds === 1 ? '' : 's'}</span>
        </section>
      )}

      <section className="teams">
        {TEAMS.map((team) => (
          <TeamColumn key={team} team={team} view={view} me={me} isHost={isHost} act={act} />
        ))}
      </section>

      <section className="panel unassigned">
        <h3>Unassigned</h3>
        {unassigned.length === 0 ? (
          <p className="muted small">Everyone has picked a team.</p>
        ) : (
          <ul className="player-list">
            {unassigned.map((p) => (
              <PlayerRow key={p.id} player={p} view={view} isHost={isHost} act={act} />
            ))}
          </ul>
        )}
      </section>

      <section className="panel lobby-settings" aria-label="Game settings">
        <TimerSettings view={view} act={act} note={view.hostId === view.you ? 'Off by default. When on, a player who runs out of time gets a random legal move.' : undefined} />
      </section>

      <section className="panel lobby-foot">
        {isHost ? (
          <>
            <button
              type="button"
              className="btn primary big"
              disabled={!check.ok}
              onClick={() => act({ type: 'start' })}
            >
              Start game
            </button>
            {!check.ok && <p className="muted">{check.reason}</p>}
          </>
        ) : (
          <p className="muted">
            {check.ok ? 'Waiting for the host to start the game…' : check.reason}
          </p>
        )}
        <button type="button" className="btn ghost" onClick={() => act({ type: 'leave' })}>Leave room</button>
      </section>
    </main>
  )
}

function TeamColumn({ team, view, me, isHost, act }: {
  team: TeamId
  view: RoomView
  me: PublicPlayer
  isHost: boolean
  act: Props['act']
}) {
  const members = view.players.filter((p) => p.team === team)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(view.teamNames[team])
  const teamSize = view.rules.teamSize
  const full = members.length >= teamSize

  async function saveName() {
    setEditing(false)
    if (name.trim() && name.trim() !== view.teamNames[team]) await act({ type: 'renameTeam', team, name })
    else setName(view.teamNames[team])
  }

  return (
    <div className={`panel team-col team-${team}`}>
      <header className="team-head">
        {editing ? (
          <input
            className="team-name-input"
            value={name}
            autoFocus
            maxLength={RULES.teamNameMax}
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void saveName()
              if (e.key === 'Escape') { setName(view.teamNames[team]); setEditing(false) }
            }}
          />
        ) : (
          <h3>{view.teamNames[team]}</h3>
        )}
        {isHost && !editing && (
          <button type="button" className="btn tiny ghost" onClick={() => { setName(view.teamNames[team]); setEditing(true) }}>
            Rename
          </button>
        )}
        <span className="muted small">{members.length} / {teamSize}</span>
      </header>
      <ol className="slots">
        {Array.from({ length: teamSize }, (_, i) => {
          const p = members[i]
          return (
            <li key={i} className={p ? 'slot filled' : 'slot empty'}>
              <span className="seat-no">Seat {seatLabel(team, i)}</span>
              {p ? (
                <PlayerRow player={p} view={view} isHost={isHost} act={act} index={i} teamSize={members.length} inline />
              ) : (
                <span className="muted">Open slot</span>
              )}
            </li>
          )
        })}
      </ol>
      {me.team !== team && (
        <button type="button" className="btn" disabled={full} onClick={() => act({ type: 'joinTeam', team })}>
          {full ? `${view.teamNames[team]} is full` : `Join ${view.teamNames[team]}`}
        </button>
      )}
      {me.team === team && (
        <button type="button" className="btn ghost" onClick={() => act({ type: 'joinTeam', team: null })}>
          Leave team
        </button>
      )}
    </div>
  )
}

function PlayerRow({ player, view, isHost, act, index, teamSize, inline }: {
  player: PublicPlayer
  view: RoomView
  isHost: boolean
  act: Props['act']
  index?: number
  teamSize?: number
  inline?: boolean
}) {
  const isMe = player.id === view.you
  const Tag = inline ? 'div' : 'li'
  return (
    <Tag className="player-row">
      <span className="player-name">
        {player.username}
        {isMe && <span className="you"> (you)</span>}
        {player.id === view.hostId && <span className="tag">host</span>}
        {!player.connected && <span className="tag warn">disconnected</span>}
      </span>
      {isHost && (
        <span className="host-controls">
          {player.team && index !== undefined && teamSize !== undefined && (
            <>
              <button type="button" className="btn tiny ghost" title="Move up a seat" disabled={index === 0}
                onClick={() => act({ type: 'reorder', playerId: player.id, dir: -1 })}>↑</button>
              <button type="button" className="btn tiny ghost" title="Move down a seat" disabled={index >= teamSize - 1}
                onClick={() => act({ type: 'reorder', playerId: player.id, dir: 1 })}>↓</button>
            </>
          )}
          <select
            className="move-select"
            aria-label={`Move ${player.username}`}
            value={player.team ?? ''}
            onChange={(e) => act({ type: 'movePlayer', playerId: player.id, team: (e.target.value || null) as TeamId | null })}
          >
            <option value="A">{view.teamNames.A}</option>
            <option value="B">{view.teamNames.B}</option>
            <option value="">Unassigned</option>
          </select>
          {!isMe && (
            <button type="button" className="btn tiny ghost danger" title="Remove from room"
              onClick={() => { if (window.confirm(`Remove ${player.username} from the room?`)) void act({ type: 'remove', playerId: player.id }) }}>
              ✕
            </button>
          )}
        </span>
      )}
    </Tag>
  )
}
