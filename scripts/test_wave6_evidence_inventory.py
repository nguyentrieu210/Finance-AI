import copy
import json
import unittest
from pathlib import Path
from wave6_evidence_inventory import inspect

ROOT = Path(__file__).resolve().parents[1]


class EvidenceInventoryTest(unittest.TestCase):
    def setUp(self):
        self.packet = json.loads((ROOT / "docs/integration/wave6-evidence.template.json").read_text())

    def full(self):
        self.packet["release_commit"] = "a" * 40
        for key in self.packet["evidence"]:
            self.packet["evidence"][key] = {
                "artifact_id": f"synthetic/{key}", "sha256": "b" * 64,
                "commit": "a" * 40, "review_record": f"synthetic-review/{key}"
            }

    def test_empty_inventory_blocks_every_stage(self):
        report = inspect(self.packet)
        self.assertFalse(report["release_authorized"])
        self.assertTrue(all(s["status"] == "BLOCKED" for s in report["stages"].values()))

    def test_complete_references_never_authorize_release(self):
        self.full()
        report = inspect(self.packet)
        self.assertFalse(report["release_authorized"])
        self.assertTrue(all(s["status"] == "REFERENCES_PRESENT_UNVERIFIED" for s in report["stages"].values()))

    def test_missing_x01_blocks_both_connectors(self):
        self.full()
        self.packet["evidence"]["do_api_contract"] = None
        report = inspect(self.packet)
        for key in ("X01", "X02", "X03", "G05"):
            self.assertEqual(report["stages"][key]["status"], "BLOCKED")

    def test_missing_g04_blocks_release(self):
        self.full()
        self.packet["evidence"]["finance_signoff"] = None
        self.assertEqual(inspect(self.packet)["stages"]["G05"]["status"], "BLOCKED")

    def test_stale_commit_invalid(self):
        self.full()
        self.packet["evidence"]["integrated_ci"]["commit"] = "c" * 40
        with self.assertRaises(ValueError):
            inspect(self.packet)

    def test_credential_fields_and_missing_keys_rejected(self):
        self.full()
        packet = copy.deepcopy(self.packet)
        packet["evidence"]["do_sandbox_access"]["password"] = "synthetic"
        with self.assertRaises(ValueError):
            inspect(packet)
        del self.packet["evidence"]["rollback_rehearsal"]
        with self.assertRaises(ValueError):
            inspect(self.packet)

    def test_malformed_digest_and_unsafe_reference_rejected(self):
        self.full()
        self.packet["evidence"]["do_api_contract"]["sha256"] = "invalid"
        with self.assertRaises(ValueError):
            inspect(self.packet)
        self.full()
        self.packet["evidence"]["do_api_contract"]["artifact_id"] = "../secret"
        with self.assertRaises(ValueError):
            inspect(self.packet)


if __name__ == "__main__":
    unittest.main()
