// The review of a whole game: what Stockfish's answers say about White's
// chances, and which moves gave chances away.

// Depth for each position of a game; a single position gets 20 by default.
// Over three games (159 moves) depth 16 marked 4 moves differently than a
// deeper search did, depth 14 marked 14. Depth 20 takes about 3.5 times as
// long as 16, which for a 40-move game is four minutes instead of one.
export const GAME_DEPTH = 16;

// How many percentage points of the winning chances a move has to lose.
export const INACCURACY_LOSS = 5;
export const MISTAKE_LOSS = 10;
export const BLUNDER_LOSS = 15;

// Lichess's curve, fitted to games between people: the same centipawns
// matter a lot in an even position and hardly at all in a won one.
const CENTIPAWN_WEIGHT = 0.00368208;

/** White's winning chances in percent for an evaluation in centipawns. */
export function winChance(cp) {
  return 100 / (1 + Math.exp(-CENTIPAWN_WEIGHT * cp));
}

/**
 * What an /api/analyze answer says about its position, from White's side:
 * { chance (0-100), score (the text to show), bestMove (UCI, or null once
 * the game is over) }.
 */
export function evaluationOf(analysis) {
  if (analysis.is_checkmate) {
    return analysis.turn === 'white'
      ? { chance: 0, score: '0–1', bestMove: null }
      : { chance: 100, score: '1–0', bestMove: null };
  }
  const line = analysis.lines[0];
  // The backend asks the engine unless the game is over: here, by a draw.
  if (!line) return { chance: 50, score: '½–½', bestMove: null };
  if (line.mate) {
    return {
      chance: line.mate > 0 ? 100 : 0,
      score: `${line.mate > 0 ? '' : '-'}M${Math.abs(line.mate)}`,
      bestMove: line.move_uci,
    };
  }
  return { chance: winChance(line.score_cp), score: line.score, bestMove: line.move_uci };
}

/**
 * Rates every move: 'inaccuracy', 'mistake', 'blunder' or null. evaluations
 * are of the start position and of the position after every move.
 */
export function judgeMoves(moves, evaluations) {
  return moves.map((move, i) => {
    // Moves come from chess.js or, for a Chess960 game, from the backend.
    const uci = move.uci ?? `${move.from}${move.to}${move.promotion ?? ''}`;
    // Losing chances by the best move only means the next search saw further.
    if (uci === evaluations[i].bestMove) return null;

    const change = evaluations[i + 1].chance - evaluations[i].chance;
    const loss = move.color === 'w' ? -change : change;
    if (loss >= BLUNDER_LOSS) return 'blunder';
    if (loss >= MISTAKE_LOSS) return 'mistake';
    if (loss >= INACCURACY_LOSS) return 'inaccuracy';
    return null;
  });
}
