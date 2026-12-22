import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Chess } from 'chess.js';
import { describe, expect, it, vi } from 'vitest';
import EvalChart from './EvalChart';

const game = new Chess();
['e4', 'e5', 'Ke2'].forEach((san) => game.move(san));

const EVALUATIONS = [
  { chance: 50, score: '+0.20' },
  { chance: 100, score: 'M3' },
  { chance: 0, score: '-M2' },
  { chance: 25, score: '-3.00' },
];

function renderChart(props = {}) {
  const onSelectMove = vi.fn();
  const { container } = render(
    <EvalChart
      evaluations={EVALUATIONS}
      moves={game.history({ verbose: true })}
      verdicts={[null, null, 'blunder']}
      currentMoveIndex={1}
      onSelectMove={onSelectMove}
      {...props}
    />
  );
  return { onSelectMove, points: [...container.querySelectorAll('.eval-point')] };
}

const labels = (points) => points.map((p) => p.querySelector('title').textContent);
const height = (point) => Number(point.querySelector('circle').getAttribute('cy'));

describe('EvalChart', () => {
  it('has a point for the start and for every move, with its evaluation', () => {
    const { points } = renderChart();

    expect(labels(points)).toEqual([
      'Starting position · +0.20',
      '1. e4 · M3',
      '1... e5 · -M2',
      '2. Ke2 · -3.00 · Blunder',
    ]);
  });

  it("draws White's chances upwards, a mate at the very edge", () => {
    const [even, whiteMates, blackMates, worse] = renderChart().points.map(height);

    expect(whiteMates).toBeLessThan(even);
    expect(even).toBeLessThan(worse);
    expect(worse).toBeLessThan(blackMates);
    expect(even).toBeCloseTo((whiteMates + blackMates) / 2);
  });

  it('opens the move of a clicked point, the start being -1', async () => {
    const user = userEvent.setup();
    const { onSelectMove, points } = renderChart();

    await user.click(points[3]);
    await user.click(points[0]);

    expect(onSelectMove.mock.calls).toEqual([[2], [-1]]);
  });

  it.each([
    [1, 2],
    [-1, 0],
  ])('highlights the point of the current move %s only', (currentMoveIndex, point) => {
    const { points } = renderChart({ currentMoveIndex });

    expect(points.filter((p) => p.getAttribute('aria-current')).map((p) => points.indexOf(p))).toEqual([
      point,
    ]);
  });

  it('marks the points of rated moves', () => {
    const { points } = renderChart();

    expect(points.map((p) => p.classList.contains('mark-blunder'))).toEqual([false, false, false, true]);
  });

  it('is named for what it shows', () => {
    renderChart();

    expect(screen.getByRole('group', { name: "White's winning chances" })).toBeInTheDocument();
  });
});
