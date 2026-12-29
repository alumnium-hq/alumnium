import pytest

from alumnium.clients.typecasting import loosely_typecast


@pytest.mark.parametrize(
    "value, expected",
    [
        ("-42", -42),
        ("-0", 0),
        ("  -7\n", -7),
        ("-9223372036854775809", -9223372036854775809),
    ],
)
def test_converts_negative_integer(value, expected):
    result = loosely_typecast(value)
    assert result == expected
    assert type(result) is int


@pytest.mark.parametrize("value, expected", [("-42.50", -42.5), ("-0.5", -0.5)])
def test_converts_negative_decimal(value, expected):
    result = loosely_typecast(value)
    assert result == expected
    assert type(result) is float


def test_converts_negative_numbers_in_list():
    assert loosely_typecast(["-42", "42", "-3.5", "3.5"]) == [-42, 42, -3.5, 3.5]


@pytest.mark.parametrize("value", ["-", "--5", "5-", "- 5", "-1.2.3", "3-5", "2024-01-02"])
def test_keeps_string(value):
    assert loosely_typecast(value) == value


@pytest.mark.parametrize(
    "value, expected",
    [("0", 0), ("42", 42), ("3.5", 3.5), ("true", True), ("FALSE", False), ("NOOP", None), ('"text"', "text")],
)
def test_keeps_existing_conversion(value, expected):
    result = loosely_typecast(value)
    assert result == expected
    assert type(result) is type(expected)
