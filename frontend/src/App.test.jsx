import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import {
  analyzeFen,
  calibrateLocalReader,
  checkBackendHealth,
  getAiCommentary,
  getLocalReaderStatus,
  listGeminiModels,
  parsePgn,
  recognizeImage,
} from './api/chessApi';
import { chessboardProps } from './test/mockChessboard';

// App is tested together with its real child components. Only the edges are
// replaced: the backend (chessApi), the drag-and-drop board and the sound.
vi.mock('./api/chessApi');
vi.mock('react-chessboard', () => import('./test/mockChessboard'));
vi.mock('./utils/sound');

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const AFTER_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
const AFTER_E4_E5_NF3 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2';

const ANALYSIS = {
  fen: START_FEN,
  turn: 'white',
  is_check: false,
  is_checkmate: false,
  is_stalemate: false,
  verbal_verdict: 'Even position (balanced game)',
  material: { white: 39, black: 39, diff: 0 },
  wdl: null,
  stats: { depth: 16 },
  lines: [
    {
      rank: 1,
      move_uci: 'e2e4',
      move_san: 'e4',
      score: '+0.30',
      pv_san: ['e4', 'e5', 'Nf3'],
      pv_uci: ['e2e4', 'e7e5', 'g1f3'],
      explanation: 'Pawn moves to e4',
    },
  ],
};

const PGN = `[White "Alice"]
[Black "Bob"]
[Result "1-0"]

1. e4 e5 2. Nf3 1-0`;

// A Chess960 game as Chess.com exports it: castling rights as rook files.
const CHESS960_PGN = `[Event "Chess960"]
[Site "Chess.com"]
[White "Kolanimir"]
[Black "Lucien093"]
[Result "*"]
[Variant "Chess960"]
[SetUp "1"]
[FEN "rbkrnqbn/pppppppp/8/8/8/8/PPPPPPPP/RBKRNQBN w DAda - 0 1"]
[initialSetup "rbkrnqbn/pppppppp/8/8/8/8/PPPPPPPP/RBKRNQBN w DAda - 0 1"]

1. f4 f5 2. Bd4 Nf6 3. c3 Bc4 4. d3 Bd5 *`;
const CHESS960_FINAL = 'rbkr1q1n/ppppp1pp/5n2/3b1p2/3B1P2/2PP4/PP2P1PP/RBKRNQ1N w - - 1 5';

// A Chess960 game in which both sides castle long, as the backend's
// /api/parse-pgn returns it (taken from the real endpoint).
const CASTLING_960_PGN = `[White "Kolanimir"]
[Black "Lucien093"]
[Variant "Chess960"]
[SetUp "1"]
[FEN "rbkrnqbn/pppppppp/8/8/8/8/PPPPPPPP/RBKRNQBN w DAda - 0 1"]

1. Nf3 Nf6 2. Re1 Re8 3. c3 c6 4. Bxh7 Bxh2 5. O-O-O O-O-O *`;
const CASTLING_960_PARSED = {
  "success": true,
  "headers": {
    "Event": "?",
    "Site": "?",
    "Date": "????.??.??",
    "Round": "?",
    "White": "Kolanimir",
    "Black": "Lucien093",
    "Result": "*",
    "Variant": "Chess960",
    "SetUp": "1",
    "FEN": "rbkrnqbn/pppppppp/8/8/8/8/PPPPPPPP/RBKRNQBN w DAda - 0 1"
  },
  "moves": [
    {
      "san": "Nf3",
      "uci": "e1f3",
      "color": "w",
      "before": "rbkrnqbn/pppppppp/8/8/8/8/PPPPPPPP/RBKRNQBN w DAda - 0 1"
    },
    {
      "san": "Nf6",
      "uci": "e8f6",
      "color": "b",
      "before": "rbkrnqbn/pppppppp/8/8/8/5N2/PPPPPPPP/RBKR1QBN b DAda - 1 1"
    },
    {
      "san": "Re1",
      "uci": "d1e1",
      "color": "w",
      "before": "rbkr1qbn/pppppppp/5n2/8/8/5N2/PPPPPPPP/RBKR1QBN w DAda - 2 2"
    },
    {
      "san": "Re8",
      "uci": "d8e8",
      "color": "b",
      "before": "rbkr1qbn/pppppppp/5n2/8/8/5N2/PPPPPPPP/RBK1RQBN b Ada - 3 2"
    },
    {
      "san": "c3",
      "uci": "c2c3",
      "color": "w",
      "before": "rbk1rqbn/pppppppp/5n2/8/8/5N2/PPPPPPPP/RBK1RQBN w Aa - 4 3"
    },
    {
      "san": "c6",
      "uci": "c7c6",
      "color": "b",
      "before": "rbk1rqbn/pppppppp/5n2/8/8/2P2N2/PP1PPPPP/RBK1RQBN b Aa - 0 3"
    },
    {
      "san": "Bxh7",
      "uci": "b1h7",
      "color": "w",
      "before": "rbk1rqbn/pp1ppppp/2p2n2/8/8/2P2N2/PP1PPPPP/RBK1RQBN w Aa - 0 4"
    },
    {
      "san": "Bxh2",
      "uci": "b8h2",
      "color": "b",
      "before": "rbk1rqbn/pp1ppppB/2p2n2/8/8/2P2N2/PP1PPPPP/R1K1RQBN b Aa - 0 4"
    },
    {
      "san": "O-O-O",
      "uci": "c1a1",
      "color": "w",
      "before": "r1k1rqbn/pp1ppppB/2p2n2/8/8/2P2N2/PP1PPPPb/R1K1RQBN w Aa - 0 5"
    },
    {
      "san": "O-O-O",
      "uci": "c8a8",
      "color": "b",
      "before": "r1k1rqbn/pp1ppppB/2p2n2/8/8/2P2N2/PP1PPPPb/2KRRQBN b a - 1 5"
    }
  ],
  "fens": [
    "rbkrnqbn/pppppppp/8/8/8/8/PPPPPPPP/RBKRNQBN w DAda - 0 1",
    "rbkrnqbn/pppppppp/8/8/8/5N2/PPPPPPPP/RBKR1QBN b DAda - 1 1",
    "rbkr1qbn/pppppppp/5n2/8/8/5N2/PPPPPPPP/RBKR1QBN w DAda - 2 2",
    "rbkr1qbn/pppppppp/5n2/8/8/5N2/PPPPPPPP/RBK1RQBN b Ada - 3 2",
    "rbk1rqbn/pppppppp/5n2/8/8/5N2/PPPPPPPP/RBK1RQBN w Aa - 4 3",
    "rbk1rqbn/pppppppp/5n2/8/8/2P2N2/PP1PPPPP/RBK1RQBN b Aa - 0 3",
    "rbk1rqbn/pp1ppppp/2p2n2/8/8/2P2N2/PP1PPPPP/RBK1RQBN w Aa - 0 4",
    "rbk1rqbn/pp1ppppB/2p2n2/8/8/2P2N2/PP1PPPPP/R1K1RQBN b Aa - 0 4",
    "r1k1rqbn/pp1ppppB/2p2n2/8/8/2P2N2/PP1PPPPb/R1K1RQBN w Aa - 0 5",
    "r1k1rqbn/pp1ppppB/2p2n2/8/8/2P2N2/PP1PPPPb/2KRRQBN b a - 1 5",
    "2krrqbn/pp1ppppB/2p2n2/8/8/2P2N2/PP1PPPPb/2KRRQBN w - - 2 6"
  ],
  "chess960": true,
  "error": null
};


// Every FEN the backend has been asked to analyze, in order.
const analyzedFens = () => analyzeFen.mock.calls.map(([fen]) => fen);
const lastAnalyzedFen = () => analyzedFens().at(-1);

async function renderApp() {
  render(<App />);
  // Let the mount-time health check and first analysis settle.
  await screen.findByText('Even position (balanced game)');
}

beforeEach(() => {
  vi.mocked(checkBackendHealth).mockResolvedValue({ ok: true });
  vi.mocked(analyzeFen).mockResolvedValue(ANALYSIS);
  vi.mocked(getAiCommentary).mockResolvedValue({ success: true, commentary: 'Take the centre.' });
  vi.mocked(listGeminiModels).mockResolvedValue({
    success: true,
    models: ['gemini-2.5-flash-lite', 'gemini-3.8-flash'],
    default_model: 'gemini-3.8-flash',
  });
  vi.mocked(getLocalReaderStatus).mockResolvedValue({ calibrated: false });
});

describe('App start-up', () => {
  it('analyzes the starting position with depth 20 and 3 lines', async () => {
    await renderApp();

    expect(analyzeFen).toHaveBeenCalledWith(START_FEN, 20, 3, false);
    expect(chessboardProps().position).toBe(START_FEN);
  });

  it('reports a running backend', async () => {
    await renderApp();

    expect(screen.getByText('Stockfish Ready')).toBeInTheDocument();
  });

  it('reports an unreachable backend', async () => {
    vi.mocked(checkBackendHealth).mockResolvedValue({ ok: false });
    vi.mocked(analyzeFen).mockRejectedValue(new Error('Failed to fetch'));
    render(<App />);

    expect(await screen.findByText('Backend Offline')).toBeInTheDocument();
  });

  it('shows an analysis error in a banner that can be closed', async () => {
    const user = userEvent.setup();
    vi.mocked(analyzeFen).mockRejectedValue(new Error('Stockfish binary not found'));
    render(<App />);

    expect(await screen.findByText('Stockfish binary not found')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close' }));

    expect(screen.queryByText('Stockfish binary not found')).not.toBeInTheDocument();
  });
});

describe('App playing moves', () => {
  it('plays a legal dragged move and analyzes the new position', async () => {
    await renderApp();

    let accepted;
    act(() => {
      accepted = chessboardProps().onPieceDrop('e2', 'e4', 'wP');
    });

    expect(accepted).toBe(true);
    expect(chessboardProps().position).toBe(AFTER_E4);
    await waitFor(() => expect(lastAnalyzedFen()).toBe(AFTER_E4));
  });

  it('plays a move by clicking a piece and then a marked square', async () => {
    await renderApp();

    act(() => chessboardProps().onSquareClick('g1', 'wN'));
    expect(Object.keys(chessboardProps().customSquareStyles).sort()).toEqual(['f3', 'g1', 'h3']);

    act(() => chessboardProps().onSquareClick('f3'));

    const AFTER_NF3 = 'rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R b KQkq - 1 1';
    expect(chessboardProps().position).toBe(AFTER_NF3);
    expect(chessboardProps().customSquareStyles).toEqual({});
    await waitFor(() => expect(lastAnalyzedFen()).toBe(AFTER_NF3));
  });

  it('marks no moves for the side not to move', async () => {
    await renderApp();

    act(() => chessboardProps().onSquareClick('e7', 'bP'));

    expect(chessboardProps().customSquareStyles).toEqual({});
  });

  it('promotes by clicks to the chosen piece', async () => {
    const BEFORE = '4k3/P7/8/8/8/8/8/4K3 w - - 0 1';
    await renderApp();
    fireEvent.change(screen.getByLabelText('FEN Position or PGN'), { target: { value: BEFORE } });

    act(() => chessboardProps().onSquareClick('a7', 'wP'));
    act(() => chessboardProps().onSquareClick('a8'));
    act(() => {
      chessboardProps().onPromotionPieceSelect('wN');
    });

    expect(chessboardProps().position).toBe('N3k3/8/8/8/8/8/8/4K3 b - - 0 1');
  });

  it('marks no moves while the board shows a half-typed FEN', async () => {
    await renderApp();
    fireEvent.change(screen.getByLabelText('FEN Position or PGN'), { target: { value: '8/8/8' } });

    act(() => chessboardProps().onSquareClick('g1', 'wN'));

    expect(chessboardProps().customSquareStyles).toEqual({});
  });

  it('rejects an illegal dragged move', async () => {
    await renderApp();
    const callsBefore = analyzeFen.mock.calls.length;

    let accepted;
    act(() => {
      accepted = chessboardProps().onPieceDrop('e2', 'e5', 'wP');
    });

    expect(accepted).toBe(false);
    expect(chessboardProps().position).toBe(START_FEN);
    expect(analyzeFen).toHaveBeenCalledTimes(callsBefore);
  });

  it('promotes a pawn to the piece chosen in the promotion dialog', async () => {
    await renderApp();
    fireEvent.change(screen.getByLabelText('FEN Position or PGN'), {
      target: { value: '8/4P3/8/8/8/8/k7/4K3 w - - 0 1' },
    });

    let accepted;
    act(() => {
      // The board's dialog reports the chosen piece in place of the pawn.
      accepted = chessboardProps().onPieceDrop('e7', 'e8', 'wN');
    });

    expect(accepted).toBe(true);
    expect(chessboardProps().position).toBe('4N3/8/8/8/8/8/k7/4K3 b - - 0 1');
  });

  it('promotes a Black pawn to the chosen piece too', async () => {
    await renderApp();
    fireEvent.change(screen.getByLabelText('FEN Position or PGN'), {
      target: { value: '4k3/8/8/8/8/8/p7/4K3 b - - 0 1' },
    });

    act(() => {
      chessboardProps().onPieceDrop('a2', 'a1', 'bR');
    });

    expect(chessboardProps().position).toBe('4k3/8/8/8/8/8/8/r3K3 w - - 0 2');
  });

  it("plays the engine's best move", async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.click(screen.getByRole('button', { name: /Play Best Move \(e2e4\)/ }));

    expect(chessboardProps().position).toBe(AFTER_E4);
    await waitFor(() => expect(lastAnalyzedFen()).toBe(AFTER_E4));
  });

  it('shows the best move as an arrow', async () => {
    await renderApp();

    expect(chessboardProps().customArrows).toEqual([['e2', 'e4', expect.any(String)]]);
  });

  it('resets everything to the starting position', async () => {
    const user = userEvent.setup();
    await renderApp();
    act(() => {
      chessboardProps().onPieceDrop('e2', 'e4', 'wP');
    });

    await user.click(screen.getByRole('button', { name: /Reset Board/ }));

    expect(chessboardProps().position).toBe(START_FEN);
    await waitFor(() => expect(lastAnalyzedFen()).toBe(START_FEN));
  });
});

