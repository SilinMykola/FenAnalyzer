import React, { useState, useEffect, useRef } from 'react';
import { useT } from '../i18n';
import { GAME_DEPTH, judgeMoves } from '../utils/gameAnalysis';
import EvalChart from './EvalChart';

const SAMPLE_PGN = `[Event "World Championship Match 1972"]
[Site "Reykjavik ISL"]
[Date "1972.07.23"]
[Round "6"]
[White "Robert James Fischer"]
[Black "Boris Spassky"]
[Result "1-0"]

1. c4 e6 2. Nf3 d5 3. d4 Nf6 4. Nc3 Be7 5. Bg5 O-O 6. e3 h6 7. Bh4 b6 8. cxd5 Nxd5 9. Bxe7 Qxe7 10. Nxd5 exd5 11. Rc1 Be6 12. Qa4 c5 13. Qa3 Rc8 14. Bb5 a6 15. dxc5 bxc5 16. O-O Ra7 17. Be2 Nd7 18. Nd4 Qf8 19. Nxe6 fxe6 20. e4 d4 21. f4 Qe7 22. e5 Rb8 23. Bc4 Kh8 24. Qh3 Nf8 25. b3 a5 26. f5 exf5 27. Rxf5 Nh7 28. Rcf1 Qd8 29. Qg3 Re7 30. h4 Rbb7 31. e6 Rbc7 32. Qe5 Qe8 33. a4 Qd8 34. R1f2 Qe8 35. R2f3 Qd8 36. Bd3 Qe8 37. Qe4 Nf6 38. Rxf6 gxf6 39. Rxf6 Kg8 40. Bc4 Kh8 41. Qf4 1-0`;

const MARKS = { inaccuracy: '?!', mistake: '?', blunder: '??' };

function MoveMark({ verdict }) {
  const t = useT();
  if (!verdict) return null;
  return (
    <span className={`move-mark mark-${verdict}`} title={t(`pgn.${verdict}`)}>
      {MARKS[verdict]}
    </span>
  );
}

