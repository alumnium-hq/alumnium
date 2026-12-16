from pytest import mark

from alumnium.clients.typecasting import loosely_typecast


@mark.parametrize("value", ["²", "10²", "①", "3.²"])
def test_keeps_non_decimal_digits_as_string(value):
    assert loosely_typecast(value) == value


def test_converts_numbers():
    assert loosely_typecast(["42", "3.5", "true", "NOOP", "'text'"]) == [42, 3.5, True, None, "text"]