describe('App FEN tab', () => {
  it('analyzes a preset position on demand', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.click(screen.getByRole('button', { name: 'Endgame (Rook + Pawn)' }));
    await user.click(screen.getByRole('button', { name: /Analyze with Stockfish/ }));

    expect(chessboardProps().position).toBe('8/8/5k2/R7/4P3/8/5K2/8 w - - 0 1');
    expect(lastAnalyzedFen()).toBe('8/8/5k2/R7/4P3/8/5K2/8 w - - 0 1');
  });

  it('clears the FEN box on reset while the board goes back to the start', async () => {
    const user = userEvent.setup();
    await renderApp();
    await user.click(screen.getByRole('button', { name: 'Endgame (Rook + Pawn)' }));
    await user.click(screen.getByRole('button', { name: /Analyze with Stockfish/ }));

    await user.click(screen.getByRole('button', { name: /Reset Board/ }));

    expect(screen.getByLabelText('FEN Position or PGN')).toHaveValue('');
    expect(chessboardProps().position).toBe(START_FEN);
    // Nothing to analyze until a new FEN is entered.
    expect(screen.getByRole('button', { name: /Analyze with Stockfish/ })).toBeDisabled();
    await waitFor(() => expect(lastAnalyzedFen()).toBe(START_FEN));
  });

  it('analyzes a FEN typed in after a reset', async () => {
    const user = userEvent.setup();
    await renderApp();
    await user.click(screen.getByRole('button', { name: /Reset Board/ }));

    const fen = '4k3/8/8/8/8/8/8/R3K3 w - - 0 1';
    await user.type(screen.getByLabelText('FEN Position or PGN'), fen);
    await user.click(screen.getByRole('button', { name: /Analyze with Stockfish/ }));

    expect(chessboardProps().position).toBe(fen);
    expect(lastAnalyzedFen()).toBe(fen);
  });

  it('fills the FEN box again when a move is played after a reset', async () => {
    const user = userEvent.setup();
    await renderApp();
    await user.click(screen.getByRole('button', { name: /Reset Board/ }));

    act(() => {
      chessboardProps().onPieceDrop('e2', 'e4', 'wP');
    });

    expect(screen.getByLabelText('FEN Position or PGN')).toHaveValue(AFTER_E4);
  });

  it('does not analyze while a slider is moved', async () => {
    await renderApp();
    const callsBefore = analyzeFen.mock.calls.length;

    fireEvent.change(screen.getByLabelText(/Depth:/), { target: { value: '24' } });
    fireEvent.change(screen.getByLabelText(/Lines:/), { target: { value: '5' } });

    expect(screen.getByLabelText(/Depth:/)).toHaveValue('24');
    expect(analyzeFen).toHaveBeenCalledTimes(callsBefore);
  });

  it('analyzes the position on the board with the depth and lines applied', async () => {
    const user = userEvent.setup();
    await renderApp();
    act(() => {
      chessboardProps().onPieceDrop('e2', 'e4', 'wP');
    });
    await waitFor(() => expect(lastAnalyzedFen()).toBe(AFTER_E4));

    fireEvent.change(screen.getByLabelText(/Depth:/), { target: { value: '24' } });
    fireEvent.change(screen.getByLabelText(/Lines:/), { target: { value: '5' } });
    await user.click(screen.getByRole('button', { name: /Apply/ }));

    await waitFor(() => expect(analyzeFen).toHaveBeenLastCalledWith(AFTER_E4, 24, 5, false));
    expect(screen.queryByRole('button', { name: /Apply/ })).not.toBeInTheDocument();
  });

  it('keeps the applied depth for the moves played next', async () => {
    const user = userEvent.setup();
    await renderApp();
    fireEvent.change(screen.getByLabelText(/Depth:/), { target: { value: '12' } });
    await user.click(screen.getByRole('button', { name: /Apply/ }));

    act(() => {
      chessboardProps().onPieceDrop('e2', 'e4', 'wP');
    });

    await waitFor(() => expect(analyzeFen).toHaveBeenLastCalledWith(AFTER_E4, 12, 3, false));
  });
});

describe('App PGN tab', () => {
  async function loadPgn(user, pgn = PGN) {
    await user.click(screen.getByRole('button', { name: 'PGN Game Explorer' }));
    await user.click(screen.getByRole('button', { name: /Import \/ Paste PGN/ }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: pgn } });
    await user.click(screen.getByRole('button', { name: 'Parse & Load Game' }));
  }

  it('loads a game and jumps to its final position', async () => {
    const user = userEvent.setup();
    await renderApp();

    await loadPgn(user);

    expect(screen.getByText('Alice vs Bob')).toBeInTheDocument();
    expect(document.querySelector('.pgn-counter')).toHaveTextContent('Move 3 / 3');
    expect(chessboardProps().position).toBe(AFTER_E4_E5_NF3);
    await waitFor(() => expect(lastAnalyzedFen()).toBe(AFTER_E4_E5_NF3));
  });

  it('has the depth and lines too, and Apply analyzes the game position shown', async () => {
    const user = userEvent.setup();
    await renderApp();
    await loadPgn(user);
    await waitFor(() => expect(lastAnalyzedFen()).toBe(AFTER_E4_E5_NF3));

    fireEvent.change(screen.getByLabelText(/Depth:/), { target: { value: '24' } });
    await user.click(screen.getByRole('button', { name: /Apply/ }));

    await waitFor(() =>
      expect(analyzeFen).toHaveBeenLastCalledWith(AFTER_E4_E5_NF3, 24, 3, false)
    );
  });

  // An engine line for the game's final position, after 1. e4 e5 2. Nf3.
  const AFTER_NF3_ANALYSIS = {
    ...ANALYSIS,
    fen: AFTER_E4_E5_NF3,
    turn: 'black',
    lines: [
      {
        rank: 1,
        move_uci: 'b8c6',
        move_san: 'Nc6',
        score: '+0.30',
        pv_san: ['Nc6', 'Bb5', 'a6'],
        pv_uci: ['b8c6', 'f1b5', 'a7a6'],
        explanation: 'Knight moves to c6',
      },
    ],
  };

  async function previewEngineMove(user, san) {
    vi.mocked(analyzeFen).mockResolvedValue(AFTER_NF3_ANALYSIS);
    const line = await waitFor(() => {
      const found = document.querySelector('.line-item');
      expect(found).not.toBeNull();
      return found;
    });
    await user.click(within(line).getByRole('button', { name: san }));
    expect(screen.getByText('Line #1')).toBeInTheDocument();
  }

  it('leaves an engine line preview when another game is loaded', async () => {
    const user = userEvent.setup();
    vi.mocked(analyzeFen).mockResolvedValue(AFTER_NF3_ANALYSIS);
    await renderApp();
    await loadPgn(user);
    await previewEngineMove(user, 'a6');

    await user.click(screen.getByRole('button', { name: /Import \/ Paste PGN/ }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: PGN } });
    await user.click(screen.getByRole('button', { name: 'Parse & Load Game' }));

    expect(screen.queryByText('Line #1')).not.toBeInTheDocument();
    expect(chessboardProps().position).toBe(AFTER_E4_E5_NF3);
  });

  it('leaves an engine line preview when stepping through the game', async () => {
    const user = userEvent.setup();
    vi.mocked(analyzeFen).mockResolvedValue(AFTER_NF3_ANALYSIS);
    await renderApp();
    await loadPgn(user);
    await previewEngineMove(user, 'a6');

    await user.click(screen.getByTitle('Previous move (← Arrow)'));

    expect(screen.queryByText('Line #1')).not.toBeInTheDocument();
    expect(chessboardProps().position).toBe(AFTER_E4_E5);
  });

  it('reports a PGN it cannot parse', async () => {
    const user = userEvent.setup();
    await renderApp();

    await loadPgn(user, '1. e4 e5 2. Ke3');

    expect(screen.getByText(/Failed to parse PGN/)).toBeInTheDocument();
  });

  it('has the backend replay a Chess960 game, castling included', async () => {
    const user = userEvent.setup();
    vi.mocked(parsePgn).mockResolvedValue(CASTLING_960_PARSED);
    await renderApp();

    await loadPgn(user, CASTLING_960_PGN);

    expect(parsePgn).toHaveBeenCalledWith(CASTLING_960_PGN);
    expect(screen.queryByText(/Failed to parse PGN/)).not.toBeInTheDocument();
    expect(screen.getByText('Kolanimir vs Lucien093')).toBeInTheDocument();
    expect(document.querySelector('.pgn-counter')).toHaveTextContent('Move 10 / 10');
    expect(screen.getAllByText('O-O-O')).toHaveLength(2);
    const finalFen = CASTLING_960_PARSED.fens.at(-1);
    expect(chessboardProps().position).toBe(finalFen);
    // Analyzed as Chess960, so Stockfish plays Chess960 castling.
    await waitFor(() => expect(analyzeFen).toHaveBeenLastCalledWith(finalFen, 20, 3, true));
  });

  it('steps back before castling and keeps the rights written as rook files', async () => {
    const user = userEvent.setup();
    vi.mocked(parsePgn).mockResolvedValue(CASTLING_960_PARSED);
    await renderApp();
    await loadPgn(user, CASTLING_960_PGN);

    await user.click(screen.getByTitle(/Previous move/));
    await user.click(screen.getByTitle(/Previous move/));

    const beforeCastling = CASTLING_960_PARSED.fens[8];
    expect(beforeCastling.split(' ')[2]).toBe('Aa');
    expect(chessboardProps().position).toBe(beforeCastling);
    await waitFor(() => expect(analyzeFen).toHaveBeenLastCalledWith(beforeCastling, 20, 3, true));
  });

  it("shows the backend's reason when a Chess960 game cannot be read", async () => {
    const user = userEvent.setup();
    vi.mocked(parsePgn).mockResolvedValue({
      success: false,
      error: "Failed to parse PGN: illegal san: 'O-O' in r1k1rqbn/...",
    });
    await renderApp();

    await loadPgn(user, CASTLING_960_PGN);

    expect(await screen.findByText(/Failed to parse PGN: illegal san: 'O-O'/)).toBeInTheDocument();
  });

  it('goes back to standard analysis once an ordinary game is loaded', async () => {
    const user = userEvent.setup();
    vi.mocked(parsePgn).mockResolvedValue(CASTLING_960_PARSED);
    await renderApp();
    await loadPgn(user, CASTLING_960_PGN);

    // The import box closed after the first game; the helper opens it again.
    await loadPgn(user, PGN);

    await waitFor(() => expect(analyzeFen).toHaveBeenLastCalledWith(AFTER_E4_E5_NF3, 20, 3, false));
  });

  it('steps through the game with the buttons', async () => {
    const user = userEvent.setup();
    await renderApp();
    await loadPgn(user);

    await user.click(screen.getByTitle(/Previous move/));
    expect(chessboardProps().position).toBe(AFTER_E4_E5);

    await user.click(screen.getByTitle(/Start of game/));
    expect(chessboardProps().position).toBe(START_FEN);

    await user.click(screen.getByTitle(/Next move/));
    expect(chessboardProps().position).toBe(AFTER_E4);

    await user.click(screen.getByTitle(/End of game/));
    expect(chessboardProps().position).toBe(AFTER_E4_E5_NF3);
  });

  it('jumps to a clicked move', async () => {
    const user = userEvent.setup();
    await renderApp();
    await loadPgn(user);

    await user.click(within(screen.getByRole('table')).getByRole('button', { name: 'e4' }));

    expect(chessboardProps().position).toBe(AFTER_E4);
    await waitFor(() => expect(lastAnalyzedFen()).toBe(AFTER_E4));
  });

  it('steps through the game with the arrow keys', async () => {
    const user = userEvent.setup();
    await renderApp();
    await loadPgn(user);

    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(chessboardProps().position).toBe(AFTER_E4);

    await user.keyboard('{ArrowRight}');
    expect(chessboardProps().position).toBe(AFTER_E4_E5);
  });

  it('ignores arrow keys while typing in a text field', async () => {
    const user = userEvent.setup();
    await renderApp();
    await loadPgn(user);
    await user.click(screen.getByRole('button', { name: /Import \/ Paste PGN/ }));

    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'ArrowLeft' });

    expect(chessboardProps().position).toBe(AFTER_E4_E5_NF3);
  });

  it('ignores arrow keys on the FEN tab', async () => {
    const user = userEvent.setup();
    await renderApp();
    await loadPgn(user);
    await user.click(screen.getByRole('button', { name: 'FEN Analyzer' }));

    await user.keyboard('{ArrowLeft}');

    expect(chessboardProps().position).toBe(AFTER_E4_E5_NF3);
  });

  it('clears the game', async () => {
    const user = userEvent.setup();
    await renderApp();
    await loadPgn(user);

    await user.click(screen.getByRole('button', { name: /Clear Game/ }));

    expect(screen.getByText('No PGN game loaded yet.')).toBeInTheDocument();
    expect(chessboardProps().position).toBe(START_FEN);
  });
});

