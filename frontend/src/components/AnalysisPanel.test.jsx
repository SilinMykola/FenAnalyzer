import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import AnalysisPanel from './AnalysisPanel';

// The shape the backend's /api/analyze returns.
function makeAnalysis(overrides = {}) {
  return {
    turn: 'white',
    is_check: false,
    is_checkmate: false,
    is_stalemate: false,
    verbal_verdict: 'Even position (balanced game)',
    material: { white: 39, black: 39, diff: 0 },
    wdl: { win_pct: 12.5, draw_pct: 80.1, loss_pct: 7.4 },
    stats: { depth: 18, nodes: 1234567, nps: 2500000, time_seconds: 0.49 },
    lines: [
      {
        rank: 1,
        move_uci: 'e2e4',
        move_san: 'e4',
        score: '+0.30',
        pv_san: ['e4', 'e5', 'Nf3'],
        explanation: 'Pawn moves to e4',
      },
      {
        rank: 2,
        move_uci: 'd2d4',
        move_san: 'd4',
        score: '+0.25',
        pv_san: ['d4', 'd5'],
        explanation: 'Pawn moves to d4',
      },
    ],
    ...overrides,
  };
}

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function renderPanel(props = {}) {
  const callbacks = {
    onAskGrandmaster: vi.fn(),
    onSaveCustomApiKey: vi.fn(),
    onPreviewVariation: vi.fn(),
  };
  render(<AnalysisPanel analysis={makeAnalysis()} loading={false} {...callbacks} {...props} />);
  return callbacks;
}

const askButton = () => screen.getByRole('button', { name: /Ask Grandmaster|Thinking/ });

describe('AnalysisPanel states', () => {
  it('shows a spinner while the engine is thinking', () => {
    renderPanel({ loading: true });

    expect(screen.getByText(/Stockfish is computing/)).toBeInTheDocument();
    expect(screen.queryByText('Evaluation & Tactics')).not.toBeInTheDocument();
  });

  it('invites the user to analyze when there is no result yet', () => {
    renderPanel({ analysis: null });

    expect(screen.getByText('Ready for Engine Evaluation')).toBeInTheDocument();
  });
});

describe('AnalysisPanel evaluation', () => {
  it('shows the verdict, score and best move', () => {
    renderPanel();

    expect(screen.getByText('Even position (balanced game)')).toBeInTheDocument();
    expect(screen.getByText('+0.30', { selector: '.eval-score' })).toBeInTheDocument();
    expect(screen.getByText('e4', { selector: '.best-move-san' })).toBeInTheDocument();
    expect(screen.getByText('(e2e4)')).toBeInTheDocument();
    expect(screen.getByText('⚡ Pawn moves to e4')).toBeInTheDocument();
  });

  it.each([
    ['+1.20', 'positive'],
    ['-0.80', 'negative'],
    ['0.00', 'neutral'],
  ])('colours the score %s as %s', (score, className) => {
    const analysis = makeAnalysis();
    analysis.lines[0].score = score;
    renderPanel({ analysis });

    expect(screen.getByText(score, { selector: '.eval-score' })).toHaveClass(className);
  });

  it('marks a check', () => {
    renderPanel({ analysis: makeAnalysis({ is_check: true }) });

    expect(screen.getByText('Check!')).toBeInTheDocument();
  });

  it('marks a checkmate without also calling it a check', () => {
    renderPanel({ analysis: makeAnalysis({ is_check: true, is_checkmate: true, lines: [] }) });

    expect(screen.getByText('Checkmate')).toBeInTheDocument();
    expect(screen.queryByText('Check!')).not.toBeInTheDocument();
  });

  it('marks a stalemate', () => {
    renderPanel({ analysis: makeAnalysis({ is_stalemate: true, lines: [] }) });

    expect(screen.getByText('Stalemate')).toBeInTheDocument();
  });

  it('shows the win, draw and loss chances as text and bar widths', () => {
    renderPanel();

    expect(screen.getByText('12.5% Win')).toBeInTheDocument();
    expect(screen.getByText('80.1% Draw')).toBeInTheDocument();
    expect(screen.getByText('7.4% Loss')).toBeInTheDocument();
    expect(screen.getByTitle('White win probability: 12.5%')).toHaveStyle({ width: '12.5%' });
    expect(screen.getByTitle('Black win probability: 7.4%')).toHaveStyle({ width: '7.4%' });
  });

  it('leaves out the WDL bar when the engine gives none', () => {
    renderPanel({ analysis: makeAnalysis({ wdl: null }) });

    expect(screen.queryByText(/Stockfish WDL Model/)).not.toBeInTheDocument();
  });

  it('shows equal material without a difference badge', () => {
    renderPanel();

    expect(screen.getByText('White 39 pts')).toBeInTheDocument();
    expect(screen.getByText('Black 39 pts')).toBeInTheDocument();
    expect(screen.queryByText(/White$|Black$/, { selector: '.material-diff-badge' })).toBeNull();
  });

  it("shows White's material lead", () => {
    renderPanel({ analysis: makeAnalysis({ material: { white: 39, black: 36, diff: 3 } }) });

    expect(screen.getByText('+3 White')).toHaveClass('diff-pos');
  });

  it("shows Black's material lead", () => {
    renderPanel({ analysis: makeAnalysis({ material: { white: 30, black: 35, diff: -5 } }) });

    expect(screen.getByText('-5 Black')).toHaveClass('diff-neg');
  });

  it('shows the engine statistics', () => {
    renderPanel();

    expect(screen.getByText('Depth: 18')).toBeInTheDocument();
    expect(screen.getByText('Nodes: 1,234,567')).toBeInTheDocument();
    expect(screen.getByText('Speed: 2500 kN/s')).toBeInTheDocument();
    expect(screen.getByText('Time: 0.49s')).toBeInTheDocument();
  });

  it('leaves out statistics the engine did not report', () => {
    renderPanel({ analysis: makeAnalysis({ stats: { depth: 0 } }) });

    expect(screen.getByText('Depth: 0')).toBeInTheDocument();
    expect(screen.queryByText(/Nodes:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Speed:/)).not.toBeInTheDocument();
  });
});

