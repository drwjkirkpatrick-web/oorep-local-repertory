"""Regression tests for the delayed independent security review."""
from __future__ import annotations

import csv
import hashlib
import sqlite3

import pytest

from oorep.export_research_formats import ExportResearchFormats
from oorep.mobile_api import OOREPApp
from oorep.personality_engine_bridge import PersonalityEngineBridge
from oorep.repertory_synthesis import RepertorySynthesis
from oorep.security_manager import SecurityManager
from oorep.voice_to_text_audio_import import VoiceToTextAudioImport


class _PatientSystem:
    def get_patient_timeline(self, pseudonym):
        return [{"pseudonym": pseudonym, "note": "synthetic"}]


class TestScopedMobileAccess:
    def test_scoped_token_allows_only_its_patient(self):
        app = OOREPApp(
            patient_system=_PatientSystem(),
            patient_tokens={"PT-A": ["alpha-token"], "PT-B": ["beta-token"]},
        )
        assert app.get_patient("PT-A", authorization="Bearer alpha-token")["status"] == "ok"
        denied = app.get_patient("PT-B", authorization="Bearer alpha-token")
        assert denied["status"] == "error"
        assert denied["code"] == 403
        assert "timeline" not in denied

    def test_shared_admin_token_is_not_a_patient_authorization(self):
        app = OOREPApp(patient_system=_PatientSystem(), api_token="shared-token")
        result = app.get_patient("PT-A", authorization="Bearer shared-token")
        assert result["status"] == "error"
        assert result["code"] == 503


class TestHashedPythonSessions:
    def test_database_contains_hash_not_bearer_token(self, tmp_path):
        manager = SecurityManager(data_dir=str(tmp_path), db_path=str(tmp_path / "security.db"))
        token = manager.create_session(user_id="practitioner")
        with sqlite3.connect(tmp_path / "security.db") as connection:
            rows = connection.execute("SELECT token, hash_version FROM security_sessions").fetchall()
        assert len(rows) == 1
        assert rows[0] == (hashlib.sha256(token.encode()).hexdigest(), 1)
        assert token not in {row[0] for row in rows}
        assert SecurityManager(data_dir=str(tmp_path), db_path=str(tmp_path / "security.db")).validate_session(token)

    def test_legacy_plaintext_sessions_are_invalidated(self, tmp_path):
        db_path = tmp_path / "security.db"
        with sqlite3.connect(db_path) as connection:
            connection.execute("CREATE TABLE security_sessions (token TEXT PRIMARY KEY, user_id TEXT, created_at REAL, expires_at REAL, metadata TEXT)")
            connection.execute("INSERT INTO security_sessions VALUES (?, ?, ?, ?, ?)", ("legacy-token", "p", 0, 9999999999, "{}"))
        SecurityManager(data_dir=str(tmp_path), db_path=str(db_path))
        with sqlite3.connect(db_path) as connection:
            assert connection.execute("SELECT COUNT(*) FROM security_sessions").fetchone()[0] == 0


class TestFilesystemContainment:
    def test_research_exports_reject_traversal(self, tmp_path):
        exporter = ExportResearchFormats(data_dir=str(tmp_path))
        with pytest.raises(ValueError):
            exporter.export_json([{"ok": 1}], "../../outside.json")
        assert not (tmp_path.parent / "outside.json").exists()

    def test_csv_formula_cells_are_neutralized(self, tmp_path):
        exporter = ExportResearchFormats(data_dir=str(tmp_path))
        result = exporter.export_csv([{"formula": "=HYPERLINK(\"https://example.invalid\")", "safe": "ordinary"}], "safe.csv")
        with open(result["path"], newline="", encoding="utf-8") as handle:
            rows = list(csv.reader(handle))
        assert rows[1][0].startswith("'=")
        assert rows[1][1] == "ordinary"

    def test_custom_repertory_rejects_traversal_id(self, tmp_path):
        synthesis = RepertorySynthesis(data_dir=str(tmp_path))
        with pytest.raises(ValueError):
            synthesis.create("../../outside", "name", "author", [])
        assert not (tmp_path.parent / "outside.json").exists()

    def test_audio_import_id_cannot_escape_import_directory(self, tmp_path):
        importer = VoiceToTextAudioImport(data_dir=str(tmp_path))
        outside = tmp_path / "outside.json"
        outside.write_text('{"transcription": "original"}', encoding="utf-8")
        with pytest.raises(ValueError):
            importer.simulate_transcription("../outside", "replacement")
        assert outside.read_text(encoding="utf-8") == '{"transcription": "original"}'

    def test_personality_reader_rejects_traversal(self, tmp_path):
        personality_dir = tmp_path / "personalities"
        personality_dir.mkdir()
        (tmp_path / "secret.md").write_text("DO NOT DISCLOSE", encoding="utf-8")
        bridge = PersonalityEngineBridge(personality_dir=personality_dir)
        assert bridge.get_personality("../secret") is None
        assert bridge.get_personality(str(tmp_path / "secret").replace(".md", "")) is None