describe('App game analysis', () => {
  const importPgn = (pgn) =>
    fireEvent.paste(window, { clipboardData: { files: [], getData: () => pgn } });
  const analyzeButton = () => screen.queryByRole('button', { name: /Analyze Game/ });
  const chart = () => screen.queryByRole('group', { name: "White's winning chances" });
  const progress = () => screen.queryByRole('progressbar');

  // The requests of the game analysis (one line each, unlike those for the
  // board) wait here until the test answers them.
  let requests;
  beforeEach(() => {
    requests = [];
    vi.mocked(analyzeFen).mockImplementation((fen, depth, multipv, chess960) => {
      if (multipv !== 1) return Promise.resolve(ANALYSIS);
      return new Promise((resolve) => {
        requests.push({
          fen,
          depth,
          chess960,
          answer: (cp) =>
            act(async () =>
              resolve({
                ...ANALYSIS,
                lines: [{ move_uci: 'a2a3', score: `${cp}`, score_cp: cp, mate: null }],
              })
            ),
        });
      });
    });
  });

  async function openGame(pgn = PGN) {
    await renderApp();
    importPgn(pgn);
    await waitFor(() => expect(analyzeButton()).toBeInTheDocument());
  }

  it('evaluates every position, then marks the moves and opens them from the chart', async () => {
    const user = userEvent.setup();
    await openGame();

    await user.click(analyzeButton());
    for (const [i, cp] of [20, 20, 20, -300].entries()) await requests[i].answer(cp);

    expect(requests.map((r) => r.fen)).toEqual([START_FEN, AFTER_E4, AFTER_E4_E5, AFTER_E4_E5_NF3]);
    expect(requests.every((r) => r.depth === 16 && r.chess960 === false)).toBe(true);
    expect(screen.getByTitle('Blunder').closest('button')).toHaveTextContent('Nf3??');

    await user.click(chart().querySelectorAll('.eval-point')[1]);
    expect(chessboardProps().position).toBe(AFTER_E4);
    expect(chart().querySelectorAll('.eval-point')[1]).toHaveAttribute('aria-current');
  });

  it('cancels and can start over', async () => {
    const user = userEvent.setup();
    await openGame();
    await user.click(analyzeButton());
    await requests[0].answer(20);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await requests[1].answer(20);

    expect(progress()).not.toBeInTheDocument();
    expect(requests).toHaveLength(2);

    await user.click(analyzeButton());
    expect(requests[2].fen).toBe(START_FEN);
  });

  it('drops the analysis of a game when another one is loaded', async () => {
    const user = userEvent.setup();
    await openGame();
    await user.click(analyzeButton());

    importPgn('1. d4 d5 *');
    await waitFor(() => expect(progress()).not.toBeInTheDocument());
    await requests[0].answer(20);

    expect(requests).toHaveLength(1);
    expect(analyzeButton()).toBeInTheDocument();
  });

  it('drops the finished marks and chart with the game', async () => {
    const user = userEvent.setup();
    await openGame();
    await user.click(analyzeButton());
    for (const [i, cp] of [20, 20, 20, -300].entries()) await requests[i].answer(cp);

    importPgn('1. d4 d5 2. c4 *');

    await waitFor(() => expect(chart()).not.toBeInTheDocument());
    expect(screen.queryByTitle('Blunder')).not.toBeInTheDocument();
  });

  it('stops when the game is cleared', async () => {
    const user = userEvent.setup();
    await openGame();
    await user.click(analyzeButton());

    await user.click(screen.getByRole('button', { name: /Clear Game/ }));
    await requests[0].answer(20);

    expect(requests).toHaveLength(1);
    expect(progress()).not.toBeInTheDocument();
  });

  it('goes on when a game that does not load is pasted', async () => {
    const user = userEvent.setup();
    await openGame();
    await user.click(analyzeButton());

    importPgn('1. e4 e5 2. Ke3');
    await screen.findByText(/Failed to parse PGN/);
    await requests[0].answer(20);

    expect(progress()).toHaveAttribute('value', '1');
  });

  it('goes on while another tab is open and the moves are stepped through', async () => {
    const user = userEvent.setup();
    await openGame();
    await user.click(analyzeButton());
    await user.click(screen.getByTitle(/Previous move/));

    await user.click(screen.getByRole('button', { name: 'FEN Analyzer' }));
    for (let i = 0; i < 4; i++) await requests[i].answer(20);
    await user.click(screen.getByRole('button', { name: 'PGN Game Explorer' }));

    expect(chart()).toBeInTheDocument();
  });

  it('analyzes a Chess960 game as one, even after a standard FEN was typed', async () => {
    const user = userEvent.setup();
    vi.mocked(parsePgn).mockResolvedValue(CASTLING_960_PARSED);
    await openGame(CASTLING_960_PGN);
    await user.click(screen.getByRole('button', { name: 'FEN Analyzer' }));
    fireEvent.change(document.querySelector('.text-input'), { target: { value: AFTER_E4 } });
    await user.click(screen.getByRole('button', { name: 'PGN Game Explorer' }));

    await user.click(analyzeButton());

    expect(requests[0]).toMatchObject({ fen: CASTLING_960_PARSED.fens[0], chess960: true });
  });
});

describe('App board editor tab', () => {
  it('opens on the current position and sends the result back for analysis', async () => {
    const user = userEvent.setup();
    await renderApp();
    act(() => {
      chessboardProps().onPieceDrop('e2', 'e4', 'wP');
    });

    await user.click(screen.getByRole('button', { name: /Board Editor/ }));
    expect(screen.getByRole('textbox')).toHaveValue(AFTER_E4);

    // Black to move with the white pawn back on e2 gives a different position.
    act(() => {
      chessboardProps().onPieceDrop('e4', 'e2', 'wP');
    });
    await user.click(screen.getByRole('button', { name: /Analyze this Setup/ }));

    // Back on the FEN tab, with the edited position on the board.
    const editedFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1';
    expect(screen.getByLabelText('FEN Position or PGN')).toHaveValue(editedFen);
    await waitFor(() => expect(lastAnalyzedFen()).toBe(editedFen));
  });

  it('has the depth and lines too; Apply keeps them for the setup analyzed next', async () => {
    const user = userEvent.setup();
    await renderApp();
    await user.click(screen.getByRole('button', { name: /Board Editor/ }));
    const callsBefore = analyzeFen.mock.calls.length;

    fireEvent.change(screen.getByLabelText(/Depth:/), { target: { value: '12' } });
    await user.click(screen.getByRole('button', { name: /Apply/ }));
    // Nothing to analyze while the editor is open.
    expect(analyzeFen).toHaveBeenCalledTimes(callsBefore);

    await user.click(screen.getByRole('button', { name: /Analyze this Setup/ }));

    await waitFor(() => expect(analyzeFen).toHaveBeenLastCalledWith(START_FEN, 12, 3, false));
  });

  // The position from the bug report: built in the editor, White to move.
  const EDITOR_FEN = '4r1k1/p4pp1/7p/2Rp3q/4r1n1/3Q1NP1/PP3PP1/2R3K1 w - - 0 1';

  async function analyzeInEditor(user, fen) {
    await user.click(screen.getByRole('button', { name: /Board Editor/ }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: fen } });
    await user.click(screen.getByRole('button', { name: /Analyze this Setup/ }));
  }

  it('puts the side to move at the bottom when the setup is analyzed', async () => {
    const user = userEvent.setup();
    await renderApp();
    // The board was turned for Black by an earlier position.
    fireEvent.change(screen.getByLabelText('FEN Position or PGN'), {
      target: { value: '4k3/8/8/8/8/8/8/R3K3 b - - 0 1' },
    });
    expect(chessboardProps().boardOrientation).toBe('black');

    await analyzeInEditor(user, EDITOR_FEN);

    expect(chessboardProps().position).toBe(EDITOR_FEN);
    expect(chessboardProps().boardOrientation).toBe('white');
  });

  it('lets the analyzed setup be played on', async () => {
    const user = userEvent.setup();
    await renderApp();

    await analyzeInEditor(user, EDITOR_FEN);
    let accepted;
    act(() => {
      accepted = chessboardProps().onPieceDrop('d3', 'd5', 'wQ');
    });

    expect(accepted).toBe(true);
    expect(chessboardProps().position).toBe(
      '4r1k1/p4pp1/7p/2RQ3q/4r1n1/5NP1/PP3PP1/2R3K1 b - - 0 1'
    );
  });
});

describe('App board controls for a typed FEN', () => {
  const BLACK_TO_MOVE = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
  const type = (value) =>
    fireEvent.change(screen.getByLabelText('FEN Position or PGN'), { target: { value } });

  it('says whose move it is in the typed position before it is analyzed', async () => {
    await renderApp();
    expect(screen.getByText(/White to move/)).toBeInTheDocument();

    type(BLACK_TO_MOVE);

    expect(screen.getByText(/Black to move/)).toBeInTheDocument();
    expect(screen.queryByText(/White to move/)).not.toBeInTheDocument();
  });

  it('shows no side to move for a half-typed FEN', async () => {
    await renderApp();

    type('8/8/8');

    expect(screen.queryByText(/White to move/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Black to move/)).not.toBeInTheDocument();
  });

  it('offers no best move of the previous position until the new one is analyzed', async () => {
    const user = userEvent.setup();
    await renderApp();
    expect(screen.getByRole('button', { name: /Play Best Move/ })).toBeInTheDocument();

    type(BLACK_TO_MOVE);

    expect(screen.queryByRole('button', { name: /Play Best Move/ })).not.toBeInTheDocument();
    expect(chessboardProps().customArrows).toEqual([]);

    await user.click(screen.getByRole('button', { name: /Analyze with Stockfish/ }));

    expect(await screen.findByRole('button', { name: /Play Best Move/ })).toBeInTheDocument();
  });

  it('leaves the analysis of the previous position out of the panel', async () => {
    const user = userEvent.setup();
    await renderApp();

    type(BLACK_TO_MOVE);

    expect(screen.queryByText('Even position (balanced game)')).not.toBeInTheDocument();
    expect(document.querySelector('.line-item')).toBeNull();

    await user.click(screen.getByRole('button', { name: /Analyze with Stockfish/ }));

    expect(await screen.findByText('Even position (balanced game)')).toBeInTheDocument();
  });

  it('does not show a slow analysis that lands after another position was typed', async () => {
    const user = userEvent.setup();
    await renderApp();
    let finish;
    vi.mocked(analyzeFen).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    await user.click(screen.getByRole('button', { name: /Analyze with Stockfish/ }));

    type(BLACK_TO_MOVE);
    await act(async () => finish(ANALYSIS));

    expect(screen.queryByText('Even position (balanced game)')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Play Best Move/ })).not.toBeInTheDocument();
  });

  it('unlocks the board when a position is typed after a checkmate', async () => {
    vi.mocked(analyzeFen).mockResolvedValue({ ...ANALYSIS, is_checkmate: true, lines: [] });
    await renderApp();
    expect(chessboardProps().arePiecesDraggable).toBe(false);

    type(BLACK_TO_MOVE);

    expect(chessboardProps().arePiecesDraggable).toBe(true);
  });
});

