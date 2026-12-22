import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { analyzeFen } from '../api/chessApi';
import { GAME_DEPTH } from '../utils/gameAnalysis';
import useGameAnalysis from './useGameAnalysis';

vi.mock('../api/chessApi');

const answer = (cp) => ({
  turn: 'white',
  is_checkmate: false,
  lines: [{ move_uci: 'a2a3', score: String(cp), score_cp: cp, mate: null }],
});

// Every request waits here until the test answers it.
let requests;
beforeEach(() => {
  requests = [];
  vi.mocked(analyzeFen).mockImplementation(
    (fen, depth, multipv, chess960, signal) =>
      new Promise((resolve, reject) => {
        requests.push({ fen, depth, multipv, chess960, signal, resolve, reject });
      })
  );
});

const settle = (request, how, value) => act(async () => request[how](value));
// Without waiting for the analysis: it lasts until every request is answered.
const start = (result, fens, chess960) =>
  act(() => {
    result.current.startGameAnalysis(fens, chess960);
  });
const scores = (state) => state.evaluations.map((e) => e.score);

describe('useGameAnalysis', () => {
  it('analyzes the positions one after another and counts them', async () => {
    const { result } = renderHook(() => useGameAnalysis());
    expect(result.current.gameAnalysis).toEqual({ status: 'idle' });

    start(result, ['a', 'b'], false);
    expect(result.current.gameAnalysis).toEqual({ status: 'running', done: 0, total: 2 });
    expect(requests).toHaveLength(1);

    await settle(requests[0], 'resolve', answer(10));
    expect(result.current.gameAnalysis).toEqual({ status: 'running', done: 1, total: 2 });

    await settle(requests[1], 'resolve', answer(20));
    expect(requests.map((r) => r.fen)).toEqual(['a', 'b']);
    expect(result.current.gameAnalysis.status).toBe('done');
    expect(scores(result.current.gameAnalysis)).toEqual(['10', '20']);
  });

  it('asks for one line at the depth for games, as Chess960 when the game is', () => {
    const { result } = renderHook(() => useGameAnalysis());

    start(result, ['a'], true);

    expect(requests[0]).toMatchObject({ depth: GAME_DEPTH, multipv: 1, chess960: true });
  });

  it('stops when cleared: aborts the request, sends no more, drops a late answer', async () => {
    const { result } = renderHook(() => useGameAnalysis());
    start(result, ['a', 'b'], false);

    act(() => result.current.clearGameAnalysis());
    expect(requests[0].signal.aborted).toBe(true);
    expect(result.current.gameAnalysis).toEqual({ status: 'idle' });

    await settle(requests[0], 'resolve', answer(10));
    expect(requests).toHaveLength(1);
    expect(result.current.gameAnalysis).toEqual({ status: 'idle' });
  });

  it('does not report the aborted request as a failure', async () => {
    const { result } = renderHook(() => useGameAnalysis());
    start(result, ['a'], false);
    act(() => result.current.clearGameAnalysis());

    await settle(requests[0], 'reject', new Error('aborted'));

    expect(result.current.gameAnalysis).toEqual({ status: 'idle' });
  });

  it('keeps the game started last when an earlier one answers late', async () => {
    const { result } = renderHook(() => useGameAnalysis());
    start(result, ['old'], false);
    start(result, ['new'], false);

    await settle(requests[0], 'resolve', answer(1));
    expect(result.current.gameAnalysis.status).toBe('running');

    await settle(requests[1], 'resolve', answer(2));
    expect(scores(result.current.gameAnalysis)).toEqual(['2']);
  });

  it('stops at the first failure and says why', async () => {
    const { result } = renderHook(() => useGameAnalysis());
    start(result, ['a', 'b'], false);

    await settle(requests[0], 'reject', new Error('Stockfish binary not found'));

    expect(result.current.gameAnalysis).toEqual({
      status: 'error',
      error: 'Stockfish binary not found',
    });
    expect(requests).toHaveLength(1);
  });

  it('stops when the app goes away', () => {
    const { result, unmount } = renderHook(() => useGameAnalysis());
    start(result, ['a'], false);

    unmount();

    expect(requests[0].signal.aborted).toBe(true);
  });
});
