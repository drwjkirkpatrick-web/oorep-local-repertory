"""Patient Portal — Read-Only Patient Access.

Generate read-only case summaries and prescription history for patients.
Portal tokens are persisted only as hashes, bound to one case, and expire.
"""

import hmac
import json
import os
import re
import time
from pathlib import Path
from typing import Any, Dict, List, Optional
from datetime import datetime


class PatientPortal:
    """Generate anonymized, read-only case summaries for patient access."""

    _TOKEN_RE = re.compile(r"^pt_[0-9a-fA-F]{64}$")

    def __init__(self, data_dir: str = "data", token_ttl_seconds: int = 7 * 24 * 60 * 60):
        if isinstance(token_ttl_seconds, bool) or not isinstance(token_ttl_seconds, int):
            raise TypeError("token_ttl_seconds must be an integer")
        if token_ttl_seconds < 0:
            raise ValueError("token_ttl_seconds cannot be negative")
        self.data_dir = Path(data_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        self._token_path = self.data_dir / "portal_tokens.json"
        self._token_ttl_seconds = token_ttl_seconds

    def generate_summary(self, case_id: str, patient_pseudonym: str,
                         prescriptions: List[Dict[str, Any]],
                         appointments: Optional[List[Dict[str, Any]]] = None,
                         notes: str = "") -> Dict[str, Any]:
        """Generate a patient-friendly case summary."""
        return {
            "case_id": case_id,
            "patient": patient_pseudonym,
            "generated_at": datetime.utcnow().isoformat(),
            "prescription_history": prescriptions,
            "upcoming_appointments": appointments or [],
            "practitioner_notes": notes,
            "educational_links": self._educational_links(prescriptions),
            "next_steps": self._next_steps(appointments),
        }

    def _educational_links(self, prescriptions: List[Dict[str, Any]]) -> List[Dict[str, str]]:
        """Suggest educational resources based on prescribed remedies."""
        links = []
        seen = set()
        for p in prescriptions:
            remedy = p.get("remedy", "")
            if remedy and remedy not in seen:
                seen.add(remedy)
                links.append({
                    "remedy": remedy,
                    "resource": f"https://www.oorep.com/remedy/{remedy.lower()}",
                    "note": f"Learn more about {remedy} in the Materia Medica",
                })
        return links

    def _next_steps(self, appointments: Optional[List[Dict[str, Any]]]) -> str:
        if appointments:
            next_appt = appointments[0]
            return f"Your next appointment is scheduled for {next_appt.get('date', 'TBD')} at {next_appt.get('time', 'TBD')}."
        return "No upcoming appointments scheduled. Contact your practitioner if you need to schedule a follow-up."

    def generate_prescription_card(self, remedy: str, potency: str,
                                   dosage: str, instructions: str,
                                   practitioner: str = "") -> Dict[str, Any]:
        """Generate a patient-friendly prescription card."""
        return {
            "remedy": remedy,
            "potency": potency,
            "dosage": dosage,
            "instructions": instructions,
            "practitioner": practitioner,
            "safety_reminder": "If symptoms worsen or new symptoms appear, contact your practitioner immediately.",
            "storage": "Store in a cool, dry place away from strong odors.",
        }

    def _load_tokens(self) -> List[Dict[str, Any]]:
        """Load token metadata; malformed storage fails closed."""
        try:
            with self._token_path.open("r", encoding="utf-8") as handle:
                records = json.load(handle)
            if not isinstance(records, list):
                return []
            return [record for record in records if isinstance(record, dict)]
        except (FileNotFoundError, json.JSONDecodeError, OSError):
            return []

    def _save_tokens(self, records: List[Dict[str, Any]]) -> None:
        """Atomically persist hashes and metadata in an owner-only file."""
        temp_path = self._token_path.with_name(
            f".{self._token_path.name}.{os.getpid()}.{time.time_ns()}.tmp"
        )
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
        flags |= getattr(os, "O_NOFOLLOW", 0)
        descriptor = os.open(temp_path, flags, 0o600)
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
                json.dump(records, handle, indent=2)
                handle.flush()
                os.fsync(handle.fileno())
            os.chmod(temp_path, 0o600)
            os.replace(temp_path, self._token_path)
            os.chmod(self._token_path, 0o600)
        finally:
            if temp_path.exists():
                temp_path.unlink()

    @staticmethod
    def _token_hash(token: str) -> str:
        # SHA-256 is appropriate because generated tokens have 256 bits of entropy.
        import hashlib
        return hashlib.sha256(token.encode("utf-8")).hexdigest()

    def generate_access_token(self, case_id: str) -> str:
        """Create and store a cryptographically random token bound to one case."""
        if not isinstance(case_id, str) or not case_id or len(case_id) > 128:
            raise ValueError("case_id must be a non-empty string of at most 128 characters")
        from oorep.security_manager import SecurityManager

        token = SecurityManager.generate_portal_token(case_id)
        now = time.time()
        records = [
            record for record in self._load_tokens()
            if record.get("expires_at", 0) > now
        ]
        records.append({
            "token_hash": self._token_hash(token),
            "case_id": case_id,
            "created_at": now,
            "expires_at": now + self._token_ttl_seconds,
        })
        self._save_tokens(records)
        return token

    def validate_access_token(self, token: str, case_id: str) -> bool:
        """Validate token signature material, case binding, and expiry."""
        if not isinstance(token, str) or not self._TOKEN_RE.fullmatch(token):
            return False
        if not isinstance(case_id, str) or not case_id or len(case_id) > 128:
            return False

        supplied_hash = self._token_hash(token)
        now = time.time()
        for record in self._load_tokens():
            stored_hash = record.get("token_hash")
            stored_case = record.get("case_id")
            expires_at = record.get("expires_at")
            if not isinstance(stored_hash, str) or not isinstance(stored_case, str):
                continue
            if not isinstance(expires_at, (int, float)) or now >= expires_at:
                continue
            if hmac.compare_digest(stored_case, case_id) and hmac.compare_digest(stored_hash, supplied_hash):
                return True
        return False

    def revoke_access_token(self, token: str) -> bool:
        """Revoke a token immediately without revealing whether it exists."""
        if not isinstance(token, str) or not self._TOKEN_RE.fullmatch(token):
            return False
        supplied_hash = self._token_hash(token)
        records = self._load_tokens()
        kept = []
        revoked = False
        for record in records:
            stored_hash = record.get("token_hash")
            matches = isinstance(stored_hash, str) and hmac.compare_digest(stored_hash, supplied_hash)
            if matches:
                revoked = True
            else:
                kept.append(record)
        if revoked:
            self._save_tokens(kept)
        return revoked