describe('App engine line preview', () => {
  async function previewMove(user, san) {
    const line = document.querySelector('.line-item');
    await user.click(within(line).getByRole('button', { name: san }));
  }

  it('shows the position after a clicked engine move', async () => {
    const user = userEvent.setup();
    await renderApp();

    await previewMove(user, 'e5');

    expect(screen.getByText('Line #1')).toBeInTheDocument();
    expect(screen.getByText(/Move 2\/3/)).toBeInTheDocument();
    expect(chessboardProps().position).toBe(AFTER_E4_E5);
    // While previewing, the board is read-only and shows no best-move arrow.
    expect(chessboardProps().arePiecesDraggable).toBe(false);
    expect(chessboardProps().customArrows).toEqual([]);
  });

  it('says whose move it is in the previewed position', async () => {
    const user = userEvent.setup();
    await renderApp();

    await previewMove(user, 'e4');

    expect(screen.getByText(/Black to move/)).toBeInTheDocument();
  });

  it('steps forward and back through the line', async () => {
    const user = userEvent.setup();
    await renderApp();
    await previewMove(user, 'e4');

    await user.click(screen.getByRole('button', { name: /Next ▶/ }));
    await user.click(screen.getByRole('button', { name: /Next ▶/ }));
    expect(chessboardProps().position).toBe(AFTER_E4_E5_NF3);
    expect(screen.getByRole('button', { name: /Next ▶/ })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: /◀ Prev/ }));
    expect(chessboardProps().position).toBe(AFTER_E4_E5);
  });

  it('leaves the preview when stepping back past the first move', async () => {
    const user = userEvent.setup();
    await renderApp();
    await previewMove(user, 'e4');

    await user.click(screen.getByRole('button', { name: /◀ Prev/ }));

    expect(screen.queryByText('Line #1')).not.toBeInTheDocument();
    expect(chessboardProps().position).toBe(START_FEN);
  });

  it('returns to the real position on exit', async () => {
    const user = userEvent.setup();
    await renderApp();
    await previewMove(user, 'Nf3');

    await user.click(screen.getByRole('button', { name: /Exit/ }));

    expect(chessboardProps().position).toBe(START_FEN);
    expect(chessboardProps().arePiecesDraggable).toBe(true);
  });

  it('shows no arrow while previewing another line, and the best move after exit', async () => {
    const user = userEvent.setup();
    vi.mocked(analyzeFen).mockResolvedValue({
      ...ANALYSIS,
      lines: [
        ...ANALYSIS.lines,
        {
          rank: 2,
          move_uci: 'd2d4',
          move_san: 'd4',
          score: '+0.25',
          pv_san: ['d4', 'd5', 'c4'],
          pv_uci: ['d2d4', 'd7d5', 'c2c4'],
          explanation: 'Pawn moves to d4',
        },
      ],
    });
    await renderApp();
    const [first, second] = document.querySelectorAll('.line-item');

    await user.click(within(first).getByRole('button', { name: 'e5' }));
    await user.click(within(second).getByRole('button', { name: 'd5' }));

    expect(screen.getByText('Line #2')).toBeInTheDocument();
    expect(chessboardProps().position).toBe(
      'rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 0 2'
    );
    expect(chessboardProps().customArrows).toEqual([]);

    await user.click(screen.getByRole('button', { name: /Exit/ }));

    expect(chessboardProps().customArrows).toEqual([['e2', 'e4', expect.any(String)]]);
  });

  it('keeps the arrow of the position shown when an older analysis answers late', async () => {
    const user = userEvent.setup();
    await renderApp();
    // Analyses that answer only when the test says so.
    const pending = [];
    vi.mocked(analyzeFen).mockImplementation(
      (fen) => new Promise((resolve) => pending.push({ fen, resolve }))
    );
    await previewMove(user, 'e5');
    await user.click(screen.getByRole('button', { name: /Play from here/ }));
    // Back to the start before the first analysis is done.
    await user.click(screen.getByTitle('Back to the loaded position'));
    expect(pending.map((p) => p.fen)).toEqual([AFTER_E4_E5, START_FEN]);

    await act(async () => pending[1].resolve(ANALYSIS));
    await act(async () =>
      pending[0].resolve({
        ...ANALYSIS,
        fen: AFTER_E4_E5,
        lines: [{ ...ANALYSIS.lines[0], move_uci: 'g1f3', move_san: 'Nf3', pv_san: ['Nf3'], pv_uci: ['g1f3'] }],
      })
    );

    expect(chessboardProps().position).toBe(START_FEN);
    expect(chessboardProps().customArrows).toEqual([['e2', 'e4', expect.any(String)]]);
  });

  it('ignores an error from an analysis of a position left behind', async () => {
    const user = userEvent.setup();
    await renderApp();
    const pending = [];
    vi.mocked(analyzeFen).mockImplementation(
      () => new Promise((resolve, reject) => pending.push({ resolve, reject }))
    );
    await previewMove(user, 'e5');
    await user.click(screen.getByRole('button', { name: /Play from here/ }));
    await user.click(screen.getByTitle('Back to the loaded position'));

    await act(async () => pending[1].resolve(ANALYSIS));
    await act(async () => pending[0].reject(new Error('Stockfish crashed')));

    expect(screen.queryByText(/Stockfish crashed/)).not.toBeInTheDocument();
    expect(screen.getByText('Even position (balanced game)')).toBeInTheDocument();
  });

  it('continues the game from the previewed position', async () => {
    const user = userEvent.setup();
    await renderApp();
    await previewMove(user, 'e5');

    await user.click(screen.getByRole('button', { name: /Play from here/ }));

    expect(screen.queryByText('Line #1')).not.toBeInTheDocument();
    expect(chessboardProps().position).toBe(AFTER_E4_E5);
    await waitFor(() => expect(lastAnalyzedFen()).toBe(AFTER_E4_E5));
  });
});

describe('App Grandmaster commentary', () => {
  it('asks Gemini about the best move and shows the answer', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.click(screen.getByRole('button', { name: /Ask Grandmaster/ }));

    expect(await screen.findByText('"Take the centre."')).toBeInTheDocument();
    expect(getAiCommentary).toHaveBeenCalledWith({
      fen: START_FEN,
      turn: 'white',
      score: '+0.30',
      best_move_san: 'e4',
      explanation: 'Pawn moves to e4',
      verbal_verdict: 'Even position (balanced game)',
      custom_api_key: '',
      model: '',
      language: 'en',
    });
  });

  it("shows the backend's error when Gemini declines", async () => {
    const user = userEvent.setup();
    vi.mocked(getAiCommentary).mockResolvedValue({ success: false, error: 'Key is not configured' });
    await renderApp();

    await user.click(screen.getByRole('button', { name: /Ask Grandmaster/ }));

    expect(await screen.findByText('⚠️ Key is not configured')).toBeInTheDocument();
  });

  it('shows a network error', async () => {
    const user = userEvent.setup();
    vi.mocked(getAiCommentary).mockRejectedValue(new Error('Server error: 500'));
    await renderApp();

    await user.click(screen.getByRole('button', { name: /Ask Grandmaster/ }));

    expect(await screen.findByText('⚠️ Server error: 500')).toBeInTheDocument();
  });

  it('remembers an API key in the browser and sends it along', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.click(screen.getByRole('button', { name: /Set API Key/ }));
    await user.type(screen.getByLabelText(/Gemini API Key/), 'my-key');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('button', { name: /Ask Grandmaster/ }));

    expect(localStorage.getItem('gemini_api_key')).toBe('my-key');
    expect(getAiCommentary).toHaveBeenCalledWith(
      expect.objectContaining({ custom_api_key: 'my-key' })
    );
  });

  it('starts with a key saved on a previous visit', async () => {
    localStorage.setItem('gemini_api_key', 'saved-key');
    await renderApp();

    expect(screen.getByRole('button', { name: /API Key Set/ })).toBeInTheDocument();
  });

  it('forgets a cleared key', async () => {
    const user = userEvent.setup();
    localStorage.setItem('gemini_api_key', 'saved-key');
    await renderApp();

    await user.click(screen.getByRole('button', { name: /API Key Set/ }));
    await user.click(screen.getByRole('button', { name: 'Clear' }));

    expect(localStorage.getItem('gemini_api_key')).toBeNull();
  });
});

describe('App position from an image', () => {
  const RECOGNIZED = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 1';
  const MISSING_KING = '8/8/8/8/8/8/8/4K3 w - - 0 1';
  const screenshot = () => new File(['png bytes'], 'board.png', { type: 'image/png' });

  function recognized(overrides = {}) {
    return { success: true, fen: RECOGNIZED, turn_detected: false, is_valid: true, ...overrides };
  }

  async function uploadScreenshot(user) {
    await user.upload(screen.getByLabelText('Upload image file'), screenshot());
  }

  it('puts the recognized position on the board and analyzes it', async () => {
    const user = userEvent.setup();
    vi.mocked(recognizeImage).mockResolvedValue(recognized());
    await renderApp();

    await uploadScreenshot(user);

    expect(await screen.findByText(/Position recognized/)).toBeInTheDocument();
    expect(recognizeImage).toHaveBeenCalledWith({
      image_base64: btoa('png bytes'),
      mime_type: 'image/png',
      custom_api_key: '',
      model: '',
    });
    expect(chessboardProps().position).toBe(RECOGNIZED);
    expect(screen.getByLabelText('FEN Position or PGN')).toHaveValue(RECOGNIZED);
    await waitFor(() => expect(lastAnalyzedFen()).toBe(RECOGNIZED));
  });

  it('reads an image pasted with Ctrl+V / ⌘V', async () => {
    vi.mocked(recognizeImage).mockResolvedValue(recognized());
    await renderApp();

    fireEvent.paste(window, { clipboardData: { files: [screenshot()] } });

    await waitFor(() => expect(chessboardProps().position).toBe(RECOGNIZED));
  });

  it("sends the user's Gemini key along", async () => {
    const user = userEvent.setup();
    localStorage.setItem('gemini_api_key', 'my-key');
    vi.mocked(recognizeImage).mockResolvedValue(recognized());
    await renderApp();

    await uploadScreenshot(user);

    await waitFor(() =>
      expect(recognizeImage).toHaveBeenCalledWith(expect.objectContaining({ custom_api_key: 'my-key' }))
    );
  });

  it('lets the recognized position be played on', async () => {
    const user = userEvent.setup();
    vi.mocked(recognizeImage).mockResolvedValue(recognized());
    await renderApp();
    await uploadScreenshot(user);
    await screen.findByText(/Position recognized/);

    let accepted;
    act(() => {
      accepted = chessboardProps().onPieceDrop('f1', 'c4', 'wB');
    });

    expect(accepted).toBe(true);
  });

  it('shows an illegal position without analyzing it and locks the board', async () => {
    const user = userEvent.setup();
    vi.mocked(recognizeImage).mockResolvedValue(recognized({ fen: MISSING_KING, is_valid: false }));
    await renderApp();
    const callsBefore = analyzeFen.mock.calls.length;

    await uploadScreenshot(user);

    expect(await screen.findByText(/recognized position is not legal/)).toBeInTheDocument();
    expect(chessboardProps().position).toBe(MISSING_KING);
    expect(chessboardProps().arePiecesDraggable).toBe(false);
    expect(analyzeFen).toHaveBeenCalledTimes(callsBefore);
    // The analysis of the previous position is gone.
    expect(screen.getByText('Ready for Engine Evaluation')).toBeInTheDocument();
  });

  it('opens the recognized position in the board editor for fixing', async () => {
    const user = userEvent.setup();
    vi.mocked(recognizeImage).mockResolvedValue(recognized({ fen: MISSING_KING, is_valid: false }));
    await renderApp();
    await uploadScreenshot(user);

    await user.click(await screen.findByRole('button', { name: /Fix in Board Editor/ }));

    expect(screen.getByText('🧩 Chess Board Editor')).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveValue(MISSING_KING);
  });

  it('shows why an image could not be read and keeps the board as it was', async () => {
    const user = userEvent.setup();
    vi.mocked(recognizeImage).mockResolvedValue({ success: false, error: 'No chess board was found in the image.' });
    await renderApp();

    await uploadScreenshot(user);

    expect(await screen.findByText('⚠️ No chess board was found in the image.')).toBeInTheDocument();
    expect(chessboardProps().position).toBe(START_FEN);
  });

  it('sends the same image again after Gemini was overloaded', async () => {
    const user = userEvent.setup();
    vi.mocked(recognizeImage)
      .mockResolvedValueOnce({ success: false, error: 'Gemini servers are temporarily overloaded.' })
      .mockResolvedValueOnce(recognized());
    await renderApp();
    await uploadScreenshot(user);
    await screen.findByText('⚠️ Gemini servers are temporarily overloaded.');

    await user.click(screen.getByRole('button', { name: /Try Again/ }));

    expect(await screen.findByText(/Position recognized/)).toBeInTheDocument();
    expect(recognizeImage).toHaveBeenCalledTimes(2);
    expect(recognizeImage.mock.calls[1][0].image_base64).toBe(btoa('png bytes'));
    expect(chessboardProps().position).toBe(RECOGNIZED);
    await waitFor(() => expect(lastAnalyzedFen()).toBe(RECOGNIZED));
  });

  it('shows a request failure', async () => {
    const user = userEvent.setup();
    vi.mocked(recognizeImage).mockRejectedValue(new Error('Image is larger than 10 MB.'));
    await renderApp();

    await uploadScreenshot(user);

    expect(await screen.findByText('⚠️ Image is larger than 10 MB.')).toBeInTheDocument();
  });

  it('clears the image and its error, leaving the board alone', async () => {
    const user = userEvent.setup();
    vi.mocked(recognizeImage).mockResolvedValue({ success: false, error: 'No chess board was found in the image.' });
    await renderApp();
    await user.click(screen.getByRole('button', { name: 'Endgame (Rook + Pawn)' }));
    await uploadScreenshot(user);
    await screen.findByText(/No chess board was found/);

    await user.click(screen.getByRole('button', { name: /Clear Image/ }));

    expect(screen.queryByText(/No chess board was found/)).not.toBeInTheDocument();
    expect(screen.queryByAltText('Imported chess position')).not.toBeInTheDocument();
    expect(chessboardProps().position).toBe('8/8/5k2/R7/4P3/8/5K2/8 w - - 0 1');
  });

  it('forgets the recognition on Reset Board', async () => {
    const user = userEvent.setup();
    vi.mocked(recognizeImage).mockResolvedValue(recognized());
    await renderApp();
    await uploadScreenshot(user);
    await screen.findByText(/Position recognized/);

    await user.click(screen.getByRole('button', { name: /Reset Board/ }));

    expect(screen.queryByText(/Position recognized/)).not.toBeInTheDocument();
  });
});

