import asyncio
import base64
import binascii
import io
import json
import math
import os
import re
import shutil
from typing import List, Literal, Optional

import chess
import chess.engine
import chess.pgn
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
import httpx
from pydantic import BaseModel, Field

from backend import local_reader

# Load environment variables from backend/.env or system environment
load_dotenv()

app = FastAPI(
    title="FEN Chess Analyzer API",
    description="Backend API powering Stockfish chess analysis for FEN positions",
    version="1.2.0",
)

# Enable CORS for a frontend dev server on this machine. Any local port is
# allowed, so the frontend port lives only in frontend/vite.config.js.
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def find_stockfish() -> str:
    """Detect Stockfish binary path on the system."""
    custom_path = os.environ.get("STOCKFISH_PATH")
    if custom_path and os.path.isfile(custom_path):
        return custom_path

    which_path = shutil.which("stockfish")
    if which_path:
        return which_path

    candidates = [
        "/opt/homebrew/bin/stockfish",
        "/usr/local/bin/stockfish",
        "/usr/bin/stockfish",
    ]
    for p in candidates:
        if os.path.isfile(p):
            return p

    return "stockfish"


STOCKFISH_PATH = find_stockfish()

# Standard piece values for material calculation
PIECE_VALUES = {
    chess.PAWN: 1,
    chess.KNIGHT: 3,
    chess.BISHOP: 3,
    chess.ROOK: 5,
    chess.QUEEN: 9,
}


