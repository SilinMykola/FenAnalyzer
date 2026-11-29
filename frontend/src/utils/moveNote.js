import { Chess } from 'chess.js';
import { withStandardCastling } from './pgn';

const PIECES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

/**
 * The short note on an engine move ("Knight captures Bishop on f6 & delivers
 * check") in the app's language; the backend writes the same note, in
 * English only. Returns null when chess.js cannot play the move, as with
 * Chess960 castling, so the backend's note can be shown instead.
 */
export function describeMove(fen, uci, t) {
  if (!fen || !uci) return null;
  let move;
  try {
    // Chess960 castling rights named by rook files ("GBgb") are dropped, so
    // the other moves of such a position still get a note; its castling then
    // does not play and keeps the backend's note.
    move = new Chess(withStandardCastling(fen)).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  } catch {
    return null;
  }

  if (move.flags.includes('k')) return t('moveNote.castleKingside');
  if (move.flags.includes('q')) return t('moveNote.castleQueenside');

  const piece = t(`moveNote.piece.${PIECES[move.piece]}`);
  const parts = [];
  if (move.flags.includes('e')) {
    parts.push(t('moveNote.enPassant', { piece, square: move.to }));
  } else if (move.captured) {
    const victim = t(`moveNote.taken.${PIECES[move.captured]}`);
    parts.push(t('moveNote.captures', { piece, victim, square: move.to }));
  } else {
    parts.push(t('moveNote.moves', { piece, square: move.to }));
  }
  if (move.promotion) {
    parts.push(t('moveNote.promotes', { piece: t(`moveNote.taken.${PIECES[move.promotion]}`) }));
  }
  if (move.san.endsWith('+') || move.san.endsWith('#')) parts.push(t('moveNote.check'));
  return parts.join(' & ');
}