describe('App local image reader', () => {
  const RECOGNIZED = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 1';
  const screenshot = () => new File(['png bytes'], 'board.png', { type: 'image/png' });
  const imagePicker = () => screen.getByLabelText('Switch Gemini model for reading images');
  const calibrationNote = () => screen.queryByText(/Calibrate the local reader/);

  async function uploadScreenshot(user) {
    await user.upload(screen.getByLabelText('Upload image file'), screenshot());
  }

  async function chooseLocal(user) {
    await user.selectOptions(imagePicker(), 'local');
  }

  it('is offered in the image box only, not for the commentary', async () => {
    await renderApp();

    expect(within(imagePicker()).getByRole('option', { name: /Local/ })).toBeInTheDocument();
    const headerPicker = screen.getByLabelText('Gemini model');
    expect(within(headerPicker).queryByRole('option', { name: /Local/ })).not.toBeInTheDocument();
  });

  it('offers the local reader with a button while Gemini reads images', async () => {
    const user = userEvent.setup();
    await renderApp();

    const useLocal = screen.getByRole('button', { name: /Read locally, without Gemini/ });
    // Not beside the model list, where Recalibrate shows up after the click.
    expect(useLocal.closest('.image-model-row')).toBeNull();
    await user.click(useLocal);

    expect(imagePicker()).toHaveValue('local');
    expect(calibrationNote()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Read locally/ })).not.toBeInTheDocument();
  });

  it('calibrates from the first image, then reads the next one locally', async () => {
    const user = userEvent.setup();
    vi.mocked(calibrateLocalReader).mockResolvedValue({ success: true, seen_from_black: false });
    vi.mocked(recognizeImage).mockResolvedValue({
      success: true,
      fen: RECOGNIZED,
      turn_detected: true,
      is_valid: true,
    });
    await renderApp();
    await chooseLocal(user);
    expect(calibrationNote()).toBeInTheDocument();

    await uploadScreenshot(user);

    expect(await screen.findByText(/Calibrated\./)).toBeInTheDocument();
    expect(calibrateLocalReader).toHaveBeenCalledWith({
      image_base64: btoa('png bytes'),
      mime_type: 'image/png',
    });
    expect(recognizeImage).not.toHaveBeenCalled();
    expect(calibrationNote()).not.toBeInTheDocument();
    expect(chessboardProps().position).toBe(START_FEN);

    await uploadScreenshot(user);

    await waitFor(() => expect(chessboardProps().position).toBe(RECOGNIZED));
    expect(recognizeImage).toHaveBeenCalledWith({
      image_base64: btoa('png bytes'),
      mime_type: 'image/png',
      reader: 'local',
    });
  });

  it('reads at once when the backend is calibrated already', async () => {
    const user = userEvent.setup();
    vi.mocked(getLocalReaderStatus).mockResolvedValue({ calibrated: true });
    vi.mocked(recognizeImage).mockResolvedValue({ success: true, fen: RECOGNIZED, is_valid: true });
    await renderApp();
    await chooseLocal(user);

    expect(calibrationNote()).not.toBeInTheDocument();
    await uploadScreenshot(user);

    await waitFor(() => expect(chessboardProps().position).toBe(RECOGNIZED));
    expect(calibrateLocalReader).not.toHaveBeenCalled();
  });

  it('says why a calibration failed and waits for another screenshot', async () => {
    const user = userEvent.setup();
    vi.mocked(calibrateLocalReader).mockResolvedValue({
      success: false,
      error: 'This is not the starting position.',
    });
    await renderApp();
    await chooseLocal(user);

    await uploadScreenshot(user);

    expect(await screen.findByText('⚠️ This is not the starting position.')).toBeInTheDocument();
    expect(calibrationNote()).toBeInTheDocument();
  });

  it('calibrates again on Recalibrate, which can be cancelled', async () => {
    const user = userEvent.setup();
    vi.mocked(getLocalReaderStatus).mockResolvedValue({ calibrated: true });
    await renderApp();
    await chooseLocal(user);

    await user.click(screen.getByRole('button', { name: /Recalibrate/ }));
    expect(calibrationNote()).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(calibrationNote()).not.toBeInTheDocument();
  });

  it('goes back to reading once recalibrated', async () => {
    const user = userEvent.setup();
    vi.mocked(getLocalReaderStatus).mockResolvedValue({ calibrated: true });
    vi.mocked(calibrateLocalReader).mockResolvedValue({ success: true });
    await renderApp();
    await chooseLocal(user);
    await user.click(screen.getByRole('button', { name: /Recalibrate/ }));

    await uploadScreenshot(user);

    expect(await screen.findByText(/Calibrated\./)).toBeInTheDocument();
    expect(calibrationNote()).not.toBeInTheDocument();
  });

  it('remembers choosing it', async () => {
    const user = userEvent.setup();
    await renderApp();

    await chooseLocal(user);

    expect(localStorage.getItem('image_reader')).toBe('local');
  });

  it('starts with the remembered choice, and gives it up for a Gemini model', async () => {
    const user = userEvent.setup();
    vi.mocked(getLocalReaderStatus).mockResolvedValue({ calibrated: true });
    localStorage.setItem('image_reader', 'local');
    await renderApp();
    expect(imagePicker()).toHaveValue('local');

    await user.selectOptions(imagePicker(), 'gemini-2.5-flash-lite');

    expect(imagePicker()).toHaveValue('gemini-2.5-flash-lite');
    expect(screen.getByLabelText('Gemini model')).toHaveValue('gemini-2.5-flash-lite');
    expect(localStorage.getItem('image_reader')).toBeNull();
    expect(screen.queryByRole('button', { name: /Recalibrate/ })).not.toBeInTheDocument();
  });
});

describe('App pasting anywhere on the page', () => {
  // What the browser hands a paste event: text, and files for an image.
  const pasteText = (text, target = window) =>
    fireEvent.paste(target, { clipboardData: { files: [], getData: () => text } });

  it('loads and analyzes a pasted game, from the FEN tab on the PGN tab', async () => {
    await renderApp();

    pasteText(PGN);

    expect(await screen.findByText('Alice vs Bob')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'PGN Game Explorer' })).toHaveClass('active');
    expect(chessboardProps().position).toBe(AFTER_E4_E5_NF3);
    await waitFor(() => expect(lastAnalyzedFen()).toBe(AFTER_E4_E5_NF3));
  });

  it('puts a pasted FEN on the board and analyzes it', async () => {
    const user = userEvent.setup();
    const ENDGAME = '8/8/5k2/R7/4P3/8/5K2/8 w - - 0 1';
    await renderApp();
    await user.click(screen.getByRole('button', { name: 'PGN Game Explorer' }));

    pasteText(ENDGAME);

    await waitFor(() => expect(chessboardProps().position).toBe(ENDGAME));
    expect(screen.getByLabelText('FEN Position or PGN')).toHaveValue(ENDGAME);
    await waitFor(() => expect(lastAnalyzedFen()).toBe(ENDGAME));
  });

  it('leaves a paste into a text field to the field', async () => {
    await renderApp();
    const callsBefore = analyzeFen.mock.calls.length;

    pasteText('8/8/5k2/R7/4P3/8/5K2/8 w - - 0 1', screen.getByLabelText('FEN Position or PGN'));

    expect(analyzeFen).toHaveBeenCalledTimes(callsBefore);
  });

  it('opens a game pasted into the FEN field on the PGN tab', async () => {
    await renderApp();

    pasteText(PGN, screen.getByLabelText('FEN Position or PGN'));

    expect(await screen.findByText('Alice vs Bob')).toBeInTheDocument();
    expect(chessboardProps().position).toBe(AFTER_E4_E5_NF3);
    await waitFor(() => expect(lastAnalyzedFen()).toBe(AFTER_E4_E5_NF3));
  });

  it('completes a pasted bare placement, so moves on the board start from it', async () => {
    await renderApp();

    pasteText('4k3/8/8/8/8/8/8/4K3');

    await waitFor(() => expect(chessboardProps().position).toBe('4k3/8/8/8/8/8/8/4K3 w - - 0 1'));
    let accepted;
    act(() => {
      accepted = chessboardProps().onPieceDrop('e1', 'd2', 'wK');
    });
    expect(accepted).toBe(true);
    expect(chessboardProps().position).toBe('4k3/8/8/8/8/8/3K4/8 b - - 1 1');
  });

  it('keeps the PGN box as it was when a pasted game does not load', async () => {
    const user = userEvent.setup();
    await renderApp();
    await user.click(screen.getByRole('button', { name: 'PGN Game Explorer' }));
    await user.click(screen.getByRole('button', { name: /Import \/ Paste PGN/ }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'my notes' } });

    pasteText('1. e4 e5 2. Qxf7');

    expect(await screen.findByText(/Qxf7/)).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveValue('my notes');
  });

  it('leaves the board editor alone, not to lose its setup', async () => {
    const user = userEvent.setup();
    await renderApp();
    await user.click(screen.getByRole('button', { name: /Board Editor/ }));

    pasteText(PGN);

    expect(screen.getByRole('button', { name: /Board Editor/ })).toHaveClass('active');
    expect(screen.queryByText('Alice vs Bob')).not.toBeInTheDocument();
  });

  it('reads a screenshot pasted on the PGN tab in the image box on the FEN tab', async () => {
    const user = userEvent.setup();
    const RECOGNIZED = '4k3/8/8/8/8/8/8/4K3 w - - 0 1';
    vi.mocked(recognizeImage).mockResolvedValue({ success: true, fen: RECOGNIZED, is_valid: true });
    await renderApp();
    await user.click(screen.getByRole('button', { name: 'PGN Game Explorer' }));
    const image = new File(['png bytes'], 'board.png', { type: 'image/png' });

    fireEvent.paste(window, { clipboardData: { files: [image], getData: () => '' } });

    expect(screen.getByRole('button', { name: 'FEN Analyzer' })).toHaveClass('active');
    await waitFor(() => expect(chessboardProps().position).toBe(RECOGNIZED));
    expect(recognizeImage).toHaveBeenCalledTimes(1);
    expect(screen.getByAltText(/./, { selector: '.image-preview' })).toBeInTheDocument();
  });

  it('says when pasted text is neither a FEN nor a PGN', async () => {
    await renderApp();

    pasteText('hello there');

    expect(await screen.findByText(/neither a FEN nor a PGN/)).toBeInTheDocument();
    expect(chessboardProps().position).toBe(START_FEN);
  });
});