describe('AnalysisPanel engine lines', () => {
  it('lists every line with its moves', () => {
    renderPanel();

    const lines = document.querySelectorAll('.line-item');
    expect(lines).toHaveLength(2);
    expect(within(lines[1]).getByText('#2')).toBeInTheDocument();
    expect(within(lines[1]).getByText('+0.25')).toBeInTheDocument();
    const moves = within(lines[0]).getAllByRole('button').map((b) => b.textContent);
    expect(moves).toEqual(['e4', 'e5', 'Nf3']);
  });

  it('says so when there are no legal moves', () => {
    renderPanel({ analysis: makeAnalysis({ lines: [] }) });

    expect(screen.getByText('No legal moves available from this position.')).toBeInTheDocument();
  });

  it('previews the position after a clicked move', async () => {
    const user = userEvent.setup();
    const { onPreviewVariation } = renderPanel();

    await user.click(screen.getByRole('button', { name: 'Nf3' }));

    expect(onPreviewVariation).toHaveBeenCalledWith(1, ['e4', 'e5', 'Nf3'], 2);
  });

  it('falls back to the first move when a line has no variation', async () => {
    const user = userEvent.setup();
    const analysis = makeAnalysis();
    analysis.lines[1].pv_san = [];
    const { onPreviewVariation } = renderPanel({ analysis });

    const secondLine = document.querySelectorAll('.line-item')[1];
    await user.click(within(secondLine).getByRole('button', { name: 'd4' }));

    expect(onPreviewVariation).toHaveBeenCalledWith(2, ['d4'], 0);
  });

  it('highlights the move being previewed', () => {
    renderPanel({ variationPreview: { lineRank: 1, stepIndex: 1 } });

    const firstLine = document.querySelectorAll('.line-item')[0];
    expect(within(firstLine).getByRole('button', { name: 'e5' })).toHaveClass('active');
    expect(within(firstLine).getByRole('button', { name: 'e4' })).not.toHaveClass('active');
  });
});

