# Positive fixture for Python: concrete types, explicit if/else, ticketed(SPEC-42), specific type: ignore[arg-type]
def good_py(x: object) -> str:
    # TODO(SPEC-42): refine validation
    if x:
        return "a"
    return "b"  # type: ignore[return-value]
