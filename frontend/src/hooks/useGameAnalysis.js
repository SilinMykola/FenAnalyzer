import { useEffect, useRef, useState } from 'react';
import { analyzeFen } from '../api/chessApi';
import { evaluationOf, GAME_DEPTH } from '../utils/gameAnalysis';

/**
 * Stockfish's evaluation of every position of a game, one request at a time.
 *
 * Returns gameAnalysis, which is { status: 'idle' },
 * { status: 'running', done, total }, { status: 'done', evaluations } or
 * { status: 'error', error }; startGameAnalysis(fens, chess960); and
 * clearGameAnalysis(), which also stops a running analysis.
 */
export default function useGameAnalysis() {
  const [gameAnalysis, setGameAnalysis] = useState({ status: 'idle' });
  // Belongs to the running analysis. Once aborted, its answers no longer
  // count: they may be about a game that is not loaded any more.
  const controllerRef = useRef(null);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const clearGameAnalysis = () => {
    controllerRef.current?.abort();
    setGameAnalysis({ status: 'idle' });
  };

  const startGameAnalysis = async (fens, chess960) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const { signal } = controller;
    const evaluations = [];
    setGameAnalysis({ status: 'running', done: 0, total: fens.length });

    try {
      for (const fen of fens) {
        const answer = await analyzeFen(fen, GAME_DEPTH, 1, chess960, signal);
        if (signal.aborted) return;
        evaluations.push(evaluationOf(answer));
        setGameAnalysis({ status: 'running', done: evaluations.length, total: fens.length });
      }
      setGameAnalysis({ status: 'done', evaluations });
    } catch (err) {
      if (!signal.aborted) setGameAnalysis({ status: 'error', error: err.message });
    }
  };

  return { gameAnalysis, startGameAnalysis, clearGameAnalysis };
}
