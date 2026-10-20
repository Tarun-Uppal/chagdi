// Every tunable rule value lives here.

export const RULES = {
  players: 6,
  teamSize: 3,
  cardsPerDeal: 4,
  minBid: 5,
  maxBid: 8,
  tricksPerHand: 8,
  halfCourtTricks: 4,
  scores: {
    bid: { made: 5, failed: -10 },
    halfCourt: { made: 10, failed: -20 },
    fullCourt: { made: 20, failed: -40 },
  },
  username: { min: 2, max: 16 },
  teamNameMax: 20,
  defaultTeamNames: { A: 'Team A', B: 'Team B' },
  roomCodeLength: 5,
  roomTtlMs: 48 * 60 * 60 * 1000,
  /** How long a closed or expired room is kept so players can still see final scores. */
  closedRoomGraceMs: 10 * 60 * 1000,
  /** How often the self-hosted server purges expired rooms (Redis expires keys itself). */
  cleanupIntervalMs: 15 * 60 * 1000,
  expiryWarningMs: 60 * 60 * 1000,
  // Clients poll for updates; a player who hasn't polled for a while counts as disconnected.
  pollIntervalMs: 1000,
  hiddenTabPollIntervalMs: 3000,
  presenceTimeoutMs: 20 * 1000,
  // How long the server waits in each automatic phase, so clients can animate.
  timing: {
    dealing1Ms: 1200,
    dealing2Ms: 1200,
    blindTrumpRevealMs: 900,
  },
} as const

export type ContractType = keyof typeof RULES.scores