describe('App language', () => {
  afterEach(() => vi.restoreAllMocks());

  it('switches the interface from the header and remembers the choice', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.selectOptions(screen.getByLabelText('Language'), 'uk');

    expect(screen.getByRole('button', { name: '🔄 Скинути дошку' })).toBeInTheDocument();
    expect(screen.getByLabelText('Мова')).toHaveValue('uk');
    expect(localStorage.getItem('language')).toBe('uk');
  });

  it("opens in the browser's language", async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['de-DE', 'en']);

    await renderApp();

    expect(screen.getByRole('button', { name: '🔄 Brett zurücksetzen' })).toBeInTheDocument();
  });

  it('asks Gemini to answer in the chosen language', async () => {
    const user = userEvent.setup();
    await renderApp();
    await user.selectOptions(screen.getByLabelText('Language'), 'ru');

    await user.click(screen.getByRole('button', { name: /Ask Grandmaster|Спросить гроссмейстера/ }));

    await waitFor(() =>
      expect(getAiCommentary).toHaveBeenCalledWith(expect.objectContaining({ language: 'ru' }))
    );
  });
});

describe('App board orientation', () => {
  const BLACK_TO_MOVE = '4k3/8/8/8/8/8/8/R3K3 b - - 0 1';
  const WHITE_TO_MOVE = '4k3/8/8/8/8/8/8/R3K3 w - - 0 1';
  const orientation = () => chessboardProps().boardOrientation;

  async function loadPgn(user, pgn) {
    await user.click(screen.getByRole('button', { name: 'PGN Game Explorer' }));
    await user.click(screen.getByRole('button', { name: /Import \/ Paste PGN/ }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: pgn } });
    await user.click(screen.getByRole('button', { name: 'Parse & Load Game' }));
  }

  it('starts with White at the bottom', async () => {
    await renderApp();

    expect(orientation()).toBe('white');
  });

  it('puts Black at the bottom for a pasted FEN with Black to move', async () => {
    await renderApp();

    fireEvent.change(screen.getByLabelText('FEN Position or PGN'), { target: { value: BLACK_TO_MOVE } });

    expect(orientation()).toBe('black');
  });

  it('turns the board back for a FEN with White to move', async () => {
    await renderApp();
    const fenBox = screen.getByLabelText('FEN Position or PGN');
    fireEvent.change(fenBox, { target: { value: BLACK_TO_MOVE } });

    fireEvent.change(fenBox, { target: { value: WHITE_TO_MOVE } });

    expect(orientation()).toBe('white');
  });

  it('leaves the board alone while a FEN is only half typed', async () => {
    await renderApp();
    const fenBox = screen.getByLabelText('FEN Position or PGN');
    fireEvent.change(fenBox, { target: { value: BLACK_TO_MOVE } });

    fireEvent.change(fenBox, { target: { value: '4k3/8/8' } });

    expect(orientation()).toBe('black');
  });

  it('puts the side to move at the bottom after a PGN is loaded', async () => {
    const user = userEvent.setup();
    await renderApp();

    // 1. e4 e5 2. Nf3 ends with Black to move.
    await loadPgn(user, PGN);

    expect(orientation()).toBe('black');
  });

  it('keeps White at the bottom for a PGN that ends with White to move', async () => {
    const user = userEvent.setup();
    await renderApp();

    await loadPgn(user, '1. e4 e5 *');

    expect(orientation()).toBe('white');
  });

  it('does not turn the board while stepping through a loaded game', async () => {
    const user = userEvent.setup();
    await renderApp();
    await loadPgn(user, PGN);

    await user.click(screen.getByTitle(/Previous move/));

    expect(chessboardProps().position).toBe(AFTER_E4_E5);
    expect(orientation()).toBe('black');
  });

  it('puts the side to move at the bottom for a position read from an image', async () => {
    const user = userEvent.setup();
    vi.mocked(recognizeImage).mockResolvedValue({
      success: true,
      fen: BLACK_TO_MOVE,
      turn_detected: true,
      is_valid: true,
    });
    await renderApp();

    await user.upload(
      screen.getByLabelText('Upload image file'),
      new File(['png bytes'], 'board.png', { type: 'image/png' })
    );

    await screen.findByText(/Position recognized/);
    expect(orientation()).toBe('black');
  });

  it('does not turn the board when a move is played on it', async () => {
    await renderApp();

    act(() => {
      chessboardProps().onPieceDrop('e2', 'e4', 'wP');
    });

    expect(chessboardProps().position).toBe(AFTER_E4);
    expect(orientation()).toBe('white');
  });

  it('can still be flipped by hand after a load', async () => {
    const user = userEvent.setup();
    await renderApp();
    fireEvent.change(screen.getByLabelText('FEN Position or PGN'), { target: { value: BLACK_TO_MOVE } });

    await user.click(screen.getByRole('button', { name: /Flip \(black\)/ }));

    expect(orientation()).toBe('white');
  });

  it('puts White back at the bottom on Reset Board', async () => {
    const user = userEvent.setup();
    await renderApp();
    fireEvent.change(screen.getByLabelText('FEN Position or PGN'), { target: { value: BLACK_TO_MOVE } });

    await user.click(screen.getByRole('button', { name: /Reset Board/ }));

    expect(orientation()).toBe('white');
  });
});

describe('App your moves since a loaded position', () => {
  // The position from the user's image, Black to move, and two moves on it.
  const IMAGE_FEN = 'r5k1/1Qp1bppp/1n1qp3/1B1p4/3P2b1/2P1P3/PP1N1PPP/R1B2RK1 b - - 4 19';
  const AFTER_KH8 = 'r6k/1Qp1bppp/1n1qp3/1B1p4/3P2b1/2P1P3/PP1N1PPP/R1B2RK1 w - - 5 20';
  const AFTER_H3 = 'r6k/1Qp1bppp/1n1qp3/1B1p4/3P2b1/2P1P2P/PP1N1PP1/R1B2RK1 b - - 0 20';
  const AFTER_QXC7 = 'r6k/2Q1bppp/1n1qp3/1B1p4/3P2b1/2P1P3/PP1N1PPP/R1B2RK1 b - - 0 20';

  const strip = () => screen.queryByLabelText('Your moves');
  const move = (name) => within(strip()).getByRole('button', { name });
  const drop = (from, to) => act(() => chessboardProps().onPieceDrop(from, to, 'xx'));

  async function loadImagePosition(user) {
    vi.mocked(recognizeImage).mockResolvedValue({
      success: true,
      fen: IMAGE_FEN,
      turn_detected: true,
      is_valid: true,
    });
    await user.upload(
      screen.getByLabelText('Upload image file'),
      new File(['png bytes'], 'board.png', { type: 'image/png' })
    );
    await screen.findByText(/Position recognized/);
  }

  async function playTwoMoves(user) {
    await renderApp();
    await loadImagePosition(user);
    drop('g8', 'h8');
    drop('h2', 'h3');
  }

  it('shows nothing until a move is played on a loaded position', async () => {
    const user = userEvent.setup();
    await renderApp();

    await loadImagePosition(user);

    expect(strip()).not.toBeInTheDocument();
  });

  it('lists the moves played since the image was read, with its FEN', async () => {
    const user = userEvent.setup();

    await playTwoMoves(user);

    expect(move('19… Kh8')).toBeInTheDocument();
    expect(move('20. h3')).toHaveAttribute('aria-current', 'step');
    expect(within(strip()).getByText(IMAGE_FEN)).toBeInTheDocument();
    expect(chessboardProps().position).toBe(AFTER_H3);
  });

  it('goes back to the position from the image and analyzes it', async () => {
    const user = userEvent.setup();
    await playTwoMoves(user);

    await user.click(move('Start'));

    expect(chessboardProps().position).toBe(IMAGE_FEN);
    expect(screen.getByLabelText('FEN Position or PGN')).toHaveValue(IMAGE_FEN);
    await waitFor(() => expect(lastAnalyzedFen()).toBe(IMAGE_FEN));
    // The moves stay, so the user can go forward again.
    await user.click(move('20. h3'));
    expect(chessboardProps().position).toBe(AFTER_H3);
  });

  it('steps back and forth with the buttons', async () => {
    const user = userEvent.setup();
    await playTwoMoves(user);

    await user.click(screen.getByTitle('Back one move'));
    expect(chessboardProps().position).toBe(AFTER_KH8);

    await user.click(screen.getByTitle('Back to the loaded position'));
    expect(chessboardProps().position).toBe(IMAGE_FEN);

    await user.click(screen.getByTitle('To your last move'));
    expect(chessboardProps().position).toBe(AFTER_H3);
  });

  it('steps back and forth with the arrow keys on the FEN tab', async () => {
    const user = userEvent.setup();
    await playTwoMoves(user);
    // Take the focus off the file input: keys typed into a field are not moves.
    await user.click(move('20. h3'));

    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(chessboardProps().position).toBe(IMAGE_FEN);

    // Nothing before the start.
    await user.keyboard('{ArrowLeft}');
    expect(chessboardProps().position).toBe(IMAGE_FEN);

    await user.keyboard('{ArrowRight}');
    expect(chessboardProps().position).toBe(AFTER_KH8);
  });

  it('lets moves be played again from a stepped-back position', async () => {
    const user = userEvent.setup();
    await playTwoMoves(user);
    await user.click(move('19… Kh8'));

    drop('b7', 'c7');

    expect(chessboardProps().position).toBe(AFTER_QXC7);
    expect(move('20. Qxc7')).toHaveAttribute('aria-current', 'step');
    // The old continuation is replaced by the new one.
    expect(within(strip()).queryByRole('button', { name: '20. h3' })).not.toBeInTheDocument();
  });

  it("adds the engine's best move to the list", async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.click(screen.getByRole('button', { name: /Play Best Move/ }));

    expect(move('1. e4')).toBeInTheDocument();
    await user.click(move('Start'));
    expect(chessboardProps().position).toBe(START_FEN);
  });

  it('adds the moves of an engine line played from the preview', async () => {
    const user = userEvent.setup();
    await renderApp();
    const line = document.querySelector('.line-item');
    await user.click(within(line).getByRole('button', { name: 'e5' }));

    await user.click(screen.getByRole('button', { name: /Play from here/ }));

    expect(move('1. e4')).toBeInTheDocument();
    expect(move('1… e5')).toHaveAttribute('aria-current', 'step');
  });

  it('starts afresh when another position is loaded', async () => {
    const user = userEvent.setup();
    await playTwoMoves(user);

    fireEvent.change(screen.getByLabelText('FEN Position or PGN'), {
      target: { value: '4k3/8/8/8/8/8/8/R3K3 w - - 0 1' },
    });

    expect(strip()).not.toBeInTheDocument();
    drop('a1', 'a7');
    expect(move('1. Ra7')).toBeInTheDocument();
    expect(within(strip()).getByText('4k3/8/8/8/8/8/8/R3K3 w - - 0 1')).toBeInTheDocument();
  });

  it('forgets the moves on Reset Board', async () => {
    const user = userEvent.setup();
    await playTwoMoves(user);

    await user.click(screen.getByRole('button', { name: /Reset Board/ }));

    expect(strip()).not.toBeInTheDocument();
  });
});

describe('App choosing whose move it is in a read image', () => {
  const READ = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
  const BLACK_TO_MOVE = 'r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1';

  async function readImage(user, answer) {
    vi.mocked(recognizeImage).mockResolvedValue({
      success: true,
      fen: READ,
      turn_detected: false,
      is_valid: true,
      ...answer,
    });
    await user.upload(
      screen.getByLabelText('Upload image file'),
      new File(['png bytes'], 'board.png', { type: 'image/png' })
    );
    await screen.findByText(/Position recognized|not legal/);
  }

  it('gives the move to the chosen side and analyzes for it', async () => {
    const user = userEvent.setup();
    await renderApp();
    await readImage(user);
    await waitFor(() => expect(lastAnalyzedFen()).toBe(READ));

    await user.click(screen.getByRole('button', { name: 'Black' }));

    expect(chessboardProps().position).toBe(BLACK_TO_MOVE);
    expect(screen.getByLabelText('FEN Position or PGN')).toHaveValue(BLACK_TO_MOVE);
    await waitFor(() => expect(lastAnalyzedFen()).toBe(BLACK_TO_MOVE));
    expect(chessboardProps().boardOrientation).toBe('black');
    expect(screen.getByText(/chosen by you/)).toBeInTheDocument();
  });

  it('lets moves on the board follow the chosen side', async () => {
    const user = userEvent.setup();
    await renderApp();
    await readImage(user);

    await user.click(screen.getByRole('button', { name: 'Black' }));

    let accepted;
    act(() => {
      accepted = chessboardProps().onPieceDrop('a8', 'a7', 'bR');
    });
    expect(accepted).toBe(true);
  });

  it('does not analyze again when the side already to move is chosen', async () => {
    const user = userEvent.setup();
    await renderApp();
    await readImage(user);
    await waitFor(() => expect(lastAnalyzedFen()).toBe(READ));
    const callsBefore = analyzeFen.mock.calls.length;

    await user.click(screen.getByRole('button', { name: 'White' }));

    expect(analyzeFen).toHaveBeenCalledTimes(callsBefore);
    expect(screen.queryByText(/chosen by you/)).not.toBeInTheDocument();
  });

  it('turns an illegal result legal when the other side is chosen', async () => {
    const user = userEvent.setup();
    // White to move with Black's king in check cannot happen.
    const CHECK = '4k3/8/8/8/8/8/8/4R1K1 w - - 0 1';
    await renderApp();
    await readImage(user, { fen: CHECK, turn_detected: true, is_valid: false });

    await user.click(screen.getByRole('button', { name: 'Black' }));

    expect(await screen.findByText(/Position recognized/)).toBeInTheDocument();
    await waitFor(() => expect(lastAnalyzedFen()).toBe(CHECK.replace(' w ', ' b ')));
  });
});

