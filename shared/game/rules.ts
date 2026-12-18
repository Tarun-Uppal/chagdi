// Every tunable rule value lives here.

/** A room is played by 6 (3 vs 3) or 4 (2 vs 2). */
export type PlayerCount = 4 | 6
export const PLAYER_COUNTS: readonly PlayerCount[] = [6, 4]

/** The values that differ between 6- and 4-player games. Everything else is shared. */
export interface ModeRules {
  players: PlayerCount
  teamSize: number
  /** Cards each player is dealt in each of the two deals (the first deal comes before bidding). */
  cardsPerDeal: number
  cardsPerPlayer: number
  tricksPerRound: number
  minBid: number
  maxBid: number
  /** What the dealer must bid when everyone before them passed. */
  forcedBid: number
  /** Half court: the declarer's team must win all of these, using the first deal only. */
  halfCourtTricks: number
  /** Full court: the declarer's team must win all of these. */
  fullCourtTricks: number
}

export const MODES: Record<PlayerCount, ModeRules> = {
  6: {
    players: 6,
    teamSize: 3,
    cardsPerDeal: 4,
    cardsPerPlayer: 8,
    tricksPerRound: 8,
    minBid: 5,
    maxBid: 8,
    forcedBid: 5,
    halfCourtTricks: 4,
    fullCourtTricks: 8,
  },
  4: {
    players: 4,
    teamSize: 2,
    cardsPerDeal: 6,
    cardsPerPlayer: 12,
    tricksPerRound: 12,
    minBid: 7,
    maxBid: 12,
    forcedBid: 7,
    halfCourtTricks: 6,
    fullCourtTricks: 12,
  },
}

export function isPlayerCount(value: unknown): value is PlayerCount {
  return value === 4 || value === 6
}

export function modeRules(players: PlayerCount): ModeRules {
  return MODES[players]
}

export function modeLabel(players: PlayerCount): string {
  const team = MODES[players].teamSize
  return `${players} players (${team} vs ${team})`
}

/** The game a room plays: Chagdi (6 or 4 players) or 28 (always 4 players). */
export type Variant = 'chagdi' | 'twentyEight'
export const VARIANTS: readonly Variant[] = ['chagdi', 'twentyEight']

export function isVariant(value: unknown): value is Variant {
  return value === 'chagdi' || value === 'twentyEight'
}

/**
 * 28: four players in two teams, a 32-card deck (7 up to Ace), card points
 * worth 28 in total. Bids are a points target; scores are game points.
 */
export const TWENTY_EIGHT = {
  mode: {
    players: 4,
    teamSize: 2,
    cardsPerDeal: 4,
    cardsPerPlayer: 8,
    tricksPerRound: 8,
    minBid: 16,
    maxBid: 28,
    forcedBid: 16,
    halfCourtTricks: 4,
    fullCourtTricks: 8,
  } satisfies ModeRules as ModeRules,
  /** All the card points in the deck; also the full court target. */
  totalPoints: 28,
  /** A K-Q declaration moves the target by this much (down for the bidding team, up for the other). */
  kqAdjust: 4,
  /** The adjusted target always stays within this range. */
  targetRange: { min: 16, max: 28 },
  scores: {
    bid: { made: 1, failed: -1 },
    halfCourt: { made: 2, failed: -2 },
    fullCourt: { made: 4, failed: -4 },
  },
} as const

export function variantLabel(variant: Variant, players: PlayerCount): string {
  return variant === 'twentyEight' ? '28 (2 vs 2)' : `Chagdi: ${modeLabel(players)}`
}

export const RULES = {
  defaultPlayers: 6 as PlayerCount,
  defaultVariant: 'chagdi' as Variant,
  scores: {
    bid: { made: 5, failed: -10 },
    halfCourt: { made: 10, failed: -20 },
    fullCourt: { made: 20, failed: -40 },
  },
  /**
   * Default length of the turn timer. The timer itself is a room setting that
   * the host turns on (it is off by default) and sets to one of turnTimeoutOptions.
   */
  turnTimeoutSeconds: 30,
  turnTimeoutOptions: [15, 30, 60, 90],
  /** Room notices (timer changes, score resets) kept for clients to announce. */
  noticesKept: 20,
  /** When a player has exactly one legal card, the server plays it after this pause. */
  autoplayDelayMs: 2000,
  /** After a disconnect pause, the player whose turn it is gets at least this long. */
  resumeGraceMs: 10000,
  username: { min: 2, max: 16 },
  teamNameMax: 20,
  defaultTeamNames: { A: 'Team A', B: 'Team B' },
  roomCodeLength: 3,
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
    trickPauseMs: 5000,
  },
} as const

export type ContractType = keyof typeof RULES.scores
