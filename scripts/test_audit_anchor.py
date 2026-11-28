import hashlib
import io
import json
import pathlib
import subprocess
import tempfile
import unittest
import uuid

from verify_audit_anchor import DOMAIN, checkpoint, verify_events


class AnchorTests(unittest.TestCase):
    def test_independent_signature_and_chain(self):
        tenant = uuid.UUID(int=1)
        ids = [tenant] + [uuid.UUID(int=i) for i in range(2, 8)]
        previous = bytes(32)
        raw = b"finance.audit/v1" + previous + b"".join(x.bytes for x in ids)
        raw += (1).to_bytes(8, "big") + (123).to_bytes(8, "big") + b"AUDIT_READ"
        head = hashlib.sha256(raw).digest()
        event = dict(zip(("tenant", "company", "id", "actor", "command", "correlation", "resource"),
                         map(str, ids)))
        event.update(sequence=1, unix_micros=123, action="AUDIT_READ", previous=previous.hex(), digest=head.hex())
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            private, public, cp, signature, message = [root / s for s in ("private.pem", "public.pem", "head.json", "head.sig", "message")]
            subprocess.run(["openssl", "genpkey", "-algorithm", "ED25519", "-out", str(private)], check=True, capture_output=True)
            subprocess.run(["openssl", "pkey", "-in", str(private), "-pubout", "-out", str(public)], check=True, capture_output=True)
            cp.write_bytes(json.dumps({"schema": "finance.audit.checkpoint.v1", "tenant": str(tenant), "sequence": 1, "digest": head.hex()}).encode())
            message.write_bytes(DOMAIN + cp.read_bytes())
            subprocess.run(["openssl", "pkeyutl", "-sign", "-inkey", str(private), "-rawin", "-in", str(message), "-out", str(signature)], check=True, capture_output=True)
            pin = hashlib.sha256(public.read_bytes()).digest()
            end = checkpoint(cp, signature, public.read_bytes(), pin, tenant.bytes)
            stream = lambda x: io.BytesIO(json.dumps(x).encode() + b"\n")
            self.assertEqual(verify_events(stream(event), tenant.bytes, (0, previous), end), 1)
            with self.assertRaises(ValueError):
                checkpoint(cp, signature, public.read_bytes(), bytes(32), tenant.bytes)
            with self.assertRaises(ValueError):
                verify_events(io.BytesIO(), tenant.bytes, (0, previous), end)
            with self.assertRaises(ValueError):
                verify_events(stream(dict(event, action="AUDIT_EXPORTED")), tenant.bytes, (0, previous), end)
            cp.write_bytes(cp.read_bytes().replace(head.hex().encode(), b"ab" * 32))
            with self.assertRaises(ValueError):
                checkpoint(cp, signature, public.read_bytes(), pin, tenant.bytes)


if __name__ == "__main__":
    unittest.main()
