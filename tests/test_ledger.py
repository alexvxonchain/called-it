import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import ledger  # noqa: E402


class MemoTests(unittest.TestCase):
    def test_parses_rpc_memo(self):
        m = ledger.parse_memo("[70] callreceipts:v1|JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN|0.41|1796700000|long term")
        self.assertEqual(m["mint"], "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN")
        self.assertAlmostEqual(m["claimed_price"], 0.41)
        self.assertEqual(m["claimed_at"], 1796700000)
        self.assertEqual(m["note"], "long term")

    def test_rejects_other_memos(self):
        self.assertIsNone(ledger.parse_memo("gm"))
        self.assertIsNone(ledger.parse_memo("callreceipts:v1|onlytwo"))
        self.assertIsNone(ledger.parse_memo("callreceipts:v1|mint|notanumber|1"))


if __name__ == "__main__":
    unittest.main()