export default function PgnViewer({
  pgnText,
  onPgnTextChange,
  onLoadPgn,
  onResetGame,
  moves,
  currentMoveIndex,
  onSelectMove,
  onPrevMove,
  onNextMove,
  onFirstMove,
  onLastMove,
  headers,
  gameAnalysis = { status: 'idle' },
  onAnalyzeGame,
  onCancelGameAnalysis,
}) {
  const t = useT();
  const [showInput, setShowInput] = useState(false);
  const activeRowRef = useRef(null);
  const sheetRef = useRef(null);

  // Auto-scroll the active move row into view
  useEffect(() => {
    if (activeRowRef.current && sheetRef.current) {
      activeRowRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
    }
  }, [currentMoveIndex]);

  // ── Build move-pair rows ────────────────────────────────────────────────────
  const movePairs = [];
  let currentRow = null;

  moves.forEach((m, idx) => {
    const fullMoveNumber = parseInt(m.before?.split(' ')[5], 10) || Math.floor(idx / 2) + 1;
    if (m.color === 'w' || !currentRow || currentRow.number !== fullMoveNumber) {
      if (currentRow) movePairs.push(currentRow);
      currentRow = {
        number: fullMoveNumber,
        white: null,
        whiteIndex: null,
        black: null,
        blackIndex: null,
      };
    }
    if (m.color === 'w') {
      currentRow.white = m;
      currentRow.whiteIndex = idx;
    } else {
      currentRow.black = m;
      currentRow.blackIndex = idx;
    }
  });
  if (currentRow) movePairs.push(currentRow);

  const evaluations = gameAnalysis.status === 'done' ? gameAnalysis.evaluations : null;
  const verdicts = evaluations ? judgeMoves(moves, evaluations) : [];

  // ── Event handlers ──────────────────────────────────────────────────────────
  const handleImport = (e) => {
    e.preventDefault();
    if (!pgnText.trim()) return;
    onLoadPgn(pgnText);
    setShowInput(false);
  };

  // Some browsers (Vivaldi) refuse the page the clipboard without asking;
  // ⌘V / Ctrl+V on the page still works, so the user is pointed to it.
  const [clipboardDenied, setClipboardDenied] = useState(false);
  // Gone once a paste on the page has worked around it.
  useEffect(() => {
    if (!clipboardDenied) return undefined;
    const forget = () => setClipboardDenied(false);
    window.addEventListener('paste', forget);
    return () => window.removeEventListener('paste', forget);
  }, [clipboardDenied]);

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      setClipboardDenied(false);
      if (text) onPgnTextChange(text);
    } catch {
      setClipboardDenied(true);
    }
  };

  // Metadata helpers
  const event = headers?.Event;
  const date = headers?.Date?.replace(/\.\?+/g, '');
  const result = headers?.Result;
  const whitePlayer = headers?.White;
  const blackPlayer = headers?.Black;
  const whiteElo = headers?.WhiteElo;
  const blackElo = headers?.BlackElo;

  const totalMoves = moves.length;
  const activeMoveNum = currentMoveIndex >= 0 ? currentMoveIndex + 1 : 0;
  // The current move number is bold, wherever the language puts it.
  const [counterBefore, counterAfter] = t('pgn.counter', { total: totalMoves }).split('{current}');

  return (
    <div className="card pgn-card">

      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div className="pgn-header">
        <div className="pgn-title">
          <h3>{t('pgn.title')}</h3>
          {whitePlayer && blackPlayer && (
            <span className="players-badge">
              {whitePlayer}{whiteElo ? ` (${whiteElo})` : ''} {t('pgn.versus')} {blackPlayer}{blackElo ? ` (${blackElo})` : ''}
              {result && <span className="result-tag">{result}</span>}
            </span>
          )}
          {event && (
            <span className="event-label">
              {event}{date ? ` · ${date}` : ''}
            </span>
          )}
        </div>
        <div className="pgn-header-actions">
          {moves.length > 0 && onResetGame && (
            <button
              type="button"
              className="btn-reset-game"
              onClick={() => { onPgnTextChange(''); onResetGame(); }}
              title={t('pgn.clearGameHint')}
            >
              {t('pgn.clearGame')}
            </button>
          )}
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => setShowInput(!showInput)}
          >
            {showInput ? t('pgn.hideInput') : t('pgn.showInput')}
          </button>
        </div>
      </div>

      {/* ── PGN Import Form ─────────────────────────────────────────────────── */}
      {showInput && (
        <form onSubmit={handleImport} className="pgn-input-form">
          <div className="pgn-textarea-wrapper">
            <textarea
              className="pgn-textarea"
              rows="6"
              value={pgnText}
              onChange={(e) => onPgnTextChange(e.target.value)}
              placeholder={t('pgn.placeholder')}
              autoFocus
            />
            {pgnText && (
              <button
                type="button"
                className="btn-clear-inside"
                onClick={() => onPgnTextChange('')}
                title={t('pgn.clearHint')}
              >
                {t('pgn.clear')}
              </button>
            )}
          </div>
          <div className="pgn-form-actions">
            <div className="pgn-left-actions">
              <button type="button" className="preset-btn" onClick={handlePasteClipboard}>
                {t('pgn.paste')}
              </button>
              <button type="button" className="preset-btn" onClick={() => onPgnTextChange(SAMPLE_PGN)}>
                {t('pgn.loadFischer')}
              </button>
              {pgnText && (
                <button type="button" className="preset-btn btn-danger-text" onClick={() => onPgnTextChange('')}>
                  {t('pgn.clearText')}
                </button>
              )}
            </div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={!pgnText.trim()}>
              {t('pgn.load')}
            </button>
          </div>
          {clipboardDenied && <div className="image-error">⚠️ {t('pgn.clipboardDenied')}</div>}
        </form>
      )}

      {/* ── Navigation Controls ─────────────────────────────────────────────── */}
      <div className="pgn-controls">
        <button type="button" className="pgn-nav-btn" onClick={onFirstMove} disabled={currentMoveIndex < 0} title={t('pgn.first')}>
          ⏮
        </button>
        <button type="button" className="pgn-nav-btn" onClick={onPrevMove} disabled={currentMoveIndex < 0} title={t('pgn.prev')}>
          ◀
        </button>

        <span className="pgn-counter">
          {totalMoves > 0
            ? <>{counterBefore}<strong>{activeMoveNum}</strong>{counterAfter}</>
            : t('pgn.noGame')}
        </span>

        <button type="button" className="pgn-nav-btn" onClick={onNextMove} disabled={currentMoveIndex >= moves.length - 1} title={t('pgn.next')}>
          ▶
        </button>
        <button type="button" className="pgn-nav-btn" onClick={onLastMove} disabled={currentMoveIndex >= moves.length - 1} title={t('pgn.last')}>
          ⏭
        </button>
      </div>

      {/* ── Game Analysis ───────────────────────────────────────────────────── */}
      {moves.length > 0 && !evaluations && (
        <div className="game-analysis">
          {gameAnalysis.status === 'running' ? (
            <>
              <progress
                value={gameAnalysis.done}
                max={gameAnalysis.total}
                aria-labelledby="game-analysis-count"
              />
              <span id="game-analysis-count" className="game-analysis-count">
                {t('pgn.analyzing', { done: gameAnalysis.done, total: gameAnalysis.total })}
              </span>
              <button type="button" className="btn-secondary" onClick={onCancelGameAnalysis}>
                {t('pgn.cancelAnalysis')}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn-secondary"
              onClick={onAnalyzeGame}
              title={t('pgn.analyzeGameHint', { depth: GAME_DEPTH })}
            >
              {t('pgn.analyzeGame')}
            </button>
          )}
          {gameAnalysis.status === 'error' && (
            <div className="image-error" role="alert">
              ⚠️ {t('pgn.analysisFailed', { message: gameAnalysis.error })}
            </div>
          )}
        </div>
      )}
      {evaluations && (
        <EvalChart
          evaluations={evaluations}
          moves={moves}
          verdicts={verdicts}
          currentMoveIndex={currentMoveIndex}
          onSelectMove={onSelectMove}
        />
      )}

      {/* ── Moves Scoresheet Table ──────────────────────────────────────────── */}
      <div className="moves-sheet" ref={sheetRef}>
        {movePairs.length === 0 ? (
          <div className="no-moves-msg">
            <p>{t('pgn.empty')}</p>
            <button
              type="button"
              className="preset-btn mt-2"
              onClick={() => { onPgnTextChange(SAMPLE_PGN); onLoadPgn(SAMPLE_PGN); }}
            >
              {t('pgn.loadSample')}
            </button>
          </div>
        ) : (
          <table className="moves-table">
            <thead>
              <tr>
                <th className="col-num">#</th>
                <th className="col-white">{t('pgn.white')}</th>
                <th className="col-black">{t('pgn.black')}</th>
              </tr>
            </thead>
            <tbody>
              {movePairs.map((pair) => {
                const whiteActive = currentMoveIndex === pair.whiteIndex;
                const blackActive = currentMoveIndex === pair.blackIndex;
                const rowActive = whiteActive || blackActive;

                return (
                  <tr
                    key={pair.number}
                    className={`move-row ${rowActive ? 'row-active' : ''}`}
                    ref={rowActive ? activeRowRef : null}
                  >
                    <td className="col-num">{pair.number}.</td>
                    <td className="col-white">
                      {pair.white ? (
                        <button
                          type="button"
                          className={`move-btn ${whiteActive ? 'active' : ''}`}
                          onClick={() => onSelectMove(pair.whiteIndex)}
                          title={t('pgn.goToWhite', { number: pair.number, san: pair.white.san })}
                        >
                          {pair.white.san}
                          <MoveMark verdict={verdicts[pair.whiteIndex]} />
                        </button>
                      ) : (
                        <span className="move-placeholder">—</span>
                      )}
                    </td>
                    <td className="col-black">
                      {pair.black ? (
                        <button
                          type="button"
                          className={`move-btn ${blackActive ? 'active' : ''}`}
                          onClick={() => onSelectMove(pair.blackIndex)}
                          title={t('pgn.goToBlack', { number: pair.number, san: pair.black.san })}
                        >
                          {pair.black.san}
                          <MoveMark verdict={verdicts[pair.blackIndex]} />
                        </button>
                      ) : (
                        <span className="move-placeholder">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* ── Result Footer ───────────────────────────────────────────────────── */}
      {result && moves.length > 0 && (
        <div className="pgn-result-footer">
          <span className="result-label">{t('pgn.result')}</span>
          <span className={`result-value ${result === '1-0' ? 'white-wins' : result === '0-1' ? 'black-wins' : 'draw'}`}>
            {result === '1-0' ? t('pgn.whiteWins')
              : result === '0-1' ? t('pgn.blackWins')
              : result === '1/2-1/2' ? t('pgn.draw')
              : result}
          </span>
        </div>
      )}
    </div>
  );
}
