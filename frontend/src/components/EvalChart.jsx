import React from 'react';
import { useT } from '../i18n';

// The drawing's own units; the browser scales it to the card's width.
const WIDTH = 600;
const HEIGHT = 140;
const PADDING = 8;

/**
 * White's winning chances over a game: a point for the start position and one
 * for every move. evaluations are { chance, score } of those positions;
 * verdicts say how each move was rated (see utils/gameAnalysis).
 */
export default function EvalChart({ evaluations, moves, verdicts, currentMoveIndex, onSelectMove }) {
  const t = useT();
  const step = (WIDTH - 2 * PADDING) / (evaluations.length - 1);
  const x = (i) => PADDING + i * step;
  const y = (chance) => PADDING + ((100 - chance) / 100) * (HEIGHT - 2 * PADDING);

  const line = evaluations.map((e, i) => `${x(i)},${y(e.chance)}`).join(' ');

  const label = (i) => {
    const { score } = evaluations[i];
    if (i === 0) return `${t('pgn.startPosition')} · ${score}`;
    const move = moves[i - 1];
    const verdict = verdicts[i - 1];
    const number = `${move.before.split(' ')[5]}${move.color === 'w' ? '.' : '...'}`;
    return `${number} ${move.san} · ${score}${verdict ? ` · ${t(`pgn.${verdict}`)}` : ''}`;
  };

  return (
    <div className="eval-chart">
      <div className="eval-chart-title">{t('pgn.chart')}</div>
      <div className="eval-chart-body">
        <div className="eval-chart-scale" aria-hidden="true">
          <span>100%</span>
          <span>50%</span>
          <span>0%</span>
        </div>
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="group" aria-label={t('pgn.chart')}>
          <polygon
            className="eval-area"
            points={`${x(0)},${y(0)} ${line} ${x(evaluations.length - 1)},${y(0)}`}
          />
          <line className="eval-middle" x1={PADDING} x2={WIDTH - PADDING} y1={y(50)} y2={y(50)} />
          <polyline className="eval-line" points={line} />
          {evaluations.map((evaluation, i) => {
            const verdict = verdicts[i - 1];
            return (
              // The whole column is clickable: in a long game the points
              // themselves are a few pixels apart.
              <g
                key={i}
                className={`eval-point ${verdict ? `mark-${verdict}` : ''}`}
                aria-current={i === currentMoveIndex + 1 || undefined}
                onClick={() => onSelectMove(i - 1)}
              >
                <title>{label(i)}</title>
                <rect x={x(i) - step / 2} y="0" width={step} height={HEIGHT} />
                <line className="eval-cursor" x1={x(i)} x2={x(i)} y1="0" y2={HEIGHT} />
                <circle cx={x(i)} cy={y(evaluation.chance)} r="4" />
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