class AnalyzeRequest(BaseModel):
    fen: str = Field(
        ...,
        description="FEN string representing the chess position",
        example="rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    )
    depth: int = Field(default=20, ge=1, le=30, description="Search depth for Stockfish")
    multipv: int = Field(default=3, ge=1, le=5, description="Number of top lines to evaluate")
    chess960: bool = Field(
        default=False,
        description="Read the FEN as a Chess960 position; also assumed when castling names rook files",
    )


class LineInfo(BaseModel):
    rank: int
    move_uci: str
    move_san: str
    score: str
    score_cp: Optional[int] = None
    mate: Optional[int] = None  # Moves to a forced mate; negative: Black mates
    pv_san: List[str]
    pv_uci: List[str]
    explanation: Optional[str] = None


class WdlInfo(BaseModel):
    win_pct: float
    draw_pct: float
    loss_pct: float


class MaterialInfo(BaseModel):
    white: int
    black: int
    diff: int  # Positive: White advantage, Negative: Black advantage


class EngineStats(BaseModel):
    depth: int
    nodes: Optional[int] = None
    nps: Optional[int] = None
    time_seconds: Optional[float] = None


class AnalyzeResponse(BaseModel):
    fen: str
    turn: str
    is_check: bool
    is_checkmate: bool
    is_stalemate: bool
    verbal_verdict: str
    material: MaterialInfo
    wdl: Optional[WdlInfo] = None
    stats: EngineStats
    lines: List[LineInfo]


def calculate_material(board: chess.Board) -> MaterialInfo:
    """Calculates piece material for both sides."""
    white_score = sum(len(board.pieces(pt, chess.WHITE)) * val for pt, val in PIECE_VALUES.items())
    black_score = sum(len(board.pieces(pt, chess.BLACK)) * val for pt, val in PIECE_VALUES.items())
    return MaterialInfo(
        white=white_score,
        black=black_score,
        diff=white_score - black_score,
    )


def fmt_score(score: Optional[chess.engine.Score]) -> str:
    """Format evaluation score into human-readable string (e.g. +0.45 or M+2)."""
    if score is None:
        return "0.00"
    try:
        cp = score.white().score(mate_score=100000)
    except Exception:
        cp = None

    if cp is not None:
        return f"{cp / 100:+.2f}"

    mate = score.white().mate()
    if mate is not None:
        return f"M{mate:+d}"

    return str(score)


def get_verbal_verdict(score: Optional[chess.engine.Score], is_checkmate: bool, is_stalemate: bool) -> str:
    """Generates natural language assessment of the board situation."""
    if is_checkmate:
        return "Checkmate — game over"
    if is_stalemate:
        return "Draw by stalemate"

    if score is None:
        return "Position analysis unavailable"

    mate = score.white().mate()
    if mate is not None:
        if mate > 0:
            return f"White has a forced checkmate in {mate} move{'s' if mate > 1 else ''}"
        return f"Black has a forced checkmate in {abs(mate)} move{'s' if abs(mate) > 1 else ''}"

    try:
        cp = score.white().score(mate_score=100000)
    except Exception:
        return "Position evaluated"

    pawns = cp / 100.0
    if pawns > 4.0:
        return "Decisive winning advantage for White"
    elif pawns > 1.5:
        return "Clear advantage for White"
    elif pawns > 0.4:
        return "Slight advantage for White"
    elif pawns >= -0.4:
        return "Even position (balanced game)"
    elif pawns >= -1.5:
        return "Slight advantage for Black"
    elif pawns >= -4.0:
        return "Clear advantage for Black"
    else:
        return "Decisive winning advantage for Black"


def explain_move(board: chess.Board, move: chess.Move) -> str:
    """Explains why a move is tactically significant (captures, checks, castling, promotions)."""
    parts = []
    mover = board.piece_at(move.from_square)
    mover_name = chess.piece_name(mover.piece_type).capitalize() if mover else "Piece"
    dest_name = chess.square_name(move.to_square)

    if board.is_castling(move):
        if chess.square_file(move.to_square) == 6:
            return "Castles Kingside (O-O) to tuck king safely"
        return "Castles Queenside (O-O-O) connecting the rooks"

    if board.is_en_passant(move):
        parts.append(f"{mover_name} captures pawn en passant on {dest_name}")
    elif board.is_capture(move):
        victim = board.piece_at(move.to_square)
        victim_name = chess.piece_name(victim.piece_type).capitalize() if victim else "piece"
        parts.append(f"{mover_name} captures {victim_name} on {dest_name}")
    else:
        parts.append(f"{mover_name} moves to {dest_name}")

    if move.promotion:
        promo_name = chess.piece_name(move.promotion).capitalize()
        parts.append(f"promotes to {promo_name}")

    if board.gives_check(move):
        parts.append("delivers check")

    return " & ".join(parts)


def names_rook_files(fen: str) -> bool:
    """Whether the FEN's castling field names rook files (Shredder-FEN, "DAda"),
    which only a Chess960 position has."""
    fields = fen.split()
    return len(fields) > 2 and bool(re.search(r"[A-Ha-h]", fields[2]))


@app.get("/api/health")
def health_check():
    gemini_key = os.environ.get("GEMINI_API_KEY")
    return {
        "status": "ok",
        "engine_path": STOCKFISH_PATH,
        "engine_available": os.path.isfile(STOCKFISH_PATH) or bool(shutil.which(STOCKFISH_PATH)),
        "gemini_configured": bool(gemini_key and gemini_key.strip()),
    }


@app.post("/api/analyze", response_model=AnalyzeResponse)
def analyze_position(payload: AnalyzeRequest):
    fen = payload.fen.strip()

    try:
        board = chess.Board(fen, chess960=payload.chess960 or names_rook_files(fen))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=f"Invalid FEN string: {e}")

    if not board.is_valid():
        raise HTTPException(
            status_code=400,
            detail="Impossible chess position (e.g., pawns on 1st/8th rank, kings touching, invalid checks)",
        )

    material = calculate_material(board)

    # Check for game over before calling engine
    if board.is_game_over():
        return AnalyzeResponse(
            fen=board.fen(),
            turn="white" if board.turn == chess.WHITE else "black",
            is_check=board.is_check(),
            is_checkmate=board.is_checkmate(),
            is_stalemate=board.is_stalemate(),
            verbal_verdict="Checkmate" if board.is_checkmate() else "Game drawn",
            material=material,
            wdl=None,
            stats=EngineStats(depth=0),
            lines=[],
        )

    try:
        with chess.engine.SimpleEngine.popen_uci(STOCKFISH_PATH) as engine:
            # Enable WDL statistics if supported
            try:
                engine.configure({"UCI_ShowWDL": True})
            except Exception:
                pass

            info = engine.analyse(
                board,
                chess.engine.Limit(depth=payload.depth),
                multipv=payload.multipv,
            )
    except FileNotFoundError:
        raise HTTPException(
            status_code=500,
            detail=f"Stockfish binary not found at '{STOCKFISH_PATH}'. Ensure stockfish is installed (`brew install stockfish`).",
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Engine analysis failed: {str(e)}")

    if isinstance(info, dict):
        info = [info]

    primary_info = info[0] if info else {}
    top_score = primary_info.get("score")

    # WDL (Win/Draw/Loss probabilities)
    wdl_data = None
    if "wdl" in primary_info and primary_info["wdl"] is not None:
        try:
            w_wdl = primary_info["wdl"].white()
            total = w_wdl.wins + w_wdl.draws + w_wdl.losses
            if total > 0:
                wdl_data = WdlInfo(
                    win_pct=round((w_wdl.wins / total) * 100, 1),
                    draw_pct=round((w_wdl.draws / total) * 100, 1),
                    loss_pct=round((w_wdl.losses / total) * 100, 1),
                )
        except Exception:
            wdl_data = None

    stats = EngineStats(
        depth=primary_info.get("depth", payload.depth),
        nodes=primary_info.get("nodes"),
        nps=primary_info.get("nps"),
        time_seconds=round(primary_info["time"], 3) if "time" in primary_info else None,
    )

    lines: List[LineInfo] = []
    for rank, line in enumerate(info, 1):
        pv = line.get("pv", [])
        if not pv:
            continue

        best_move = pv[0]
        try:
            move_san = board.san(best_move)
        except Exception:
            move_san = best_move.uci()

        explanation = explain_move(board, best_move)

        # Build preview of principal variation
        temp_board = board.copy()
        pv_san_list: List[str] = []
        pv_uci_list: List[str] = []
        for mv in pv[:8]:
            try:
                pv_san_list.append(temp_board.san(mv))
                temp_board.push(mv)
                pv_uci_list.append(mv.uci())
            except Exception:
                break

        line_score = line.get("score")
        cp_val = None
        if line_score:
            try:
                cp_val = line_score.white().score(mate_score=100000)
            except Exception:
                pass

        lines.append(
            LineInfo(
                rank=rank,
                move_uci=best_move.uci(),
                move_san=move_san,
                score=fmt_score(line_score),
                score_cp=cp_val,
                mate=line_score.white().mate() if line_score else None,
                pv_san=pv_san_list,
                pv_uci=pv_uci_list,
                explanation=explanation,
            )
        )

    verbal_verdict = get_verbal_verdict(top_score, board.is_checkmate(), board.is_stalemate())

    return AnalyzeResponse(
        fen=board.fen(),
        turn="white" if board.turn == chess.WHITE else "black",
        is_check=board.is_check(),
        is_checkmate=board.is_checkmate(),
        is_stalemate=board.is_stalemate(),
        verbal_verdict=verbal_verdict,
        material=material,
        wdl=wdl_data,
        stats=stats,
        lines=lines,
    )


DEFAULT_GEMINI_MODEL = "gemini-3.8-flash"
GEMINI_API_URL = "https://generativelanguage.googleapis.com/v1beta"

# The model name goes into the request URL, so only plain names are accepted.
GEMINI_MODEL_FIELD = Field(
    None,
    pattern=r"^[a-z0-9][a-z0-9.\-]*$",
    max_length=100,
    description="Gemini model to ask; the server default when omitted",
)

# Pauses before the next request when Gemini gives no delay of its own.
OVERLOAD_PAUSE_SECONDS = 30
RATE_LIMIT_PAUSE_SECONDS = 60


def default_gemini_model() -> str:
    return os.environ.get("GEMINI_MODEL", "").strip() or DEFAULT_GEMINI_MODEL


def parse_duration(text: str) -> Optional[float]:
    """Seconds in a duration such as "44s", "1m2.5s", "12h21m44.74s" or "500ms"."""
    parts = re.findall(r"([\d.]+)(h|ms|m|s)", text)
    if not parts or "".join(n + u for n, u in parts) != text:
        return None
    scale = {"h": 3600, "m": 60, "s": 1, "ms": 0.001}
    try:
        return sum(float(n) * scale[u] for n, u in parts)
    except ValueError:
        return None


def gemini_retry_delay(err_json: dict) -> Optional[float]:
    """How long Gemini asks to wait, in seconds, or None when it does not say.

    Google puts it in a RetryInfo detail ("retryDelay": "44s") and repeats it
    in the message ("Please retry in 12h21m44.74s.").
    """
    error = err_json.get("error", {}) if isinstance(err_json, dict) else {}
    for detail in error.get("details") or []:
        if isinstance(detail, dict) and str(detail.get("@type", "")).endswith("RetryInfo"):
            delay = parse_duration(str(detail.get("retryDelay", "")))
            if delay is not None:
                return delay
    match = re.search(r"retry in ([\d.hms]+?)\.?(?:\s|$)", str(error.get("message", "")))
    return parse_duration(match.group(1)) if match else None


class EngineLineForPrompt(BaseModel):
    score: str
    pv_san: List[str] = Field(default_factory=list, max_length=20)


class AiCommentaryRequest(BaseModel):
    fen: str
    turn: str
    score: str
    best_move_san: str
    explanation: Optional[str] = None
    verbal_verdict: Optional[str] = None
    custom_api_key: Optional[str] = None
    model: Optional[str] = GEMINI_MODEL_FIELD
    # "move": why the best move is best. "evaluation": why the engine rates
    # the position as it does, backed by its top lines. "compare": why the
    # first line is better than the line ranked compare_rank.
    focus: Literal["move", "evaluation", "compare"] = "move"
    lines: List[EngineLineForPrompt] = Field(default_factory=list, max_length=5)
    compare_rank: Optional[int] = Field(default=None, ge=2, le=5)
    # The language the user reads the app in; Gemini answers in it.
    language: Literal["en", "de", "ru", "uk"] = "en"


class AiCommentaryResponse(BaseModel):
    success: bool
    commentary: str
    model: str = DEFAULT_GEMINI_MODEL
    error: Optional[str] = None
    # Seconds to wait before asking Gemini again, when it refused for load or quota.
    retry_after_seconds: Optional[int] = None


class GeminiError(Exception):
    """A Gemini request failed; the message is ready to show to the user.

    retry_after_seconds is set when Gemini was busy or the quota ran out:
    how long the user should wait before the next request.
    """

    def __init__(self, message: str, retry_after_seconds: Optional[int] = None):
        super().__init__(message)
        self.retry_after_seconds = retry_after_seconds


def get_gemini_key(custom_api_key: Optional[str]) -> Optional[str]:
    """The key from the UI wins over the server's own key; blank counts as none."""
    api_key = custom_api_key or os.environ.get("GEMINI_API_KEY")
    if not api_key or not api_key.strip():
        return None
    return api_key.strip()


GEMINI_KEY_MISSING = (
    "Gemini API Key is not configured. "
    "Please add GEMINI_API_KEY to backend/.env or enter it in settings."
)


async def call_gemini(
    api_key: str, body: dict, timeout: float = 20.0, model: Optional[str] = None
) -> tuple:
    """Sends a generateContent request and returns (response JSON, model name).

    Retries on 503 (overload) and 429 (rate limit) with growing pauses, except
    when Gemini names its own wait: retrying sooner would only be refused again.
    Raises GeminiError when the request cannot be completed.
    """
    model_name = model or default_gemini_model()
    url = f"{GEMINI_API_URL}/models/{model_name}:generateContent?key={api_key}"

    # Retryable HTTP status codes: 503 = overload, 429 = rate limit
    RETRYABLE = {503, 429}
    MAX_RETRIES = 3

    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            for attempt in range(1, MAX_RETRIES + 1):
                resp = await client.post(url, json=body)

                if resp.status_code == 200:
                    return resp.json(), model_name

                # Parse error message from JSON if available
                err_detail = resp.text
                google_message = None
                retry_delay = None
                try:
                    err_json = resp.json()
                    google_message = err_json.get("error", {}).get("message")
                    err_detail = google_message or err_detail
                    retry_delay = gemini_retry_delay(err_json)
                except Exception:
                    pass

                google_waits = resp.status_code in RETRYABLE and retry_delay is not None
                if resp.status_code in RETRYABLE and attempt < MAX_RETRIES and not google_waits:
                    # Exponential backoff: 2s, 4s before next retry
                    await asyncio.sleep(2 * attempt)
                    continue

                # Non-retryable error or exhausted retries. 503 and 429 need
                # different things from the user (wait, or check the quota),
                # and Google's own message says which, so it is passed on.
                google_says = f" Gemini said: {google_message}" if google_message else ""
                tried = f"Tried {attempt} time{'s' if attempt > 1 else ''}."
                if resp.status_code == 503:
                    raise GeminiError(
                        "Gemini servers are temporarily overloaded. "
                        "Please wait a moment and try again, or choose another model. "
                        f"({tried}){google_says}",
                        math.ceil(retry_delay) if google_waits else OVERLOAD_PAUSE_SECONDS,
                    )
                if resp.status_code == 429:
                    raise GeminiError(
                        "Gemini refused the request: too many requests, or the API key's quota "
                        f"for this model is used up. ({tried}){google_says}",
                        math.ceil(retry_delay) if google_waits else RATE_LIMIT_PAUSE_SECONDS,
                    )
                raise GeminiError(f"Gemini API error ({resp.status_code}): {err_detail}")
    except GeminiError:
        raise
    # httpx timeouts and network errors often have an empty message, so
    # name what happened rather than show a bare "Failed to contact".
    except httpx.TimeoutException:
        raise GeminiError(
            f"Gemini did not answer within {timeout:g} seconds. It may be busy; please try again."
        )
    except httpx.NetworkError as e:
        raise GeminiError(
            f"Could not reach the Gemini API ({str(e) or type(e).__name__}). "
            "Check the internet connection."
        )
    except Exception as e:
        raise GeminiError(f"Failed to contact Gemini API: {str(e) or type(e).__name__}")


# Room for the answer. Gemini 2.5 and newer think before answering, and that
# hidden thinking counts against the same limit, so a small one cuts the
# answer off after a few words.
GEMINI_MAX_OUTPUT_TOKENS = 8192


def first_candidate_text(data: dict) -> Optional[str]:
    """The text of Gemini's first answer, or None when it gave no answer.

    An answer may come in several parts; they are joined. Thought summaries,
    if a model sends them, are not part of the answer and are left out.
    """
    candidates = data.get("candidates", [])
    if not candidates:
        return None
    parts = candidates[0].get("content", {}).get("parts") or []
    return "".join(p.get("text", "") for p in parts if not p.get("thought")).strip()


def answer_was_cut_off(data: dict) -> bool:
    """Whether Gemini stopped because it hit the output limit, mid-answer."""
    candidates = data.get("candidates", [])
    return bool(candidates) and candidates[0].get("finishReason") == "MAX_TOKENS"


class GeminiModelsRequest(BaseModel):
    custom_api_key: Optional[str] = None


class GeminiModelsResponse(BaseModel):
    success: bool
    models: List[str] = []
    default_model: str
    error: Optional[str] = None


# Models that answer generateContent but cannot write text about a picture.
NOT_FOR_TEXT = ("embedding", "tts", "audio", "live", "image")


@app.post("/api/gemini-models", response_model=GeminiModelsResponse)
async def list_gemini_models(payload: GeminiModelsRequest):
    """The Gemini models this API key can use, for the model picker.

    Each model has its own free-tier quota, so another model is the way out
    when one is used up. Listing models does not count against that quota.
    """
    default_model = default_gemini_model()
    api_key = get_gemini_key(payload.custom_api_key)
    if not api_key:
        return GeminiModelsResponse(success=False, default_model=default_model, error=GEMINI_KEY_MISSING)

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(f"{GEMINI_API_URL}/models", params={"key": api_key, "pageSize": 1000})
    except httpx.HTTPError as e:
        return GeminiModelsResponse(
            success=False,
            default_model=default_model,
            error=f"Could not reach the Gemini API ({str(e) or type(e).__name__}).",
        )

    if resp.status_code != 200:
        try:
            detail = resp.json().get("error", {}).get("message") or resp.text
        except Exception:
            detail = resp.text
        return GeminiModelsResponse(
            success=False,
            default_model=default_model,
            error=f"Gemini API error ({resp.status_code}): {detail}",
        )

    models = []
    for entry in resp.json().get("models", []):
        model_id = str(entry.get("name", "")).removeprefix("models/")
        if (
            model_id.startswith("gemini")
            and "generateContent" in entry.get("supportedGenerationMethods", [])
            and not any(word in model_id for word in NOT_FOR_TEXT)
        ):
            models.append(model_id)
    return GeminiModelsResponse(success=True, models=sorted(set(models)), default_model=default_model)


LANGUAGE_NAMES = {"en": "English", "de": "German", "ru": "Russian", "uk": "Ukrainian"}


def language_instruction(payload: AiCommentaryRequest) -> str:
    """The last line of every commentary prompt: the user's language, with
    the moves kept as players everywhere write them."""
    return (
        f"Write the whole answer in {LANGUAGE_NAMES[payload.language]}, "
        "but keep moves and squares in standard algebraic notation (e4, Nf3, O-O)."
    )


def move_prompt(payload: AiCommentaryRequest) -> str:
    """Asks why the engine's best move is best and what the plan is."""
    return f"""You are a distinguished FIDE Grandmaster and friendly chess coach.
Explain the strategic and tactical essence of this position to an improving chess player:
- Position (FEN): {payload.fen}
- Turn to move: {payload.turn.capitalize()}
- Stockfish Evaluation: {payload.score} ({payload.verbal_verdict or 'N/A'})
- Recommended Move: {payload.best_move_san} ({payload.explanation or 'Positional move'})

Instructions:
1. Provide a direct, instructive Grandmaster assessment in 2-4 sentences.
2. Clearly explain WHY {payload.best_move_san} is the strongest move (tactical trap, space advantage, piece activity, or defensive necessity).
3. Outline the immediate concrete plan for {payload.turn.capitalize()}.
4. Do NOT output a raw FEN breakdown or lists of piece locations; focus directly on ideas and plans.
5. Start straight with the assessment: no greeting, no headings, no Markdown. Plain prose only.
6. {language_instruction(payload)}"""


def evaluation_prompt(payload: AiCommentaryRequest) -> str:
    """Asks why the engine rates the position as it does.

    The engine's top lines go along as evidence, so the model explains what
    they show instead of guessing at tactics; the material count is worked
    out here, as models miscount pieces.
    """
    try:
        material = calculate_material(chess.Board(payload.fen))
        material_line = f"White {material.white} points, Black {material.black} points"
    except ValueError:
        material_line = "unknown"
    lines = "\n".join(
        f"  {i}. {line.score}: {' '.join(line.pv_san) or '(no moves)'}"
        for i, line in enumerate(payload.lines, start=1)
    ) or "  (none given)"
    return f"""You are a distinguished FIDE Grandmaster and friendly chess coach.
Stockfish rates this position at {payload.score} from White's point of view ({payload.verbal_verdict or 'N/A'}). Explain to an improving chess player WHY the position deserves this evaluation.
- Position (FEN): {payload.fen}
- Turn to move: {payload.turn.capitalize()}
- Material: {material_line}
- Stockfish's top lines (evaluation: moves):
{lines}

Instructions:
1. Name the concrete reasons behind the evaluation: material, immediate threats and tactics, king safety, piece activity, pawn structure (passed pawns, weaknesses).
2. When the material is level but the evaluation is not, say what outweighs it.
3. Use the engine lines above as evidence: say what the main line wins, forces or threatens. Do not invent moves that are not in them.
4. Answer in 3-6 sentences of plain prose: no greeting, no headings, no Markdown, no lists of piece locations.
5. {language_instruction(payload)}"""


def material_after(fen: str, moves: List[str]) -> str:
    """The material once the moves of a line are played, worked out here as
    models miscount pieces; "unknown" when the moves do not play.

    A Chess960 line castles in a way a standard board refuses, and its FEN
    may still name the castling rights KQkq, so it is played on a Chess960
    board when the standard one fails."""
    for chess960 in (False, True):
        try:
            board = chess.Board(fen, chess960=chess960)
            for san in moves:
                board.push_san(san)
        except ValueError:
            continue
        material = calculate_material(board)
        return f"White {material.white} points, Black {material.black} points"
    return "unknown"


def compare_prompt(payload: AiCommentaryRequest) -> str:
    """Asks why the engine's first line is better than another of its lines."""
    rank = payload.compare_rank
    best, other = payload.lines[0], payload.lines[rank - 1]

    def describe(number: int, line: EngineLineForPrompt) -> str:
        moves = " ".join(line.pv_san) or "(no moves)"
        return (
            f"- Line {number} ({line.score}): {moves}\n"
            f"  Material at its end: {material_after(payload.fen, line.pv_san)}"
        )

    return f"""You are a distinguished FIDE Grandmaster and friendly chess coach.
Stockfish prefers line 1 to line {rank} in this position. Explain to an improving chess player WHY line 1 is better.
- Position (FEN): {payload.fen}
- Turn to move: {payload.turn.capitalize()}
- Material now: {material_after(payload.fen, [])}
{describe(1, best)}
{describe(rank, other)}
Evaluations are from White's point of view: a higher one is better for White, a lower one for Black. {payload.turn.capitalize()} is to move, so line 1 is the better one for {payload.turn.capitalize()}.

Instructions:
1. Say what the first move of line {rank} allows or misses compared with the first move of line 1: a tactic, a threat, a weakness, lost time or lost material.
2. Use the moves of the two lines above as evidence. Do not invent moves that are not in them.
3. Say in plain words how big the difference between the two evaluations is.
4. Answer in 3-6 sentences of plain prose: no greeting, no headings, no Markdown, no lists of piece locations.
5. {language_instruction(payload)}"""


PROMPTS = {"move": move_prompt, "evaluation": evaluation_prompt, "compare": compare_prompt}


@app.post("/api/ai-commentary", response_model=AiCommentaryResponse)
async def generate_ai_commentary(payload: AiCommentaryRequest):
    """Generates natural language grandmaster commentary using Gemini API."""
    # Checked here rather than in the model: a model-wide validation error
    # echoes the whole request, the user's API key included.
    if payload.focus == "compare" and (
        payload.compare_rank is None or payload.compare_rank > len(payload.lines)
    ):
        raise HTTPException(
            status_code=422, detail="A comparison needs compare_rank naming one of the lines sent."
        )

    api_key = get_gemini_key(payload.custom_api_key)
    if not api_key:
        return AiCommentaryResponse(success=False, commentary="", error=GEMINI_KEY_MISSING)

    prompt = PROMPTS[payload.focus](payload)

    body = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.4,
            "maxOutputTokens": GEMINI_MAX_OUTPUT_TOKENS,
        },
    }

    try:
        # Thinking models take a while before the first word.
        data, model_name = await call_gemini(api_key, body, timeout=60.0, model=payload.model)
    except GeminiError as e:
        return AiCommentaryResponse(
            success=False,
            commentary="",
            model=payload.model or default_gemini_model(),
            error=str(e),
            retry_after_seconds=e.retry_after_seconds,
        )

    text = first_candidate_text(data)
    if text is None:
        return AiCommentaryResponse(
            success=False,
            commentary="",
            error="Gemini returned no commentary for this position.",
        )
    if answer_was_cut_off(data):
        if not text:
            return AiCommentaryResponse(
                success=False,
                commentary="",
                model=model_name,
                error=COMMENTARY_CUT_OFF + " before it wrote anything. Ask again or choose another model.",
            )
        text += f" … ({COMMENTARY_CUT_OFF}. Ask again or choose another model.)"
    return AiCommentaryResponse(success=True, commentary=text, model=model_name)


