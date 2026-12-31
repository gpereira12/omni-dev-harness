# Negative fixture for Python: Any, nested conditional, bare TODO, bare type: ignore
from typing import Any


def bad_py(x: Any) -> str:
    # FIXME: temporary workaround
    mock_order = {"id": 1}
    val = "a" if x else ("b" if x == 0 else "c")  # type: ignore
    try:
        return f"{val}:{mock_order['id']}"
    except Exception:
        pass
    return val