describe('AnalysisPanel Grandmaster commentary', () => {
  it('asks for commentary', async () => {
    const user = userEvent.setup();
    const { onAskGrandmaster } = renderPanel();

    await user.click(askButton());

    expect(onAskGrandmaster).toHaveBeenCalledTimes(1);
  });

  it('cannot ask without a best move', () => {
    renderPanel({ analysis: makeAnalysis({ lines: [] }) });

    expect(askButton()).toBeDisabled();
  });

  it('shows progress while the commentary is being written', () => {
    renderPanel({ aiLoading: true, aiCommentary: 'old text' });

    expect(askButton()).toBeDisabled();
    expect(askButton()).toHaveTextContent('Thinking...');
    expect(screen.getByText('Grandmaster is analyzing the board...')).toBeInTheDocument();
    // The previous commentary is hidden until the new one arrives.
    expect(screen.queryByText('"old text"')).not.toBeInTheDocument();
  });

  it('shows the commentary and can refresh it', async () => {
    const user = userEvent.setup();
    const { onAskGrandmaster } = renderPanel({ aiCommentary: 'Seize the centre.' });

    expect(screen.getByText('"Seize the centre."')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Refresh/ }));

    expect(onAskGrandmaster).toHaveBeenCalledTimes(1);
  });

  it('shows an error and offers to enter a key when none is set', async () => {
    const user = userEvent.setup();
    renderPanel({ aiError: 'Gemini API Key is not configured.' });

    expect(screen.getByText('⚠️ Gemini API Key is not configured.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Enter API Key' }));

    expect(screen.getByLabelText(/Gemini API Key/)).toBeInTheDocument();
  });

  it('does not offer to enter a key when one is already set', () => {
    renderPanel({ aiError: 'Rate limited', customApiKey: 'key' });

    expect(screen.queryByRole('button', { name: 'Enter API Key' })).not.toBeInTheDocument();
  });

  it('saves a trimmed API key and closes the form', async () => {
    const user = userEvent.setup();
    const { onSaveCustomApiKey } = renderPanel();

    await user.click(screen.getByRole('button', { name: /Set API Key/ }));
    await user.type(screen.getByLabelText(/Gemini API Key/), '  my-key  ');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(onSaveCustomApiKey).toHaveBeenCalledWith('my-key');
    expect(screen.queryByLabelText(/Gemini API Key/)).not.toBeInTheDocument();
  });

  it('toggles the key form open and closed', async () => {
    const user = userEvent.setup();
    renderPanel();

    const toggle = screen.getByRole('button', { name: /Set API Key/ });
    await user.click(toggle);
    expect(screen.getByLabelText(/Gemini API Key/)).toBeInTheDocument();

    await user.click(toggle);
    expect(screen.queryByLabelText(/Gemini API Key/)).not.toBeInTheDocument();
  });

  it('clears a saved key', async () => {
    const user = userEvent.setup();
    const { onSaveCustomApiKey } = renderPanel({ customApiKey: 'old-key' });

    await user.click(screen.getByRole('button', { name: /API Key Set/ }));
    await user.click(screen.getByRole('button', { name: 'Clear' }));

    expect(onSaveCustomApiKey).toHaveBeenCalledWith('');
  });

  it('never shows the saved key itself', async () => {
    const user = userEvent.setup();
    renderPanel({ customApiKey: 'secret-key' });

    await user.click(screen.getByRole('button', { name: /API Key Set/ }));

    const input = screen.getByLabelText(/Gemini API Key/);
    expect(input).toHaveAttribute('type', 'password');
    expect(input).toHaveValue('');
  });
});