COMMENTARY_CUT_OFF = "Gemini's answer was cut off at its length limit"


# ── Position recognition from an image ─────────────────────────────────────────

# Image types Gemini accepts. GIF is not among them.
IMAGE_MIME_TYPES = {"image/png", "image/jpeg", "image/webp", "image/heic", "image/heif"}
MAX_IMAGE_BYTES = 10 * 1024 * 1024

RECOGNIZE_PROMPT = """You are given an image of a chess position: a screenshot of a digital board, a printed diagram or a photo.
Copy the board exactly as it appears in the image and answer with JSON only, in this exact shape:
{"rows": ["<row>", "<row>", "<row>", "<row>", "<row>", "<row>", "<row>", "<row>"], "bottom_left": "a1" | "h8" | null, "turn": "w" | "b" | null}

Rules:
- "rows" are the 8 rows of squares as you see them, from the top row of the image to the bottom row, each row from left to right. Do not rotate or flip anything, even when the board is shown from Black's side: copy what you see.
- Write each row like a rank in FEN: uppercase letters for White pieces (KQRBNP), lowercase for Black (kqrbnp), digits 1-8 for runs of empty squares. Every row covers exactly 8 squares.
- "bottom_left" is the square in the bottom-left corner of the image, read from the coordinate labels on the board edges: "a1" when rank 1 is at the bottom (the board is seen from White's side), "h8" when rank 8 is at the bottom (seen from Black's side). Without labels, judge from the position, e.g. which side's pawns and pieces start at the bottom; use null only when you cannot tell.
- "turn" is the side to move only when the image shows it, for example a "White to move" caption or a highlighted last move (then the other side is to move). Otherwise use null.
- If there is no chess board in the image, answer {"rows": null, "bottom_left": null, "turn": null}."""