describe('App position read upside down', () => {
  // The user's position, and the same board as a weak model returned it,
  // copied from a picture seen from Black's side without turning it.
  const RIGHT = 'rnb5/pp1p2pk/3Q3p/1B2Np2/P1P5/1P6/4KP1P/q7 b - - 0 1';
  const UPSIDE_DOWN = '7q/P1PK4/6P1/5P1P/2pN2B1/p3Q3/kp2p1pp/5bnr b - - 0 1';
  const turnButton = () => screen.getByRole('button', { name: /Upside down\? Turn 180°/ });

  async function readImage(user, answer) {
    vi.mocked(recognizeImage).mockResolvedValue({
      success: true,
      turn_detected: true,
      is_valid: true,
      ...answer,
    });
    await user.upload(
      screen.getByLabelText('Upload image file'),
      new File(['png bytes'], 'board.png', { type: 'image/png' })
    );
    await screen.findByText(/Position recognized|not legal/);
  }

  it('turns a board read upside down by 180 degrees and analyzes it', async () => {
    const user = userEvent.setup();
    await renderApp();
    await readImage(user, { fen: UPSIDE_DOWN });

    await user.click(turnButton());

    expect(chessboardProps().position).toBe(RIGHT);
    expect(screen.getByLabelText('FEN Position or PGN')).toHaveValue(RIGHT);
    await waitFor(() => expect(lastAnalyzedFen()).toBe(RIGHT));
    // Black to move, so Black stays at the bottom.
    expect(chessboardProps().boardOrientation).toBe('black');
  });

  it('turns it back on a second click', async () => {
    const user = userEvent.setup();
    await renderApp();
    await readImage(user, { fen: UPSIDE_DOWN });

    await user.click(turnButton());
    await user.click(turnButton());

    expect(chessboardProps().position).toBe(UPSIDE_DOWN);
  });

  it('makes the turned position the start of the move list', async () => {
    const user = userEvent.setup();
    await renderApp();
    await readImage(user, { fen: UPSIDE_DOWN });
    await user.click(turnButton());

    act(() => chessboardProps().onPieceDrop('h7', 'g8', 'bK'));
    await user.click(within(screen.getByLabelText('Your moves')).getByRole('button', { name: 'Start' }));

    expect(chessboardProps().position).toBe(RIGHT);
  });

  it("tells when the backend turned a picture seen from Black's side", async () => {
    const user = userEvent.setup();
    await renderApp();

    await readImage(user, { fen: RIGHT, seen_from_black: true });

    expect(screen.getByText(/shows the board from Black's side; it was turned/)).toBeInTheDocument();
    expect(chessboardProps().position).toBe(RIGHT);
  });
});

describe('App Gemini model and pause', () => {
  const picker = () => screen.getByLabelText('Gemini model');
  const askButton = () => screen.getByRole('button', { name: /Ask Grandmaster|Ask again in/ });
  const QUOTA_ERROR =
    'Gemini refused the request: too many requests, or the API key\'s quota for this model is used up.';
  const refused = (seconds, model = 'gemini-3.8-flash') => ({
    success: false,
    commentary: '',
    model,
    error: QUOTA_ERROR,
    retry_after_seconds: seconds,
  });

  // Only the countdown's clock is faked; promises and React stay real.
  function fakeClock() {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  }
  afterEach(() => vi.useRealTimers());

  async function uploadScreenshot(user) {
    await user.upload(
      screen.getByLabelText('Upload image file'),
      new File(['png bytes'], 'board.png', { type: 'image/png' })
    );
  }

  it('offers the models the key can use, with the server default first', async () => {
    await renderApp();

    await waitFor(() => expect(within(picker()).getAllByRole('option')).toHaveLength(3));
    expect(within(picker()).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Default (gemini-3.8-flash)',
      'gemini-2.5-flash-lite',
      'gemini-3.8-flash',
    ]);
    expect(picker()).toHaveValue('');
  });

  it('asks the chosen model and remembers it', async () => {
    const user = userEvent.setup();
    await renderApp();
    await within(picker()).findByRole('option', { name: 'gemini-2.5-flash-lite' });

    await user.selectOptions(picker(), 'gemini-2.5-flash-lite');
    await user.click(askButton());

    expect(getAiCommentary.mock.calls[0][0].model).toBe('gemini-2.5-flash-lite');
    expect(localStorage.getItem('gemini_model')).toBe('gemini-2.5-flash-lite');
  });

  it('reads images with the chosen model too', async () => {
    const user = userEvent.setup();
    vi.mocked(recognizeImage).mockResolvedValue({ success: false, error: 'nope' });
    localStorage.setItem('gemini_model', 'gemini-2.5-flash-lite');
    await renderApp();

    await uploadScreenshot(user);

    await waitFor(() => expect(recognizeImage).toHaveBeenCalled());
    expect(recognizeImage.mock.calls[0][0].model).toBe('gemini-2.5-flash-lite');
  });

  it('keeps a saved model selected even when the list cannot be fetched', async () => {
    vi.mocked(listGeminiModels).mockRejectedValue(new Error('offline'));
    localStorage.setItem('gemini_model', 'gemini-2.5-pro');
    await renderApp();

    expect(picker()).toHaveValue('gemini-2.5-pro');
  });

  it('asks for the model list again with a new API key', async () => {
    const user = userEvent.setup();
    await renderApp();
    await user.click(screen.getByRole('button', { name: /Set API Key/ }));

    await user.type(screen.getByLabelText(/Gemini API Key/), 'new-key');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(listGeminiModels).toHaveBeenLastCalledWith({ custom_api_key: 'new-key' })
    );
  });

  it('locks Ask Grandmaster with a countdown after a quota refusal, then unlocks it', async () => {
    fakeClock();
    const user = userEvent.setup();
    vi.mocked(getAiCommentary).mockResolvedValue(refused(44));
    await renderApp();
    await within(picker()).findByRole('option', { name: 'Default (gemini-3.8-flash)' });

    await user.click(askButton());

    expect(await screen.findByText(/quota for this model is used up/)).toBeInTheDocument();
    expect(askButton()).toBeDisabled();
    expect(askButton()).toHaveTextContent('Ask again in 0:44');

    act(() => vi.advanceTimersByTime(10_000));
    expect(askButton()).toHaveTextContent('Ask again in 0:34');

    act(() => vi.advanceTimersByTime(34_000));
    expect(askButton()).toBeEnabled();
    expect(askButton()).toHaveTextContent('Ask Grandmaster');
  });

  it('locks Try Again with a countdown after a quota refusal, then unlocks it', async () => {
    fakeClock();
    const user = userEvent.setup();
    vi.mocked(recognizeImage).mockResolvedValue({
      success: false,
      model: 'gemini-3.8-flash',
      error: QUOTA_ERROR,
      retry_after_seconds: 12 * 3600 + 21 * 60 + 45,
    });
    await renderApp();
    await within(picker()).findByRole('option', { name: 'Default (gemini-3.8-flash)' });

    await uploadScreenshot(user);

    expect(await screen.findByRole('timer')).toHaveTextContent('12:21:45');
    expect(screen.getByRole('button', { name: /Try Again/ })).toBeDisabled();
    // The same quota blocks the commentary as well.
    expect(askButton()).toBeDisabled();

    act(() => vi.advanceTimersByTime((12 * 3600 + 21 * 60 + 45) * 1000));
    expect(screen.getByRole('button', { name: /Try Again/ })).toBeEnabled();
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
  });

  it('lifts the pause when another model is chosen, and brings it back for the blocked one', async () => {
    fakeClock();
    const user = userEvent.setup();
    vi.mocked(getAiCommentary).mockResolvedValue(refused(600));
    await renderApp();
    await within(picker()).findByRole('option', { name: 'gemini-2.5-flash-lite' });
    await user.click(askButton());
    await waitFor(() => expect(askButton()).toBeDisabled());

    await user.selectOptions(picker(), 'gemini-2.5-flash-lite');
    expect(askButton()).toBeEnabled();

    await user.selectOptions(picker(), '');
    expect(askButton()).toHaveTextContent('Ask again in 10:00');
  });

  it('remembers the pause across a page reload', async () => {
    fakeClock();
    const user = userEvent.setup();
    vi.mocked(getAiCommentary).mockResolvedValue(refused(600));
    const { unmount } = render(<App />);
    await screen.findByText('Even position (balanced game)');
    await within(picker()).findByRole('option', { name: 'Default (gemini-3.8-flash)' });
    await user.click(askButton());
    await waitFor(() => expect(askButton()).toBeDisabled());
    unmount();

    await renderApp();

    await waitFor(() => expect(askButton()).toHaveTextContent('Ask again in 10:00'));
  });

  it('sends Try Again to the model chosen right by the countdown', async () => {
    fakeClock();
    const user = userEvent.setup();
    vi.mocked(recognizeImage)
      .mockResolvedValueOnce({
        success: false,
        model: 'gemini-3.8-flash',
        error: QUOTA_ERROR,
        retry_after_seconds: 43000,
      })
      .mockResolvedValueOnce({
        success: true,
        fen: '4k3/8/8/8/8/8/8/R3K3 w - - 0 1',
        turn_detected: true,
        is_valid: true,
        model: 'gemini-2.5-flash-lite',
      });
    await renderApp();
    await within(picker()).findByRole('option', { name: 'gemini-2.5-flash-lite' });
    await uploadScreenshot(user);
    const inline = await screen.findByLabelText('Switch Gemini model for reading images');

    await user.selectOptions(inline, 'gemini-2.5-flash-lite');

    // The choice is the same everywhere, and the other model is not paused.
    expect(picker()).toHaveValue('gemini-2.5-flash-lite');
    const tryAgain = screen.getByRole('button', { name: /Try Again/ });
    expect(tryAgain).toBeEnabled();

    await user.click(tryAgain);

    expect(await screen.findByText(/Position recognized/)).toBeInTheDocument();
    expect(recognizeImage).toHaveBeenCalledTimes(2);
    expect(recognizeImage.mock.calls[0][0].model).toBe('');
    expect(recognizeImage.mock.calls[1][0].model).toBe('gemini-2.5-flash-lite');
    expect(recognizeImage.mock.calls[1][0].image_base64).toBe(btoa('png bytes'));
  });

  it('asks the Grandmaster with the model chosen right by the countdown', async () => {
    fakeClock();
    const user = userEvent.setup();
    vi.mocked(getAiCommentary)
      .mockResolvedValueOnce(refused(43000))
      .mockResolvedValueOnce({ success: true, commentary: 'Develop the knight.' });
    await renderApp();
    await within(picker()).findByRole('option', { name: 'gemini-2.5-flash-lite' });
    await user.click(askButton());
    const inline = await screen.findByLabelText('Switch Gemini model for the commentary');

    await user.selectOptions(inline, 'gemini-2.5-flash-lite');
    await user.click(askButton());

    expect(await screen.findByText('"Develop the knight."')).toBeInTheDocument();
    expect(getAiCommentary.mock.calls[1][0].model).toBe('gemini-2.5-flash-lite');
    // Nothing to wait for on this model: the picker stays, the wait text goes.
    expect(screen.getByLabelText('Switch Gemini model for the commentary')).toHaveValue(
      'gemini-2.5-flash-lite'
    );
    expect(screen.queryByText(/Gemini asked to wait/)).not.toBeInTheDocument();
  });

  it('keeps offering another model after an overload once its short pause is over', async () => {
    fakeClock();
    const user = userEvent.setup();
    const OVERLOADED =
      'Gemini servers are temporarily overloaded. Please wait a moment and try again, or choose ' +
      'another model. (Tried 3 times.) Gemini said: This model is currently experiencing high demand.';
    vi.mocked(recognizeImage)
      .mockResolvedValueOnce({
        success: false,
        model: 'gemini-3.8-flash',
        error: OVERLOADED,
        retry_after_seconds: 30,
      })
      .mockResolvedValueOnce({
        success: true,
        fen: '4k3/8/8/8/8/8/8/R3K3 w - - 0 1',
        turn_detected: true,
        is_valid: true,
      });
    vi.mocked(getAiCommentary).mockResolvedValue({
      success: false,
      commentary: '',
      model: 'gemini-3.8-flash',
      error: OVERLOADED,
      retry_after_seconds: 30,
    });
    await renderApp();
    await within(picker()).findByRole('option', { name: 'gemini-2.5-flash-lite' });
    // Each refusal pauses the model for 30 s; let each pause run out.
    await user.click(askButton());
    await screen.findByText(/currently experiencing high demand/);
    act(() => vi.advanceTimersByTime(30_000));
    await uploadScreenshot(user);
    await screen.findByRole('timer');
    act(() => vi.advanceTimersByTime(30_000));

    // The pause is over, yet both places still offer another model.
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Switch Gemini model for the commentary')).toBeInTheDocument();
    const inline = screen.getByLabelText('Switch Gemini model for reading images');

    await user.selectOptions(inline, 'gemini-2.5-flash-lite');
    await user.click(screen.getByRole('button', { name: /Try Again/ }));

    expect(await screen.findByText(/Position recognized/)).toBeInTheDocument();
    expect(recognizeImage.mock.calls.at(-1)[0].model).toBe('gemini-2.5-flash-lite');
  });

  it('keeps the Grandmaster model picker when a pause from a failed image read ends', async () => {
    // The bug report: the image read failed, the shared pause locked Ask
    // Grandmaster and showed a picker under it, and when the pause ended the
    // picker vanished together with the user's open dropdown.
    fakeClock();
    const user = userEvent.setup();
    vi.mocked(recognizeImage).mockResolvedValue({
      success: false,
      model: 'gemini-3.8-flash',
      error: 'Gemini servers are temporarily overloaded.',
      retry_after_seconds: 30,
    });
    await renderApp();
    await within(picker()).findByRole('option', { name: 'Default (gemini-3.8-flash)' });
    await uploadScreenshot(user);
    await screen.findByRole('timer');
    const grandmasterPicker = screen.getByLabelText('Switch Gemini model for the commentary');

    act(() => vi.advanceTimersByTime(30_000));

    // Still the very same element: it was neither removed nor rebuilt.
    expect(screen.getByLabelText('Switch Gemini model for the commentary')).toBe(grandmasterPicker);
    expect(screen.getByLabelText('Switch Gemini model for reading images')).toBeInTheDocument();
  });

  it('does not touch an open dropdown while the countdown ticks', async () => {
    // Re-setting the selected option every second closes an open dropdown in
    // some browsers, so the pickers must not be re-rendered by the ticks.
    fakeClock();
    const user = userEvent.setup();
    vi.mocked(getAiCommentary).mockResolvedValue(refused(600));
    await renderApp();
    await within(picker()).findByRole('option', { name: 'Default (gemini-3.8-flash)' });
    await user.click(askButton());
    await waitFor(() => expect(askButton()).toHaveTextContent('Ask again in 10:00'));
    const selectedWrites = vi.spyOn(HTMLOptionElement.prototype, 'selected', 'set');

    act(() => vi.advanceTimersByTime(5_000));

    expect(askButton()).toHaveTextContent('Ask again in 9:55');
    expect(selectedWrites).not.toHaveBeenCalled();
  });

  it('keeps the chosen model after a successful read, also across a reload', async () => {
    const user = userEvent.setup();
    vi.mocked(recognizeImage)
      .mockResolvedValueOnce({ success: false, model: 'gemini-3.8-flash', error: 'overloaded', retry_after_seconds: 0 })
      .mockResolvedValueOnce({ success: true, fen: '4k3/8/8/8/8/8/8/R3K3 w - - 0 1', turn_detected: true, is_valid: true });
    const { unmount } = render(<App />);
    await screen.findByText('Even position (balanced game)');
    await within(picker()).findByRole('option', { name: 'gemini-2.5-flash-lite' });
    await uploadScreenshot(user);
    await user.selectOptions(await screen.findByLabelText('Switch Gemini model for reading images'), 'gemini-2.5-flash-lite');
    await user.click(screen.getByRole('button', { name: /Try Again/ }));
    await screen.findByText(/Position recognized/);
    await waitFor(() => expect(lastAnalyzedFen()).toBe('4k3/8/8/8/8/8/8/R3K3 w - - 0 1'));

    expect(picker()).toHaveValue('gemini-2.5-flash-lite');
    expect(screen.getByLabelText('Switch Gemini model for reading images')).toHaveValue('gemini-2.5-flash-lite');
    expect(screen.getByLabelText('Switch Gemini model for the commentary')).toHaveValue('gemini-2.5-flash-lite');
    expect(localStorage.getItem('gemini_model')).toBe('gemini-2.5-flash-lite');
    unmount();

    await renderApp();

    expect(picker()).toHaveValue('gemini-2.5-flash-lite');
  });

  it('reads the image again with another model after a misread', async () => {
    const user = userEvent.setup();
    const MISREAD = '4k3/8/8/8/8/8/8/4K2Q w - - 0 1';
    const RIGHT = '4k3/8/8/8/8/8/8/R3K3 w - - 0 1';
    vi.mocked(recognizeImage)
      .mockResolvedValueOnce({ success: true, fen: MISREAD, turn_detected: true, is_valid: true })
      .mockResolvedValueOnce({ success: true, fen: RIGHT, turn_detected: true, is_valid: true });
    await renderApp();
    await within(picker()).findByRole('option', { name: 'gemini-2.5-flash-lite' });
    await uploadScreenshot(user);
    await waitFor(() => expect(chessboardProps().position).toBe(MISREAD));

    await user.selectOptions(screen.getByLabelText('Switch Gemini model for reading images'), 'gemini-2.5-flash-lite');
    await user.click(screen.getByRole('button', { name: /Read Again/ }));

    await waitFor(() => expect(chessboardProps().position).toBe(RIGHT));
    expect(recognizeImage.mock.calls[1][0].model).toBe('gemini-2.5-flash-lite');
    expect(recognizeImage.mock.calls[1][0].image_base64).toBe(btoa('png bytes'));
    await waitFor(() => expect(lastAnalyzedFen()).toBe(RIGHT));
  });

  it('does not pause after an error that is not about load or quota', async () => {
    const user = userEvent.setup();
    vi.mocked(getAiCommentary).mockResolvedValue({
      success: false,
      commentary: '',
      model: 'gemini-3.8-flash',
      error: 'Gemini API error (400): API key not valid',
    });
    await renderApp();

    await user.click(askButton());

    expect(await screen.findByText(/API key not valid/)).toBeInTheDocument();
    expect(askButton()).toBeEnabled();
  });
});

