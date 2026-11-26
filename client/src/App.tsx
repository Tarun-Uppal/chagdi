import { FinalScores } from './components/FinalScores.tsx'
import { Home } from './components/Home.tsx'
import { Lobby } from './components/Lobby.tsx'
import { Notices } from './components/Notices.tsx'
import { Table } from './components/Table.tsx'
import { useRoom } from './useRoom.ts'

export function App() {
  const room = useRoom()
  const { view } = room

  let screen
  if (room.closed) screen = <FinalScores info={room.closed} onDone={room.dismissClosed} />
  else if (room.gameOver && view) {
    screen = <FinalScores info={room.gameOver} title="The host ended the game" doneLabel="Back to lobby" onDone={room.dismissGameOver} />
  }
  else if (room.restoring && !view) screen = <main className="loading muted">Rejoining your room…</main>
  else if (!view) screen = <Home notice={room.notice} onEnter={room.enter} />
  else if (view.status === 'lobby') screen = <Lobby view={view} act={room.act} />
  else if (view.game) {
    screen = <Table view={view} act={room.act} clockOffset={room.clockOffset} />
  } else screen = <main className="loading muted">Loading…</main>

  return (
    <>
      {!room.connected && view && <div className="conn-banner" role="status">Connection lost. Reconnecting…</div>}
      {screen}
      {view && <Notices code={view.code} notices={view.notices} />}
      {room.error && <div className="toast" role="alert">{room.error}</div>}
    </>
  )
}