class RecognizeImageRequest(BaseModel):
    image_base64: str = Field(..., description="Image bytes as base64, with or without a data: URL prefix")
    mime_type: str = Field(..., description="Image MIME type, e.g. image/png")
    custom_api_key: Optional[str] = None
    model: Optional[str] = GEMINI_MODEL_FIELD
    # "local" reads the image on this machine against the calibrated board
    # instead of asking Gemini.
    reader: Literal["gemini", "local"] = "gemini"


class RecognizeImageResponse(BaseModel):
    success: bool
    fen: Optional[str] = None
    # Whether the side to move was read from the image rather than guessed
    turn_detected: bool = False
    # Whether the position is legal, so it can be sent to Stockfish as is
    is_valid: bool = False
    # Whether the image shows the board from Black's side, so it was turned
    seen_from_black: bool = False
    model: Optional[str] = None
    error: Optional[str] = None
    # Seconds to wait before asking Gemini again, when it refused for load or quota.
    retry_after_seconds: Optional[int] = None


def decode_image(image_base64: str, mime_type: str) -> bytes:
    """Checks the uploaded image and returns its bytes; raises HTTPException if unusable."""
    if mime_type not in IMAGE_MIME_TYPES:
        raise HTTPException(
            status_code=415,
            detail=f"Unsupported image type '{mime_type}'. Use PNG, JPEG or WebP.",
        )
    # Accept a whole data URL as produced by FileReader.readAsDataURL
    data = re.sub(r"^data:[^,]*,", "", image_base64.strip())
    try:
        raw = base64.b64decode(data, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=400, detail="Image data is not valid base64.")
    if not raw:
        raise HTTPException(status_code=400, detail="Image is empty.")
    if len(raw) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Image is larger than 10 MB.")
    return raw


