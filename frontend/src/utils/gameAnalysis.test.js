import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { evaluationOf, judgeMoves, winChance } from './gameAnalysis';

// An /api/analyze answer with one engine line.
const answer = (line) => ({
  turn: 'white',
  is_checkmate: false,
  lines: [{ move_uci: 'a2a3', score: '+0.00', score_cp: 0, mate: null, ...line }],
});

describe('winChance', () => {
  it.each([
    [0, 50],
    [100, 59.1],
    [-100, 40.9],
    [500, 86.3],
    [1000, 97.5],
  ])("turns %s centipawns into White's %s%%", (cp, chance) => {
    expect(winChance(cp)).toBeCloseTo(chance, 1);
  });
});

describe('evaluationOf', () => {
  it("reads the first line, already told from White's side", () => {
    const evaluation = evaluationOf(answer({ move_uci: 'e2e4', score: '-1.00', score_cp: -100 }));

    expect(evaluation).toEqual({ chance: winChance(-100), score: '-1.00', bestMove: 'e2e4' });
  });

  it.each([
    [3, 100, 'M3'],
    [-2, 0, '-M2'],
  ])('counts a forced mate (%s) as a decided game', (mate, chance, score) => {
    // The backend's own text for a mate is a huge pawn count.
    const evaluation = evaluationOf(answer({ mate, score: '+999.97', score_cp: 99997 }));

    expect(evaluation).toMatchObject({ chance, score });
  });

  it.each([
    ['white', 0, '0–1'],
    ['black', 100, '1–0'],
  ])('gives a checkmate to the side that is not %s', (turn, chance, score) => {
    expect(evaluationOf({ turn, is_checkmate: true, lines: [] })).toEqual({
      chance,
      score,
      bestMove: null,
    });
  });

  it('counts a stalemate or another drawn end as even', () => {
    expect(evaluationOf({ turn: 'black', is_checkmate: false, lines: [] })).toEqual({
      chance: 50,
      score: '½–½',
      bestMove: null,
    });
  });
});

describe('judgeMoves', () => {
  const evaluations = (chances, bestMove = null) =>
    chances.map((chance) => ({ chance, score: '', bestMove }));
  const white = { color: 'w', from: 'e2', to: 'e4' };
  const black = { color: 'b', from: 'e7', to: 'e5' };

  it.each([
    [4.9, null],
    [5, 'inaccuracy'],
    [9.9, 'inaccuracy'],
    [10, 'mistake'],
    [14.9, 'mistake'],
    [15, 'blunder'],
    [100, 'blunder'],
  ])("rates a loss of %s points of White's chances as %s", (loss, verdict) => {
    expect(judgeMoves([white], evaluations([100, 100 - loss]))).toEqual([verdict]);
  });

  it("measures Black's loss by White's gain", () => {
    expect(judgeMoves([black], evaluations([50, 80]))).toEqual(['blunder']);
    expect(judgeMoves([black], evaluations([80, 50]))).toEqual([null]);
  });

  it('does not mark a gain', () => {
    expect(judgeMoves([white], evaluations([50, 80]))).toEqual([null]);
  });

  it('goes by the colour of the move when Black starts', () => {
    expect(judgeMoves([black, white], evaluations([50, 80, 60]))).toEqual(['blunder', 'blunder']);
  });

  it('marks a small loss in an even position but not the same centipawns in a won one', () => {
    const lossOf200 = (from) => evaluations([winChance(from), winChance(from - 200)]);

    expect(judgeMoves([white], lossOf200(100))).toEqual(['blunder']);
    expect(judgeMoves([white], lossOf200(1200))).toEqual([null]);
  });

  it("does not mark the engine's own first choice, whatever the next search finds", () => {
    expect(judgeMoves([white], evaluations([80, 20], 'e2e4'))).toEqual([null]);
    expect(judgeMoves([white], evaluations([80, 20], 'e2e3'))).toEqual(['blunder']);
  });

  it('tells a promotion to another piece from the first choice', () => {
    const game = new Chess('8/P6k/8/8/8/8/8/K7 w - - 0 1');
    game.move('a8=N');
    const moves = game.history({ verbose: true });

    expect(judgeMoves(moves, evaluations([100, 50], 'a7a8q'))).toEqual(['blunder']);
    expect(judgeMoves(moves, evaluations([100, 50], 'a7a8n'))).toEqual([null]);
  });

  it('knows Chess960 castling, which the backend writes as king takes rook', () => {
    const castling = { color: 'w', san: 'O-O-O', uci: 'c1a1' };

    expect(judgeMoves([castling], evaluations([80, 20], 'c1a1'))).toEqual([null]);
  });
});
