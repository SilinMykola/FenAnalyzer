"""HTTP-level tests for the FastAPI endpoints in backend/main.py.

Stockfish is replaced by FakeEngine (see conftest.py) and Gemini by an httpx
MockTransport, so these tests need neither the engine nor the network.
"""

import json
import shutil

import chess
import chess.engine
import httpx
import pytest
from fastapi.testclient import TestClient

from backend import main
from conftest import line, pov

START_FEN = chess.STARTING_FEN
FOOLS_MATE = "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3"
STALEMATE = "7k/5Q2/6K1/8/8/8/8/8 b - - 0 1"

client = TestClient(main.app)


def analyze(fen=START_FEN, **params):
    return client.post("/api/analyze", json={"fen": fen, **params})


class TestHealth:
    def test_reports_the_engine_and_gemini_status(self, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")

        body = client.get("/api/health").json()

        assert body["status"] == "ok"
        assert body["engine_path"] == main.STOCKFISH_PATH
        assert isinstance(body["engine_available"], bool)
        assert body["gemini_configured"] is True

    @pytest.mark.parametrize("value", [None, "", "   "])
    def test_gemini_is_not_configured_without_a_real_key(self, monkeypatch, value):
        if value is not None:
            monkeypatch.setenv("GEMINI_API_KEY", value)

        assert client.get("/api/health").json()["gemini_configured"] is False

    def test_engine_is_unavailable_when_the_binary_is_missing(self, monkeypatch):
        monkeypatch.setattr(main, "STOCKFISH_PATH", "/nowhere/stockfish")

        assert client.get("/api/health").json()["engine_available"] is False


class TestAnalyzeValidation:
    def test_rejects_a_malformed_fen(self, fake_engine):
        engine = fake_engine()

        response = analyze("not a fen")

        assert response.status_code == 400
        assert response.json()["detail"].startswith("Invalid FEN string")
        assert engine.calls == []

    def test_rejects_an_impossible_position(self, fake_engine):
        engine = fake_engine()

        response = analyze("P3k3/8/8/8/8/8/8/4K3 w - - 0 1")

        assert response.status_code == 400
        assert "Impossible chess position" in response.json()["detail"]
        assert engine.calls == []

    @pytest.mark.parametrize(
        "params",
        [{"depth": 0}, {"depth": 31}, {"multipv": 0}, {"multipv": 6}],
    )
    def test_rejects_out_of_range_settings(self, params):
        assert analyze(**params).status_code == 422

    def test_requires_a_fen(self):
        assert client.post("/api/analyze", json={}).status_code == 422


class TestAnalyzeGameOver:
    def test_checkmate_is_answered_without_the_engine(self, fake_engine):
        engine = fake_engine(error=AssertionError("engine must not be called"))

        body = analyze(FOOLS_MATE).json()

        assert engine.launched == {}
        assert body["is_checkmate"] is True
        assert body["is_check"] is True
        assert body["verbal_verdict"] == "Checkmate"
        assert body["turn"] == "white"
        assert body["lines"] == []
        assert body["stats"]["depth"] == 0
        assert body["wdl"] is None

    def test_stalemate_is_a_draw(self, fake_engine):
        fake_engine(error=AssertionError("engine must not be called"))

        body = analyze(STALEMATE).json()

        assert body["is_stalemate"] is True
        assert body["verbal_verdict"] == "Game drawn"
        assert body["turn"] == "black"

    def test_material_is_still_counted(self, fake_engine):
        fake_engine()

        assert analyze(STALEMATE).json()["material"] == {"white": 9, "black": 0, "diff": 9}


class TestAnalyzeWithEngine:
    def test_asks_the_engine_for_the_requested_depth_and_lines(self, fake_engine):
        board = chess.Board()
        engine = fake_engine([line(board, ["e4"], pov(cp=30))])

        analyze("  " + START_FEN + "  ", depth=12, multipv=2)

        assert engine.launched["path"] == main.STOCKFISH_PATH
        assert engine.calls == [{"fen": START_FEN, "depth": 12, "multipv": 2}]
        assert engine.configured == {"UCI_ShowWDL": True}

    def test_uses_default_depth_and_lines(self, fake_engine):
        engine = fake_engine([])

        analyze()

        assert engine.calls[0]["depth"] == 20
        assert engine.calls[0]["multipv"] == 3

    def test_builds_one_entry_per_engine_line(self, fake_engine):
        board = chess.Board()
        fake_engine(
            [
                line(board, ["e4", "e5", "Nf3"], pov(cp=35)),
                line(board, ["d4", "d5"], pov(cp=-20)),
            ]
        )

        body = analyze().json()

        first, second = body["lines"]
        assert first == {
            "rank": 1,
            "move_uci": "e2e4",
            "move_san": "e4",
            "score": "+0.35",
            "score_cp": 35,
            "mate": None,
            "pv_san": ["e4", "e5", "Nf3"],
            "pv_uci": ["e2e4", "e7e5", "g1f3"],
            "explanation": "Pawn moves to e4",
        }
        assert (second["rank"], second["move_san"], second["score"], second["score_cp"]) == (
            2,
            "d4",
            "-0.20",
            -20,
        )

    def test_describes_the_position(self, fake_engine):
        board = chess.Board()
        fake_engine([line(board, ["e4"], pov(cp=250))])

        body = analyze().json()

        assert body["fen"] == START_FEN
        assert body["turn"] == "white"
        assert body["is_check"] is False
        assert body["verbal_verdict"] == "Clear advantage for White"
        assert body["material"] == {"white": 39, "black": 39, "diff": 0}

    def test_shows_scores_from_whites_side_when_black_is_to_move(self, fake_engine):
        fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"
        board = chess.Board(fen)
        # Stockfish reports +0.50 for the side to move, which is Black.
        fake_engine([line(board, ["c5"], pov(cp=50, turn=chess.BLACK))])

        body = analyze(fen).json()

        assert body["turn"] == "black"
        assert body["lines"][0]["score"] == "-0.50"
        assert body["lines"][0]["score_cp"] == -50

    def test_limits_the_variation_to_eight_moves(self, fake_engine):
        board = chess.Board()
        moves = ["Nf3", "Nf6", "Ng1", "Ng8"] * 3
        fake_engine([line(board, moves, pov(cp=0))])

        body = analyze().json()

        assert body["lines"][0]["pv_san"] == moves[:8]
        assert len(body["lines"][0]["pv_uci"]) == 8

    def test_stops_the_variation_at_an_illegal_move(self, fake_engine):
        board = chess.Board()
        entry = line(board, ["e4", "e5"], pov(cp=30))
        entry["pv"].append(chess.Move.from_uci("a3a4"))  # no piece stands on a3
        fake_engine([entry])

        body = analyze().json()

        assert body["lines"][0]["pv_san"] == ["e4", "e5"]

    def test_skips_lines_without_moves(self, fake_engine):
        board = chess.Board()
        fake_engine([line(board, ["e4"], pov(cp=30)), {"score": pov(cp=0), "pv": []}])

        assert len(analyze().json()["lines"]) == 1

    def test_accepts_a_single_info_dict(self, fake_engine):
        # With multipv=1 python-chess may hand back one dict instead of a list.
        board = chess.Board()
        fake_engine(line(board, ["e4"], pov(cp=30)))

        assert analyze(multipv=1).json()["lines"][0]["move_san"] == "e4"

    def test_reports_mate_in_the_verdict(self, fake_engine):
        fen = "6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1"
        board = chess.Board(fen)
        fake_engine([line(board, ["Ra8#"], pov(mate=1))])

        body = analyze(fen).json()

        assert body["verbal_verdict"] == "White has a forced checkmate in 1 move"
        assert body["lines"][0]["explanation"] == "Rook moves to a8 & delivers check"

    @pytest.mark.parametrize("turn, mate, expected", [("w", 3, 3), ("b", 3, -3), ("b", -2, 2)])
    def test_counts_the_moves_to_mate_from_whites_side(self, fake_engine, turn, mate, expected):
        fen = f"6k1/5ppp/8/8/8/8/5PPP/R5K1 {turn} - - 0 1"
        board = chess.Board(fen)
        # Stockfish counts for the side to move: negative when it is being mated.
        fake_engine([line(board, ["h3" if turn == "w" else "h6"], pov(mate=mate, turn=board.turn))])

        assert analyze(fen).json()["lines"][0]["mate"] == expected

    def test_converts_win_draw_loss_to_percentages(self, fake_engine):
        board = chess.Board()
        wdl = chess.engine.PovWdl(chess.engine.Wdl(125, 800, 75), chess.WHITE)
        fake_engine([line(board, ["e4"], pov(cp=30), wdl=wdl)])

        assert analyze().json()["wdl"] == {"win_pct": 12.5, "draw_pct": 80.0, "loss_pct": 7.5}

    def test_wdl_is_shown_from_whites_side(self, fake_engine):
        fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"
        board = chess.Board(fen)
        # 60% wins for Black, the side to move.
        wdl = chess.engine.PovWdl(chess.engine.Wdl(600, 300, 100), chess.BLACK)
        fake_engine([line(board, ["c5"], pov(cp=30, turn=chess.BLACK), wdl=wdl)])

        assert analyze(fen).json()["wdl"] == {"win_pct": 10.0, "draw_pct": 30.0, "loss_pct": 60.0}

    def test_leaves_out_an_empty_wdl(self, fake_engine):
        board = chess.Board()
        wdl = chess.engine.PovWdl(chess.engine.Wdl(0, 0, 0), chess.WHITE)
        fake_engine([line(board, ["e4"], pov(cp=30), wdl=wdl)])

        assert analyze().json()["wdl"] is None

    def test_reports_engine_statistics(self, fake_engine):
        board = chess.Board()
        fake_engine(
            [line(board, ["e4"], pov(cp=30), depth=22, nodes=1_500_000, nps=3_000_000, time=0.51234)]
        )

        stats = analyze(depth=22).json()["stats"]

        assert stats == {"depth": 22, "nodes": 1_500_000, "nps": 3_000_000, "time_seconds": 0.512}

    def test_falls_back_to_the_requested_depth(self, fake_engine):
        board = chess.Board()
        fake_engine([line(board, ["e4"], pov(cp=30))])

        stats = analyze(depth=9).json()["stats"]

        assert stats == {"depth": 9, "nodes": None, "nps": None, "time_seconds": None}

    def test_no_lines_means_no_verdict(self, fake_engine):
        fake_engine([])

        body = analyze().json()

        assert body["lines"] == []
        assert body["verbal_verdict"] == "Position analysis unavailable"

    def test_works_with_an_engine_that_has_no_wdl_option(self, fake_engine):
        board = chess.Board()
        fake_engine([line(board, ["e4"], pov(cp=30))], configure_error=chess.engine.EngineError("no"))

        assert analyze().status_code == 200


class TestAnalyzeEngineFailures:
    def test_missing_binary(self, fake_engine):
        fake_engine(launch_error=FileNotFoundError())

        response = analyze()

        assert response.status_code == 500
        assert "Stockfish binary not found" in response.json()["detail"]

    def test_engine_crash(self, fake_engine):
        fake_engine(error=chess.engine.EngineTerminatedError("engine died"))

        response = analyze()

        assert response.status_code == 500
        assert response.json()["detail"] == "Engine analysis failed: engine died"


# ── Gemini commentary ──────────────────────────────────────────────────────────

COMMENTARY_REQUEST = {
    "fen": START_FEN,
    "turn": "white",
    "score": "+0.30",
    "best_move_san": "e4",
    "explanation": "Pawn moves to e4",
    "verbal_verdict": "Even position",
}


def gemini_reply(text="Take the centre."):
    return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": text}]}}]})


def ask(**overrides):
    return client.post("/api/ai-commentary", json={**COMMENTARY_REQUEST, **overrides}).json()


class TestAiCommentary:
    def test_needs_an_api_key(self, gemini):
        body = ask()

        assert body["success"] is False
        assert "Gemini API Key is not configured" in body["error"]
        assert gemini.requests == []

    def test_a_blank_key_counts_as_missing(self, gemini):
        assert ask(custom_api_key="   ")["success"] is False
        assert gemini.requests == []

    def test_returns_the_commentary(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "server-key")
        gemini.reply(gemini_reply("  Take the centre.  "))

        body = ask()

        assert body == {
            "success": True,
            "commentary": "Take the centre.",
            "model": "gemini-3.8-flash",
            "error": None,
            "retry_after_seconds": None,
        }

    def test_sends_the_position_in_the_prompt(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "server-key")
        gemini.reply(gemini_reply())

        ask()

        sent = json.loads(gemini.requests[0].content)
        prompt = sent["contents"][0]["parts"][0]["text"]
        assert START_FEN in prompt
        assert "Turn to move: White" in prompt
        assert "+0.30 (Even position)" in prompt
        assert "Recommended Move: e4 (Pawn moves to e4)" in prompt
        # Thinking models spend part of the limit before answering, so it is generous.
        assert sent["generationConfig"] == {"temperature": 0.4, "maxOutputTokens": 8192}
        assert "no greeting, no headings, no Markdown" in prompt

    def test_fills_in_missing_details(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "server-key")
        gemini.reply(gemini_reply())

        ask(explanation=None, verbal_verdict=None)

        prompt = json.loads(gemini.requests[0].content)["contents"][0]["parts"][0]["text"]
        assert "+0.30 (N/A)" in prompt
        assert "e4 (Positional move)" in prompt

    def test_the_users_key_wins_over_the_servers(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "server-key")
        gemini.reply(gemini_reply())

        ask(custom_api_key=" user-key ")

        assert gemini.requests[0].url.params["key"] == "user-key"

    def test_uses_the_model_from_the_environment(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        monkeypatch.setenv("GEMINI_MODEL", " gemini-test ")
        gemini.reply(gemini_reply())

        body = ask()

        assert gemini.requests[0].url.path == "/v1beta/models/gemini-test:generateContent"
        assert body["model"] == "gemini-test"

    def test_joins_an_answer_sent_in_several_parts(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        parts = [
            {"text": "Planning the reply...", "thought": True},
            {"text": "At first glance, Black is "},
            {"text": "under pressure on the queenside."},
        ]
        gemini.reply(httpx.Response(200, json={"candidates": [{"content": {"parts": parts}}]}))

        body = ask()

        assert body["commentary"] == "At first glance, Black is under pressure on the queenside."

    def test_says_so_when_the_answer_was_cut_off(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        gemini.reply(
            httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {"parts": [{"text": "At first glance, Black is"}]},
                            "finishReason": "MAX_TOKENS",
                        }
                    ]
                },
            )
        )

        body = ask()

        assert body["success"] is True
        assert body["commentary"].startswith("At first glance, Black is …")
        assert "answer was cut off" in body["commentary"]

    def test_reports_an_answer_cut_off_before_its_first_word(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        gemini.reply(
            httpx.Response(
                200,
                json={"candidates": [{"content": {"parts": []}, "finishReason": "MAX_TOKENS"}]},
            )
        )

        body = ask()

        assert body["success"] is False
        assert "cut off at its length limit before it wrote anything" in body["error"]

    def test_no_candidates(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        gemini.reply(httpx.Response(200, json={"candidates": []}))

        body = ask()

        assert body["success"] is False
        assert body["error"] == "Gemini returned no commentary for this position."

    @pytest.mark.parametrize("status", [429, 503])
    def test_retries_a_busy_server_with_growing_pauses(self, gemini, monkeypatch, status):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        busy = httpx.Response(status, json={"error": {"message": "busy"}})
        gemini.reply(busy, busy, gemini_reply("Finally."))

        body = ask()

        assert body["success"] is True
        assert body["commentary"] == "Finally."
        assert len(gemini.requests) == 3
        assert gemini.sleeps == [2, 4]

    def test_gives_up_after_three_attempts(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        gemini.reply(*[httpx.Response(503, text="overloaded") for _ in range(3)])

        body = ask()

        assert body["success"] is False
        assert "temporarily overloaded" in body["error"]
        assert "(Tried 3 times.)" in body["error"]
        assert "choose another model" in body["error"]
        assert body["retry_after_seconds"] == 30
        assert len(gemini.requests) == 3

    def test_passes_on_what_gemini_said_about_an_overload(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        busy = httpx.Response(503, json={"error": {"message": "The model is overloaded."}})
        gemini.reply(busy, busy, busy)

        body = ask()

        assert body["error"].endswith("Gemini said: The model is overloaded.")

    def test_tells_a_used_up_quota_from_an_overload(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        quota = httpx.Response(429, json={"error": {"message": "You exceeded your current quota."}})
        gemini.reply(quota, quota, quota)

        body = ask()

        assert body["success"] is False
        assert "overloaded" not in body["error"]
        assert "quota for this model is used up" in body["error"]
        assert "(Tried 3 times.)" in body["error"]
        assert body["error"].endswith("Gemini said: You exceeded your current quota.")
        # Gemini named no wait, so the default pause applies.
        assert body["retry_after_seconds"] == 60
        assert len(gemini.requests) == 3

    def test_does_not_retry_when_gemini_names_its_own_wait(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        message = (
            "You exceeded your current quota. * Quota exceeded for metric: "
            "generate_content_free_tier_requests, limit: 20, model: gemini-3.8-flash "
            "Please retry in 12h21m44.740443784s."
        )
        gemini.reply(httpx.Response(429, json={"error": {"message": message}}))

        body = ask()

        assert len(gemini.requests) == 1
        assert gemini.sleeps == []
        assert "(Tried 1 time.)" in body["error"]
        assert body["retry_after_seconds"] == 12 * 3600 + 21 * 60 + 45

    def test_takes_the_wait_from_gemini_retry_info(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        gemini.reply(
            httpx.Response(
                429,
                json={
                    "error": {
                        "message": "Resource has been exhausted.",
                        "details": [
                            {"@type": "type.googleapis.com/google.rpc.QuotaFailure"},
                            {"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "44s"},
                        ],
                    }
                },
            )
        )

        body = ask()

        assert body["retry_after_seconds"] == 44
        assert len(gemini.requests) == 1

    def test_asks_the_chosen_model(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        monkeypatch.setenv("GEMINI_MODEL", "gemini-server-default")
        gemini.reply(gemini_reply())

        body = ask(model="gemini-2.5-flash-lite")

        assert gemini.requests[0].url.path == "/v1beta/models/gemini-2.5-flash-lite:generateContent"
        assert body["model"] == "gemini-2.5-flash-lite"

    @pytest.mark.parametrize("model", ["../evil", "gemini?key=x", "Gemini Pro", "a/b"])
    def test_refuses_a_model_name_that_is_not_plain(self, gemini, monkeypatch, model):
        monkeypatch.setenv("GEMINI_API_KEY", "key")

        response = client.post("/api/ai-commentary", json={**COMMENTARY_REQUEST, "model": model})

        assert response.status_code == 422
        assert gemini.requests == []

    def test_does_not_retry_other_errors(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        gemini.reply(httpx.Response(400, json={"error": {"message": "API key not valid"}}))

        body = ask()

        assert body["error"] == "Gemini API error (400): API key not valid"
        assert len(gemini.requests) == 1
        assert gemini.sleeps == []

    def test_reports_a_non_json_error_body_as_text(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        gemini.reply(httpx.Response(500, text="<html>Internal error</html>"))

        assert ask()["error"] == "Gemini API error (500): <html>Internal error</html>"

    def test_reports_a_network_failure(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        gemini.reply(httpx.ConnectError("connection refused"))

        body = ask()

        assert body["success"] is False
        assert body["error"] == (
            "Could not reach the Gemini API (connection refused). Check the internet connection."
        )

    # httpx network errors and timeouts often carry no message at all, which
    # used to produce the bare "Failed to contact Gemini API:".
    def test_explains_a_timeout(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        gemini.reply(httpx.ReadTimeout(""))

        body = ask()

        assert body["error"] == (
            "Gemini did not answer within 60 seconds. It may be busy; please try again."
        )

    def test_explains_a_network_failure_without_a_message(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        gemini.reply(httpx.ConnectError(""))

        body = ask()

        assert body["error"] == (
            "Could not reach the Gemini API (ConnectError). Check the internet connection."
        )

    def test_names_an_unexpected_error_that_has_no_message(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        gemini.reply(RuntimeError())

        assert ask()["error"] == "Failed to contact Gemini API: RuntimeError"


# ── Real engine ────────────────────────────────────────────────────────────────


@pytest.mark.skipif(
    not (shutil.which(main.STOCKFISH_PATH) or main.os.path.isfile(main.STOCKFISH_PATH)),
    reason="Stockfish is not installed",
)
def test_real_stockfish_analyzes_the_starting_position():
    body = analyze(depth=6, multipv=2).json()

    assert len(body["lines"]) == 2
    legal = {move.uci() for move in chess.Board().legal_moves}
    assert {entry["move_uci"] for entry in body["lines"]} <= legal
    assert body["stats"]["depth"] >= 6


class TestCors:
    """The browser normally reaches the API through the Vite proxy (same
    origin), but a page on any local port may call it directly. The frontend
    port is set only in frontend/vite.config.js, so the backend must not
    depend on it."""

    @staticmethod
    def allowed_origin(origin):
        response = client.get("/api/health", headers={"Origin": origin})
        return response.headers.get("access-control-allow-origin")

    @pytest.mark.parametrize(
        "origin",
        ["http://localhost:5180", "http://127.0.0.1:5180", "http://localhost:3000", "http://localhost:4321"],
    )
    def test_allows_a_page_on_any_local_port(self, origin):
        assert self.allowed_origin(origin) == origin

    @pytest.mark.parametrize(
        "origin",
        ["https://evil.example", "http://localhost.evil.example:5180", "http://192.168.1.10:5180"],
    )
    def test_refuses_other_sites(self, origin):
        assert self.allowed_origin(origin) is None


class TestGeminiModels:
    def models_reply(self, *entries):
        return httpx.Response(200, json={"models": list(entries)})

    def model(self, name, methods=("generateContent",)):
        return {"name": f"models/{name}", "supportedGenerationMethods": list(methods)}

    def test_needs_an_api_key(self, gemini):
        body = client.post("/api/gemini-models", json={}).json()

        assert body["success"] is False
        assert body["default_model"] == "gemini-3.8-flash"
        assert gemini.requests == []

    def test_lists_the_models_that_can_write_text(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        gemini.reply(
            self.models_reply(
                self.model("gemini-3.8-flash"),
                self.model("gemini-2.5-flash-lite"),
                self.model("gemini-embedding-001", ["embedContent"]),
                self.model("gemini-2.5-flash-preview-tts"),
                self.model("gemini-2.5-flash-image"),
                self.model("gemma-3-27b-it"),
            )
        )

        body = client.post("/api/gemini-models", json={"custom_api_key": "user-key"}).json()

        assert body == {
            "success": True,
            "models": ["gemini-2.5-flash-lite", "gemini-3.8-flash"],
            "default_model": "gemini-3.8-flash",
            "error": None,
        }
        assert gemini.requests[0].url.path == "/v1beta/models"
        assert gemini.requests[0].url.params["key"] == "user-key"

    def test_reports_the_server_default_model(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        monkeypatch.setenv("GEMINI_MODEL", "gemini-test")
        gemini.reply(self.models_reply())

        assert client.post("/api/gemini-models", json={}).json()["default_model"] == "gemini-test"

    def test_reports_an_error_from_gemini(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        gemini.reply(httpx.Response(400, json={"error": {"message": "API key not valid"}}))

        body = client.post("/api/gemini-models", json={}).json()

        assert body["success"] is False
        assert body["error"] == "Gemini API error (400): API key not valid"

    def test_reports_a_network_failure(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        gemini.reply(httpx.ConnectError("no route"))

        body = client.post("/api/gemini-models", json={}).json()

        assert body["success"] is False
        assert "Could not reach the Gemini API (no route)" in body["error"]


class TestRetryDelay:
    @pytest.mark.parametrize(
        "text, seconds",
        [
            ("44s", 44),
            ("1m2.5s", 62.5),
            ("12h21m44.5s", 12 * 3600 + 21 * 60 + 44.5),
            ("500ms", 0.5),
            ("", None),
            ("soon", None),
            ("44", None),
        ],
    )
    def test_parse_duration(self, text, seconds):
        assert main.parse_duration(text) == seconds

    def test_reads_the_delay_from_the_message(self):
        err = {"error": {"message": "Quota exceeded. Please retry in 41.2s."}}
        assert main.gemini_retry_delay(err) == 41.2

    def test_prefers_retry_info_over_the_message(self):
        err = {
            "error": {
                "message": "Please retry in 41s.",
                "details": [{"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "40s"}],
            }
        }
        assert main.gemini_retry_delay(err) == 40

    def test_no_delay_when_gemini_does_not_say(self):
        assert main.gemini_retry_delay({"error": {"message": "overloaded"}}) is None
        assert main.gemini_retry_delay({}) is None


class TestCommentaryLanguage:
    def prompt_for(self, gemini, monkeypatch, **overrides):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        gemini.reply(gemini_reply())
        ask(**overrides)
        return json.loads(gemini.requests[0].content)["contents"][0]["parts"][0]["text"]

    @pytest.mark.parametrize(
        "code, name", [("en", "English"), ("de", "German"), ("ru", "Russian"), ("uk", "Ukrainian")]
    )
    def test_asks_for_the_answer_in_the_chosen_language(self, gemini, monkeypatch, code, name):
        prompt = self.prompt_for(gemini, monkeypatch, language=code)

        assert f"Write the whole answer in {name}" in prompt

    def test_asks_for_the_why_answer_in_the_chosen_language_too(self, gemini, monkeypatch):
        prompt = self.prompt_for(gemini, monkeypatch, language="uk", focus="evaluation")

        assert "Write the whole answer in Ukrainian" in prompt

    def test_keeps_moves_in_standard_notation(self, gemini, monkeypatch):
        prompt = self.prompt_for(gemini, monkeypatch, language="ru")

        assert "standard algebraic notation" in prompt

    def test_answers_in_english_when_no_language_is_given(self, gemini, monkeypatch):
        assert "Write the whole answer in English" in self.prompt_for(gemini, monkeypatch)

    def test_refuses_a_language_it_does_not_offer(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")

        response = client.post("/api/ai-commentary", json={**COMMENTARY_REQUEST, "language": "fr"})

        assert response.status_code == 422
        assert gemini.requests == []


class TestExplainEvaluation:
    # A position like the user's: material is level, yet Stockfish gives Black -3.14.
    FEN = "q7/1P1K3B/P2P4/2PpP1P1/2p1nPpN/p2p1p2/1p1b1Q2/1k6 b - - 0 1"
    REQUEST = {
        "fen": FEN,
        "turn": "black",
        "score": "-3.14",
        "best_move_san": "Qc7",
        "verbal_verdict": "Clear advantage for Black",
        "focus": "evaluation",
        "lines": [
            {"score": "-3.14", "pv_san": ["Qc7", "Bc3", "g5"]},
            {"score": "-1.97", "pv_san": ["Qd7", "Bc3"]},
        ],
    }

    def prompt_for(self, gemini, monkeypatch, **overrides):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        gemini.reply(gemini_reply("Black's queen and passed pawns decide."))
        body = client.post("/api/ai-commentary", json={**self.REQUEST, **overrides}).json()
        prompt = json.loads(gemini.requests[0].content)["contents"][0]["parts"][0]["text"]
        return body, prompt

    def test_asks_why_the_position_is_rated_so(self, gemini, monkeypatch):
        body, prompt = self.prompt_for(gemini, monkeypatch)

        assert body["success"] is True
        assert body["commentary"] == "Black's queen and passed pawns decide."
        assert "Stockfish rates this position at -3.14" in prompt
        assert "WHY the position deserves this evaluation" in prompt
        # Not the question about the best move.
        assert "is the strongest move" not in prompt

    def test_sends_the_engine_lines_as_evidence(self, gemini, monkeypatch):
        _, prompt = self.prompt_for(gemini, monkeypatch)

        assert "  1. -3.14: Qc7 Bc3 g5" in prompt
        assert "  2. -1.97: Qd7 Bc3" in prompt
        assert "Do not invent moves" in prompt

    def test_counts_the_material_itself(self, gemini, monkeypatch):
        _, prompt = self.prompt_for(gemini, monkeypatch)

        board = chess.Board(self.FEN)
        material = main.calculate_material(board)
        assert f"Material: White {material.white} points, Black {material.black} points" in prompt

    def test_copes_with_a_fen_it_cannot_read(self, gemini, monkeypatch):
        _, prompt = self.prompt_for(gemini, monkeypatch, fen="not a fen")

        assert "Material: unknown" in prompt

    def test_copes_without_engine_lines(self, gemini, monkeypatch):
        _, prompt = self.prompt_for(gemini, monkeypatch, lines=[])

        assert "(none given)" in prompt

    def test_asks_about_the_move_by_default(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        gemini.reply(gemini_reply())

        ask()

        prompt = json.loads(gemini.requests[0].content)["contents"][0]["parts"][0]["text"]
        assert "Clearly explain WHY e4 is the strongest move" in prompt

    def test_refuses_an_unknown_focus(self, gemini, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "key")

        response = client.post("/api/ai-commentary", json={**COMMENTARY_REQUEST, "focus": "vibes"})

        assert response.status_code == 422
        assert gemini.requests == []


# A Chess960 game from the user's start position in which both sides castle.
CHESS960_START = "rbkrnqbn/pppppppp/8/8/8/8/PPPPPPPP/RBKRNQBN w DAda - 0 1"
CHESS960_PGN = f"""[Event "Chess960"]
[White "Kolanimir"]
[Black "Lucien093"]
[Result "*"]
[Variant "Chess960"]
[SetUp "1"]
[FEN "{CHESS960_START}"]

1. Nf3 Nf6 2. Re1 Re8 3. c3 c6 4. Bxh7 Bxh2 5. O-O-O O-O-O *"""


def parse(pgn):
    return client.post("/api/parse-pgn", json={"pgn": pgn}).json()



class TestCompareLines:
    # 1. e4 d5: taking on d5 wins a pawn, pushing past it does not.
    FEN = "rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"
    REQUEST = {
        "fen": FEN,
        "turn": "white",
        "score": "+0.40",
        "best_move_san": "exd5",
        "focus": "compare",
        "compare_rank": 2,
        "lines": [
            {"score": "+0.40", "pv_san": ["exd5", "Qxd5"]},
            {"score": "-0.10", "pv_san": ["e5", "c5"]},
            {"score": "-0.30", "pv_san": ["Nc3", "dxe4"]},
        ],
    }

    def prompt_for(self, gemini, monkeypatch, **overrides):
        monkeypatch.setenv("GEMINI_API_KEY", "key")
        gemini.reply(gemini_reply("exd5 wins the pawn back at once."))
        body = client.post("/api/ai-commentary", json={**self.REQUEST, **overrides}).json()
        prompt = json.loads(gemini.requests[0].content)["contents"][0]["parts"][0]["text"]
        return body, prompt

    def test_asks_why_the_first_line_is_better_than_the_chosen_one(self, gemini, monkeypatch):
        body, prompt = self.prompt_for(gemini, monkeypatch)

        assert body["success"] is True
        assert body["commentary"] == "exd5 wins the pawn back at once."
        assert "Stockfish prefers line 1 to line 2" in prompt
        assert "- Line 1 (+0.40): exd5 Qxd5" in prompt
        assert "- Line 2 (-0.10): e5 c5" in prompt
        # Only the two lines compared go along.
        assert "Nc3" not in prompt
        assert "is the strongest move" not in prompt
        assert "WHY the position deserves this evaluation" not in prompt

    def test_compares_with_any_line_it_names(self, gemini, monkeypatch):
        _, prompt = self.prompt_for(gemini, monkeypatch, compare_rank=3)

        assert "Stockfish prefers line 1 to line 3" in prompt
        assert "- Line 3 (-0.30): Nc3 dxe4" in prompt
        assert "e5 c5" not in prompt

    def test_works_out_the_material_at_the_end_of_each_line(self, gemini, monkeypatch):
        _, prompt = self.prompt_for(gemini, monkeypatch)

        assert "Material now: White 39 points, Black 39 points" in prompt
        # exd5 Qxd5 trades a pawn each; e5 c5 takes nothing.
        assert "- Line 1 (+0.40): exd5 Qxd5\n  Material at its end: White 38 points, Black 38 points" in prompt
        assert "- Line 2 (-0.10): e5 c5\n  Material at its end: White 39 points, Black 39 points" in prompt

    def test_copes_with_moves_that_do_not_play(self, gemini, monkeypatch):
        lines = [{"score": "+0.40", "pv_san": ["exd5"]}, {"score": "-0.10", "pv_san": ["Ke7"]}]
        _, prompt = self.prompt_for(gemini, monkeypatch, lines=lines)

        assert "Material at its end: unknown" in prompt

    def test_answers_in_the_chosen_language(self, gemini, monkeypatch):
        _, prompt = self.prompt_for(gemini, monkeypatch, language="de")

        assert "Write the whole answer in German" in prompt

    def test_says_which_way_is_better_for_the_side_to_move(self, gemini, monkeypatch):
        _, prompt = self.prompt_for(gemini, monkeypatch, turn="black")

        assert "a higher one is better for White, a lower one for Black" in prompt
        assert "Black is to move, so line 1 is the better one for Black" in prompt

    @pytest.mark.parametrize("castling", ["GBgb", "KQkq"])
    def test_plays_chess960_castling_in_a_line(self, gemini, monkeypatch, castling):
        fen = f"nrk3rb/pppppppp/8/8/8/8/PPPPPPPP/NRK3RB w {castling} - 0 1"
        lines = [{"score": "+0.30", "pv_san": ["O-O", "d5"]}, {"score": "+0.10", "pv_san": ["d4", "O-O"]}]

        _, prompt = self.prompt_for(gemini, monkeypatch, fen=fen, lines=lines)

        assert "unknown" not in prompt
        # Pawns 8, rooks 10, a knight and a bishop 6: no piece is taken.
        assert prompt.count("Material at its end: White 24 points, Black 24 points") == 2

    @pytest.mark.parametrize("overrides", [{"compare_rank": None}, {"compare_rank": 4}, {"compare_rank": 1}])
    def test_refuses_a_comparison_without_a_line_to_compare(self, gemini, monkeypatch, overrides):
        monkeypatch.setenv("GEMINI_API_KEY", "key")

        response = client.post("/api/ai-commentary", json={**self.REQUEST, **overrides})

        assert response.status_code == 422
        assert gemini.requests == []

    @pytest.mark.parametrize("overrides", [{"compare_rank": None}, {"compare_rank": 4}])
    def test_does_not_send_the_api_key_back_in_a_refusal(self, gemini, overrides):
        response = client.post(
            "/api/ai-commentary",
            json={**self.REQUEST, **overrides, "custom_api_key": "user-secret-key"},
        )

        assert response.status_code == 422
        assert "user-secret-key" not in response.text

class TestParsePgn:
    def test_replays_a_chess960_game_with_castling(self):
        body = parse(CHESS960_PGN)

        assert body["success"] is True
        assert body["chess960"] is True
        assert [m["san"] for m in body["moves"]][-2:] == ["O-O-O", "O-O-O"]
        assert len(body["moves"]) == 10
        assert len(body["fens"]) == 11
        assert body["fens"][0] == CHESS960_START
        assert body["headers"]["White"] == "Kolanimir"

    def test_writes_castling_rights_as_rook_files_like_chess_com(self):
        body = parse(CHESS960_PGN)

        assert body["fens"][0].split()[2] == "DAda"
        # Re1 and Re8 moved the d-file rooks, so only the a-file rights are
        # left before both sides castle long.
        assert body["fens"][8].split()[2] == "Aa"
        # Castled: the rights are gone.
        assert body["fens"][-1].split()[2] == "-"

    def test_describes_each_move_for_the_move_list(self):
        first, second = parse(CHESS960_PGN)["moves"][:2]

        assert first == {"san": "Nf3", "uci": "e1f3", "color": "w", "before": CHESS960_START}
        assert second["color"] == "b"
        assert second["before"] == parse(CHESS960_PGN)["fens"][1]

    def test_the_positions_follow_the_moves(self):
        body = parse(CHESS960_PGN)

        board = chess.Board(CHESS960_START, chess960=True)
        for move, fen in zip(body["moves"], body["fens"][1:]):
            board.push_uci(move["uci"])
            assert board.shredder_fen() == fen

    def test_parses_an_ordinary_game_too(self):
        body = parse("1. e4 e5 2. Nf3 *")

        assert body["success"] is True
        assert body["chess960"] is False
        assert body["fens"][-1] == "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2"

    def test_reports_an_illegal_move(self):
        body = parse(CHESS960_PGN.replace("5. O-O-O O-O-O", "5. O-O O-O"))

        assert body["success"] is False
        assert body["error"].startswith("Failed to parse PGN:")
        assert "O-O" in body["error"]

    def test_reports_text_without_a_game(self):
        body = parse("")

        assert body["success"] is False
        assert body["error"] == "Failed to parse PGN: no game found"


class TestAnalyzeChess960:
    def fen_after_castling(self):
        return parse(CHESS960_PGN)["fens"][-1]

    def test_reads_rook_file_castling_as_chess960(self, fake_engine):
        engine = fake_engine([])
        before_castling = parse(CHESS960_PGN)["fens"][8]

        response = analyze(before_castling)

        assert response.status_code == 200
        assert engine.boards[0].chess960 is True
        # The castling rights survived; a standard board would have dropped them.
        assert engine.boards[0].has_castling_rights(chess.WHITE)

    def test_takes_the_chess960_flag_for_a_fen_without_rights(self, fake_engine):
        engine = fake_engine([])

        analyze(self.fen_after_castling(), chess960=True)

        assert engine.boards[0].chess960 is True

    def test_reads_an_ordinary_fen_as_standard_chess(self, fake_engine):
        engine = fake_engine([])

        analyze()

        assert engine.boards[0].chess960 is False


@pytest.mark.skipif(
    not (shutil.which(main.STOCKFISH_PATH) or main.os.path.isfile(main.STOCKFISH_PATH)),
    reason="Stockfish is not installed",
)
def test_real_stockfish_analyzes_a_chess960_position_before_castling():
    fen = parse(CHESS960_PGN)["fens"][8]

    body = analyze(fen, depth=8, multipv=3).json()

    board = chess.Board(fen, chess960=True)
    legal = {move.uci() for move in board.legal_moves}
    assert body["lines"]
    assert {entry["move_uci"] for entry in body["lines"]} <= legal