def parse_recognition(text: str) -> dict:
    """Reads Gemini's JSON answer, tolerating a ```json code fence around it."""
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip())
    answer = json.loads(cleaned)
    if not isinstance(answer, dict):
        raise ValueError("answer is not a JSON object")
    return answer


def rotate_placement(placement: str) -> str:
    """The placement turned by 180 degrees: a board seen from Black's side
    becomes the same board seen from White's. Squares are counted as they
    stand, so a miscounted rank stays miscounted and is reported as such."""
    expanded = [
        "".join("." * int(c) if c.isdigit() else c for c in rank)
        for rank in placement.strip().split("/")
    ]
    turned = [rank[::-1] for rank in reversed(expanded)]
    return "/".join(re.sub(r"\.+", lambda m: str(len(m.group())), rank) for rank in turned)


def placement_from_answer(answer: dict) -> tuple:
    """(placement from White's side, seen_from_black) from Gemini's answer,
    or (None, False) when it found no board.

    Gemini copies the rows as they appear and names the bottom-left square;
    turning a board seen from Black's side is done here, not by the model,
    which got it wrong now and then. An answer in the older "board" shape,
    already from White's side, is taken as it is.
    """
    rows = answer.get("rows")
    if rows is None:
        board = answer.get("board")
        return (str(board), False) if board else (None, False)
    if isinstance(rows, str):
        rows = rows.split("/")
    placement = "/".join(str(row).strip() for row in rows)
    if not placement.strip("/"):
        return None, False
    if answer.get("bottom_left") == "h8":
        return rotate_placement(placement), True
    return placement, False


