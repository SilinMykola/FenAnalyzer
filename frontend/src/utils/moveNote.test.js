import { describe, expect, it } from 'vitest';
import { translate } from '../i18n';
import { describeMove } from './moveNote';

const en = (key, params) => translate('en', key, params);
const ru = (key, params) => translate('ru', key, params);
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('describeMove', () => {
  // Each English note is the one the backend's explain_move writes for the
  // same move (tests/test_backend_api.py and tests/test_backend_helpers.py).
  it.each([
    ['a quiet move', START, 'e2e4', 'Pawn moves to e4'],
    ['a capture', 'rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', 'e4d5', 'Pawn captures Pawn on d5'],
    ['a move that checks', '6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', 'a1a8', 'Rook moves to a8 & delivers check'],
    ['an en passant capture', '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1', 'e5d6', 'Pawn captures pawn en passant on d6'],
    ['a promotion', '4k3/P7/8/8/8/8/8/4K3 w - - 0 1', 'a7a8n', 'Pawn moves to a8 & promotes to Knight'],
    ['short castling', 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'e1g1', 'Castles Kingside (O-O) to tuck king safely'],
    ['long castling', 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'e1c1', 'Castles Queenside (O-O-O) connecting the rooks'],
  ])('writes %s as the backend does', (_, fen, uci, note) => {
    expect(describeMove(fen, uci, en)).toBe(note);
  });

  it('names the piece taken as the object of the sentence', () => {
    const fen = 'rnbqkb1r/pppppppp/5n2/8/8/2N5/PPPPPPPP/R1BQKBNR w KQkq - 0 1';
    expect(describeMove(fen, 'c3d5', ru)).toBe('Конь идёт на d5');
    const knightTakesQueen = '4k3/8/3q4/8/4N3/8/8/4K3 w - - 0 1';
    expect(describeMove(knightTakesQueen, 'e4d6', ru)).toBe('Конь берёт ферзя на d6 & объявляет шах');
  });

  it('writes the moves of a Chess960 position whose castling rights name rook files', () => {
    const chess960 = 'nrk3rb/pppppppp/8/8/8/8/PPPPPPPP/NRK3RB w GBgb - 0 1';

    expect(describeMove(chess960, 'b2b3', ru)).toBe('Пешка идёт на b3');
    // Chess960 castling, sent as the king taking its own rook, does not play.
    expect(describeMove(chess960, 'c1g1', ru)).toBeNull();
  });

  it('gives nothing for a move it cannot play, so the backend note is shown', () => {
    expect(describeMove(START, 'e2e5', en)).toBeNull();
    expect(describeMove('not a fen', 'e2e4', en)).toBeNull();
    expect(describeMove(undefined, 'e2e4', en)).toBeNull();
  });
});
