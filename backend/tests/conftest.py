"""Tests use their own empty storage folder, never the real one."""

import os
import tempfile

os.environ["DRIFTRADAR_STORAGE"] = tempfile.mkdtemp(prefix="driftradar-test-")