def describe_placement_problem(placement: str) -> str:
    """What is wrong with a piece placement python-chess refused, in words.

    Gemini sometimes miscounts the empty squares of a rank or skips a rank;
    naming it shows the board was misread, not that the picture was bad.
    """
    ranks = placement.strip().split("/")
    if len(ranks) != 8:
        return f"it has {len(ranks)} ranks instead of 8"
    for i, rank in enumerate(ranks):
        number = 8 - i  # a placement lists rank 8 first
        squares = 0
        for char in rank:
            if char.isdigit():
                squares += int(char)
            elif char.lower() in "kqrbnp":
                squares += 1
            else:
                return f"rank {number} has an unknown piece '{char}'"
        if squares != 8:
            return f"rank {number} has {squares} squares instead of 8"
    return "its layout is not a valid chess board"


def build_recognized_board(placement: str, turn: Optional[str]) -> tuple:
    """Turns a recognized placement into a board; returns (board, turn_detected).

    Castling rights are granted wherever king and rook stand on their home
    squares, since an image cannot show whether they have moved. When the
    image does not show the side to move, White is assumed unless only
    Black to move gives a legal position (White's king already in check).
    """
    board = chess.Board(None)
    board.set_board_fen(placement.strip())  # raises ValueError if malformed

    board.set_castling_fen("KQkq")
    board.castling_rights = board.clean_castling_rights()

    if turn in ("w", "b"):
        board.turn = chess.WHITE if turn == "w" else chess.BLACK
        return board, True

    board.turn = chess.WHITE
    if not board.is_valid():
        black_to_move = board.copy()
        black_to_move.turn = chess.BLACK
        if black_to_move.is_valid():
            return black_to_move, False
    return board, False


