# Negative fixture for Python: Any, nested conditional, bare TODO, bare type: ignore
from typing import Any


def bad_py(x: Any) -> str:
    # FIXME: temporary workaround
    val = "a" if x else ("b" if x == 0 else "c")  # type: ignore
    return val