describe('AnalysisPanel model picker by the countdown', () => {
  const inlinePicker = () => screen.queryByLabelText('Switch Gemini model for the commentary');
  const picker = (onChange = vi.fn()) => ({
    value: '',
    models: ['gemini-2.5-flash-lite'],
    defaultModel: 'gemini-3.8-flash',
    onChange,
  });

  it('shows the wait and offers another model while Gemini asks to wait', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderPanel({ aiWaitSeconds: 3725, modelPicker: picker(onChange) });

    expect(screen.getByText(/Gemini asked to wait 1:02:05/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Ask again in 1:02:05/ })).toBeDisabled();

    await user.selectOptions(inlinePicker(), 'gemini-2.5-flash-lite');
    expect(onChange).toHaveBeenCalledWith('gemini-2.5-flash-lite');
  });

  it('offers another model after a failed request, even without a wait', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderPanel({
      aiError: 'Gemini servers are temporarily overloaded.',
      aiWaitSeconds: 0,
      modelPicker: picker(onChange),
    });

    expect(inlinePicker()).toBeInTheDocument();
    expect(screen.queryByText(/Gemini asked to wait/)).not.toBeInTheDocument();
    expect(askButton()).toBeEnabled();

    await user.selectOptions(inlinePicker(), 'gemini-2.5-flash-lite');
    expect(onChange).toHaveBeenCalledWith('gemini-2.5-flash-lite');
  });

  it('always offers the model, with no wait text while nothing has to be waited for', () => {
    // A picker that came and went with the pause vanished from under the
    // user's open dropdown when the pause ended.
    renderPanel({ aiWaitSeconds: 0, modelPicker: picker() });

    expect(inlinePicker()).toBeInTheDocument();
    expect(screen.queryByText(/Gemini asked to wait/)).not.toBeInTheDocument();
  });

  it('puts the picker before the countdown, so the ticking text cannot move it', () => {
    renderPanel({ aiWaitSeconds: 42, modelPicker: picker() });

    const waitText = screen.getByText(/Gemini asked to wait 0:42/);
    expect(inlinePicker().compareDocumentPosition(waitText) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('AnalysisPanel explaining the evaluation', () => {
  const whyButton = () => screen.getByRole('button', { name: /Why\?|Thinking…/ });

  it('asks why the position is rated so from the button by the score', async () => {
    const user = userEvent.setup();
    const onExplainEvaluation = vi.fn();
    renderPanel({ onExplainEvaluation });

    await user.click(whyButton());

    expect(onExplainEvaluation).toHaveBeenCalledTimes(1);
    // Nothing is shown before an answer is asked for.
    expect(screen.queryByText(/Why \+0\.30\?/)).not.toBeInTheDocument();
  });

  it('shows that the answer is on its way and blocks a second request', () => {
    renderPanel({ onExplainEvaluation: vi.fn(), evalExplanation: { status: 'loading' } });

    expect(whyButton()).toBeDisabled();
    expect(screen.getByText(/The Grandmaster is looking at the position/)).toBeInTheDocument();
  });

  it("shows the Grandmaster's explanation under the score", () => {
    renderPanel({
      onExplainEvaluation: vi.fn(),
      evalExplanation: { status: 'done', text: "White's centre pawns cramp Black." },
    });

    expect(screen.getByText('💡 Why +0.30?')).toBeInTheDocument();
    expect(screen.getByText("White's centre pawns cramp Black.")).toBeInTheDocument();
    expect(whyButton()).toBeEnabled();
  });

  it('shows why the explanation failed', () => {
    renderPanel({
      onExplainEvaluation: vi.fn(),
      evalExplanation: { status: 'error', error: 'Gemini servers are temporarily overloaded.' },
    });

    expect(screen.getByText('⚠️ Gemini servers are temporarily overloaded.')).toBeInTheDocument();
  });

  it('waits out a Gemini pause with a countdown', () => {
    renderPanel({ onExplainEvaluation: vi.fn(), aiWaitSeconds: 75 });

    expect(screen.getByRole('button', { name: /Why\? in 1:15/ })).toBeDisabled();
  });

  it('has no button when nothing can explain', () => {
    renderPanel();

    expect(screen.queryByRole('button', { name: /Why\?/ })).not.toBeInTheDocument();
  });
});

describe('AnalysisPanel comparing a line with the best one', () => {
  const compareButtons = () => screen.queryAllByRole('button', { name: /Why is #1 better\?|Thinking…|Why #1\? in/ });
  const lineItem = (rank) =>
    screen.getAllByText(`#${rank}`).map((el) => el.closest('.line-item')).find(Boolean);

  it('offers the comparison on every line but the first', async () => {
    const user = userEvent.setup();
    const onCompareLine = vi.fn();
    renderPanel({ onCompareLine });

    expect(compareButtons()).toHaveLength(1);
    expect(within(lineItem(1)).queryByRole('button', { name: /Why is #1 better/ })).toBeNull();

    await user.click(within(lineItem(2)).getByRole('button', { name: /Why is #1 better/ }));

    expect(onCompareLine).toHaveBeenCalledWith(2);
  });

  it('shows the answer on its way under the line and blocks another request', () => {
    renderPanel({ onCompareLine: vi.fn(), lineComparison: { rank: 2, status: 'loading' } });

    expect(within(lineItem(2)).getByRole('button', { name: 'Thinking…' })).toBeDisabled();
    expect(within(lineItem(2)).getByText(/comparing the two lines/)).toBeInTheDocument();
  });

  it("shows the Grandmaster's answer under the line it is about", () => {
    renderPanel({
      onCompareLine: vi.fn(),
      lineComparison: { rank: 2, status: 'done', text: 'd4 lets Black strike back with d5.' },
    });

    expect(within(lineItem(2)).getByText('💡 Why #1 is better than #2')).toBeInTheDocument();
    expect(within(lineItem(2)).getByText('d4 lets Black strike back with d5.')).toBeInTheDocument();
    expect(within(lineItem(1)).queryByText('d4 lets Black strike back with d5.')).toBeNull();
  });

  it('shows why the comparison failed', () => {
    renderPanel({
      onCompareLine: vi.fn(),
      lineComparison: { rank: 2, status: 'error', error: 'Gemini servers are temporarily overloaded.' },
    });

    expect(within(lineItem(2)).getByText('⚠️ Gemini servers are temporarily overloaded.')).toBeInTheDocument();
  });

  it('waits out a Gemini pause with a countdown', () => {
    renderPanel({ onCompareLine: vi.fn(), aiWaitSeconds: 75 });

    expect(screen.getByRole('button', { name: /Why #1\? in 1:15/ })).toBeDisabled();
  });

  it('has no button when nothing can compare', () => {
    renderPanel();

    expect(compareButtons()).toHaveLength(0);
  });
});

describe('AnalysisPanel in another language', () => {
  const renderIn = (language, props = {}) =>
    render(
      <I18nProvider initialLanguage={language}>
        <AnalysisPanel analysis={makeAnalysis()} loading={false} onAskGrandmaster={vi.fn()} {...props} />
      </I18nProvider>
    );

  it('speaks Russian, leaving the engine verdict as the backend wrote it', () => {
    renderIn('ru');

    expect(screen.getByText('Оценка и тактика')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '🤖 Спросить гроссмейстера' })).toBeInTheDocument();
    expect(screen.getByText('Глубина: 18')).toBeInTheDocument();
    expect(screen.getByText('Even position (balanced game)')).toBeInTheDocument();
  });

  it('writes numbers the way the language does, whatever the computer is set to', () => {
    renderIn('de');

    expect(screen.getByText('Knoten: 1.234.567')).toBeInTheDocument();
  });

  it('writes the notes on engine moves in Russian', () => {
    renderIn('ru', { analysis: makeAnalysis({ fen: START_FEN }) });

    expect(screen.getAllByText(/Пешка идёт на e4/)).toHaveLength(2);
    expect(screen.getByText('Пешка идёт на d4')).toBeInTheDocument();
    expect(screen.queryByText(/Pawn moves to/)).not.toBeInTheDocument();
  });

  it("keeps the backend's note for a move it cannot play, like Chess960 castling", () => {
    const chess960 = 'nrk3rb/pppppppp/8/8/8/8/PPPPPPPP/NRK3RB w GBgb - 0 1';
    const castles = { rank: 1, move_uci: 'c1g1', move_san: 'O-O', score: '+0.20', pv_san: ['O-O'], explanation: 'Castles Kingside (O-O) to tuck king safely' };
    const pawn = { rank: 2, move_uci: 'b2b3', move_san: 'b3', score: '+0.10', pv_san: ['b3'], explanation: 'Pawn moves to b3' };
    renderIn('ru', { analysis: makeAnalysis({ fen: chess960, lines: [castles, pawn] }) });

    expect(screen.getAllByText(/Castles Kingside/).length).toBeGreaterThan(0);
    // The other moves of the position are still written in Russian.
    expect(screen.getByText('Пешка идёт на b3')).toBeInTheDocument();
  });

  it('counts down in German while Gemini asks to wait', () => {
    renderIn('de', { aiWaitSeconds: 44 });

    expect(screen.getByRole('button', { name: '⏳ Erneut fragen in 0:44' })).toBeDisabled();
  });
});