def recognized_position(answer: dict, model_name: str, reader_name: str) -> RecognizeImageResponse:
    """The response for a recognized answer, from Gemini or the local reader:
    {"rows", "bottom_left", "turn"}."""
    placement, seen_from_black = placement_from_answer(answer)
    if not placement:
        return RecognizeImageResponse(
            success=False, model=model_name, error="No chess board was found in the image."
        )

    try:
        board, turn_detected = build_recognized_board(placement, answer.get("turn"))
    except ValueError:
        problem = describe_placement_problem(placement)
        return RecognizeImageResponse(
            success=False,
            model=model_name,
            error=(
                f"{reader_name} misread the board: {problem}. The picture is fine; "
                "Try Again, preferably with a stronger model chosen above."
            ),
        )

    return RecognizeImageResponse(
        success=True,
        fen=board.fen(),
        turn_detected=turn_detected,
        is_valid=board.is_valid(),
        seen_from_black=seen_from_black,
        model=model_name,
    )


@app.post("/api/recognize-image", response_model=RecognizeImageResponse)
async def recognize_image(payload: RecognizeImageRequest):
    """Reads a chess position from an image with Gemini, or with the local
    reader when asked, and returns it as FEN."""
    raw = decode_image(payload.image_base64, payload.mime_type)

    if payload.reader == "local":
        return await asyncio.to_thread(recognize_locally, raw)

    api_key = get_gemini_key(payload.custom_api_key)
    if not api_key:
        return RecognizeImageResponse(success=False, error=GEMINI_KEY_MISSING)

    body = {
        "contents": [
            {
                "parts": [
                    {"text": RECOGNIZE_PROMPT},
                    {
                        "inline_data": {
                            "mime_type": payload.mime_type,
                            "data": base64.b64encode(raw).decode("ascii"),
                        }
                    },
                ]
            }
        ],
        "generationConfig": {
            "temperature": 0,
            "responseMimeType": "application/json",
            "maxOutputTokens": GEMINI_MAX_OUTPUT_TOKENS,
        },
    }

    try:
        # Reading an image takes Gemini much longer than writing commentary
        data, model_name = await call_gemini(api_key, body, timeout=120.0, model=payload.model)
    except GeminiError as e:
        return RecognizeImageResponse(
            success=False,
            model=payload.model or default_gemini_model(),
            error=str(e),
            retry_after_seconds=e.retry_after_seconds,
        )

    text = first_candidate_text(data)
    if not text:
        return RecognizeImageResponse(
            success=False, model=model_name, error="Gemini returned no answer for this image."
        )

    try:
        answer = parse_recognition(text)
    except ValueError:
        error = (
            "Gemini's answer was cut off before the end. Please try again or choose another model."
            if answer_was_cut_off(data)
            else "Could not understand Gemini's answer. Please try again."
        )
        return RecognizeImageResponse(success=False, model=model_name, error=error)

    return recognized_position(answer, model_name, "Gemini")


