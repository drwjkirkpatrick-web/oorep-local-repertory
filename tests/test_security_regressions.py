"""Regression tests for the December 2026 security audit."""
from __future__ import annotations

import json
import os
import time

from oorep.mobile_api import OOREPApp
from oorep.patient_portal import PatientPortal


class _PatientSystem:
    def get_patient_timeline(self, pseudonym):
        return [{"pseudonym": pseudonym, "note": "synthetic test data"}]


class TestMobileAuthentication:
    def test_patient_route_fails_closed_without_configured_token(self):
        app = OOREPApp(patient_system=_PatientSystem())
        result = app.get_patient("PT-001")
        assert result["status"] == "error"
        assert result["code"] == 503
        assert "timeline" not in result

    def test_configured_token_still_authorizes_patient_route(self):
        app = OOREPApp(patient_system=_PatientSystem(), api_token="correct horse")
        result = app.get_patient("PT-001", authorization="Bearer correct horse")
        assert result["status"] == "ok"
        assert result["timeline"][0]["pseudonym"] == "PT-001"


class TestPatientPortalTokens:
    def test_random_well_formed_token_is_not_accepted(self, tmp_path):
        portal = PatientPortal(data_dir=str(tmp_path))
        forged = "pt_" + "a" * 64
        assert portal.validate_access_token(forged, "case-a") is False

    def test_token_is_bound_to_case(self, tmp_path):
        portal = PatientPortal(data_dir=str(tmp_path))
        token = portal.generate_access_token("case-a")
        assert portal.validate_access_token(token, "case-a") is True
        assert portal.validate_access_token(token, "case-b") is False

    def test_tokens_expire_and_can_be_revoked(self, tmp_path):
        portal = PatientPortal(data_dir=str(tmp_path), token_ttl_seconds=0)
        expired = portal.generate_access_token("case-expired")
        assert portal.validate_access_token(expired, "case-expired") is False

        portal = PatientPortal(data_dir=str(tmp_path), token_ttl_seconds=3600)
        revoked = portal.generate_access_token("case-revoked")
        assert portal.revoke_access_token(revoked) is True
        assert portal.validate_access_token(revoked, "case-revoked") is False
        assert portal.revoke_access_token(revoked) is False

    def test_only_token_hash_is_persisted(self, tmp_path):
        portal = PatientPortal(data_dir=str(tmp_path))
        token = portal.generate_access_token("case-private")
        token_file = tmp_path / "portal_tokens.json"
        raw = token_file.read_text(encoding="utf-8")
        assert token not in raw
        record = json.loads(raw)[0]
        assert record["case_id"] == "case-private"
        assert len(record["token_hash"]) == 64
        assert os.stat(token_file).st_mode & 0o777 == 0o600