describe('App comparing a line with the best one', () => {
  const SECOND_LINE = {
    rank: 2,
    move_uci: 'd2d4',
    move_san: 'd4',
    score: '+0.25',
    pv_san: ['d4', 'd5'],
    pv_uci: ['d2d4', 'd7d5'],
    explanation: 'Pawn moves to d4',
  };
  const compareButton = () => screen.getByRole('button', { name: /Why is #1 better\?/ });

  beforeEach(() => {
    vi.mocked(analyzeFen).mockResolvedValue({ ...ANALYSIS, lines: [...ANALYSIS.lines, SECOND_LINE] });
  });

  it('asks Gemini why the first line beats the chosen one, with both lines, and shows the answer', async () => {
    const user = userEvent.setup();
    vi.mocked(getAiCommentary).mockResolvedValue({ success: true, commentary: 'e4 frees the bishop at once.' });
    await renderApp();

    await user.click(compareButton());

    expect(await screen.findByText('e4 frees the bishop at once.')).toBeInTheDocument();
    expect(getAiCommentary).toHaveBeenCalledWith(
      expect.objectContaining({
        fen: START_FEN,
        focus: 'compare',
        compare_rank: 2,
        lines: [
          { score: '+0.30', pv_san: ['e4', 'e5', 'Nf3'] },
          { score: '+0.25', pv_san: ['d4', 'd5'] },
        ],
      })
    );
    // The other Gemini answers stay untouched.
    expect(screen.queryByText('"Take the centre."')).not.toBeInTheDocument();
  });

  it('drops an answer that lands after the position changed', async () => {
    const user = userEvent.setup();
    let answer;
    vi.mocked(getAiCommentary).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    await renderApp();
    await user.click(compareButton());

    act(() => {
      chessboardProps().onPieceDrop('e2', 'e4', 'wP');
    });
    await waitFor(() => expect(lastAnalyzedFen()).toBe(AFTER_E4));
    await screen.findByText('Even position (balanced game)');
    await act(async () => answer({ success: true, commentary: 'Stale comparison.' }));

    expect(screen.queryByText('Stale comparison.')).not.toBeInTheDocument();
    expect(screen.queryByText(/Why #1 is better than #2/)).not.toBeInTheDocument();
  });
});

describe('App explaining the evaluation', () => {
  const whyButton = () => screen.getByRole('button', { name: /Why\?/ });

  it('asks Gemini why the position is rated so, with the engine lines, and shows the answer', async () => {
    const user = userEvent.setup();
    vi.mocked(getAiCommentary).mockResolvedValue({
      success: true,
      commentary: 'The centre is still open; both sides are fine.',
    });
    localStorage.setItem('gemini_model', 'gemini-2.5-flash-lite');
    await renderApp();

    await user.click(whyButton());

    expect(await screen.findByText('The centre is still open; both sides are fine.')).toBeInTheDocument();
    expect(getAiCommentary).toHaveBeenCalledWith(
      expect.objectContaining({
        fen: START_FEN,
        score: '+0.30',
        focus: 'evaluation',
        lines: [{ score: '+0.30', pv_san: ['e4', 'e5', 'Nf3'] }],
        model: 'gemini-2.5-flash-lite',
      })
    );
    // The move commentary is a separate answer and stays untouched.
    expect(screen.queryByText('"Take the centre."')).not.toBeInTheDocument();
  });

  it('drops the explanation once the position changes', async () => {
    const user = userEvent.setup();
    vi.mocked(getAiCommentary).mockResolvedValue({ success: true, commentary: 'Level game.' });
    await renderApp();
    await user.click(whyButton());
    await screen.findByText('Level game.');

    act(() => {
      chessboardProps().onPieceDrop('e2', 'e4', 'wP');
    });

    // Wait for the new analysis to be on screen: while it loads, the whole
    // panel is replaced by a spinner, which would hide the text either way.
    await waitFor(() => expect(lastAnalyzedFen()).toBe(AFTER_E4));
    await screen.findByText('Even position (balanced game)');
    expect(screen.queryByText('Level game.')).not.toBeInTheDocument();
  });

  it('drops an answer that lands after the position changed', async () => {
    const user = userEvent.setup();
    let answer;
    vi.mocked(getAiCommentary).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    await renderApp();
    await user.click(whyButton());

    act(() => {
      chessboardProps().onPieceDrop('e2', 'e4', 'wP');
    });
    await waitFor(() => expect(lastAnalyzedFen()).toBe(AFTER_E4));
    await screen.findByText('Even position (balanced game)');
    await act(async () => answer({ success: true, commentary: 'Stale explanation.' }));

    expect(screen.queryByText('Stale explanation.')).not.toBeInTheDocument();
  });

  it('shows a refusal and pauses like the other Gemini requests', async () => {
    const user = userEvent.setup();
    vi.mocked(getAiCommentary).mockResolvedValue({
      success: false,
      commentary: '',
      model: 'gemini-3.8-flash',
      error: 'Gemini refused the request: too many requests.',
      retry_after_seconds: 60,
    });
    await renderApp();
    await within(screen.getByLabelText('Gemini model')).findByRole('option', {
      name: 'Default (gemini-3.8-flash)',
    });

    await user.click(whyButton());

    expect(await screen.findByText('⚠️ Gemini refused the request: too many requests.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Why\? in 1:00/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Ask again in 1:00/ })).toBeDisabled();
  });
});

describe('App theme', () => {
  it('switches between dark and light', async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.click(screen.getByRole('button', { name: 'Switch to light theme' }));
    expect(document.documentElement.dataset.theme).toBe('light');

    await user.click(screen.getByRole('button', { name: 'Switch to dark theme' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('says in words which theme its button switches to', async () => {
    const user = userEvent.setup();
    await renderApp();

    const toggle = screen.getByRole('button', { name: 'Switch to light theme' });
    expect(toggle).toHaveTextContent('Light theme');

    await user.click(toggle);
    expect(screen.getByRole('button', { name: 'Switch to dark theme' })).toHaveTextContent('Dark theme');
  });
});