# ── Local reading against a calibrated board ───────────────────────────────────
# One screenshot of the starting position teaches the local reader the board
# and pieces of the site the screenshots come from; see backend/local_reader.py.

LOCAL_READER = "local"
DEFAULT_CALIBRATION_FILE = os.path.join(os.path.dirname(__file__), "calibration", "board.npz")
LOCAL_NOT_CALIBRATED = (
    "The local reader is not calibrated yet. "
    "Upload a screenshot of the starting position to calibrate it."
)


def calibration_file() -> str:
    return os.environ.get("LOCAL_READER_CALIBRATION", "").strip() or DEFAULT_CALIBRATION_FILE


class LocalReaderStatus(BaseModel):
    calibrated: bool


class CalibrateRequest(BaseModel):
    image_base64: str = Field(..., description="Image bytes as base64, with or without a data: URL prefix")
    mime_type: str = Field(..., description="Image MIME type, e.g. image/png")


class CalibrateResponse(BaseModel):
    success: bool
    # The starting position as read back from the screenshot
    fen: Optional[str] = None
    seen_from_black: bool = False
    error: Optional[str] = None


@app.get("/api/local-reader", response_model=LocalReaderStatus)
def local_reader_status():
    return LocalReaderStatus(calibrated=os.path.isfile(calibration_file()))


@app.post("/api/local-reader/calibrate", response_model=CalibrateResponse)
def calibrate_local_reader(payload: CalibrateRequest):
    """Learns the board and pieces from a screenshot of the starting position,
    replacing any earlier calibration only when this one succeeds."""
    raw = decode_image(payload.image_base64, payload.mime_type)
    try:
        calibration, seen_from_black = local_reader.calibrate(raw)
    except local_reader.LocalReaderError as e:
        return CalibrateResponse(success=False, error=str(e))

    path = calibration_file()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    local_reader.save(calibration, path)
    return CalibrateResponse(success=True, fen=chess.STARTING_FEN, seen_from_black=seen_from_black)


def recognize_locally(raw: bytes) -> RecognizeImageResponse:
    calibration = local_reader.load(calibration_file())
    if calibration is None:
        return RecognizeImageResponse(success=False, model=LOCAL_READER, error=LOCAL_NOT_CALIBRATED)
    try:
        answer = local_reader.read_position(raw, calibration)
    except local_reader.LocalReaderError as e:
        return RecognizeImageResponse(success=False, model=LOCAL_READER, error=str(e))
    return recognized_position(answer, LOCAL_READER, "The local reader")


# ── PGN parsing for Chess960 ───────────────────────────────────────────────────
# The frontend parses ordinary games itself with chess.js, which knows nothing
# of Chess960. Those games, castling included, are parsed here.


class ParsePgnRequest(BaseModel):
    pgn: str = Field(..., max_length=200_000)


class ParsedMove(BaseModel):
    san: str
    uci: str
    color: str  # "w" or "b"
    before: str  # FEN of the position the move is played in


class ParsePgnResponse(BaseModel):
    success: bool
    headers: dict = {}
    moves: List[ParsedMove] = []
    # The start position and the position after every move, in Shredder-FEN
    # for Chess960 (castling as rook files, like Chess.com writes it).
    fens: List[str] = []
    chess960: bool = False
    error: Optional[str] = None


@app.post("/api/parse-pgn", response_model=ParsePgnResponse)
def parse_pgn(payload: ParsePgnRequest):
    """Replays a PGN with python-chess, which plays Chess960 castling."""
    game = chess.pgn.read_game(io.StringIO(payload.pgn))
    if game is None:
        return ParsePgnResponse(success=False, error="Failed to parse PGN: no game found")
    if game.errors:
        return ParsePgnResponse(success=False, error=f"Failed to parse PGN: {game.errors[0]}")

    board = game.board()
    fen_of = (lambda b: b.shredder_fen()) if board.chess960 else (lambda b: b.fen())
    fens = [fen_of(board)]
    moves = []
    for move in game.mainline_moves():
        before = fen_of(board)
        moves.append(
            ParsedMove(
                san=board.san(move),
                uci=move.uci(),
                color="w" if board.turn == chess.WHITE else "b",
                before=before,
            )
        )
        board.push(move)
        fens.append(fen_of(board))

    return ParsePgnResponse(
        success=True,
        headers=dict(game.headers),
        moves=moves,
        fens=fens,
        chess960=board.chess960,
    )
