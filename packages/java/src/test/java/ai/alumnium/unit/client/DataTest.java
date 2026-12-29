package ai.alumnium.unit.client;

import static org.assertj.core.api.Assertions.assertThat;

import ai.alumnium.client.Data;
import java.util.List;
import org.junit.jupiter.api.Test;

class DataTest {

  @Test
  void looselyTypecastConvertsNegativeIntegers() {
    assertThat(Data.looselyTypecast("-42")).isEqualTo(new Data.IntData(-42));
    assertThat(Data.looselyTypecast("-0")).isEqualTo(new Data.IntData(0));
    assertThat(Data.looselyTypecast("  -7\n")).isEqualTo(new Data.IntData(-7));
    assertThat(Data.looselyTypecast("-9223372036854775808"))
        .isEqualTo(new Data.IntData(Long.MIN_VALUE));
  }

  @Test
  void looselyTypecastConvertsNegativeDecimals() {
    assertThat(Data.looselyTypecast("-42.50")).isEqualTo(new Data.FloatData(-42.5));
  }

  @Test
  void looselyTypecastKeepsNegativeIntegerOutsideLongAsString() {
    assertThat(Data.looselyTypecast("-9223372036854775809"))
        .isEqualTo(new Data.StringData("-9223372036854775809"));
    assertThat(Data.looselyTypecast("9223372036854775808"))
        .isEqualTo(new Data.StringData("9223372036854775808"));
  }

  @Test
  void looselyTypecastConvertsNegativeNumbersInLists() {
    assertThat(Data.looselyTypecast(List.of("-42", "42", "-3.5", "3.5")).toObject())
        .isEqualTo(List.of(-42L, 42L, -3.5, 3.5));
  }

  @Test
  void looselyTypecastKeepsNonNumbersWithMinusAsStrings() {
    for (String value : List.of("-", "--5", "5-", "- 5", "-1.2.3", "3-5", "2024-01-02")) {
      assertThat(Data.looselyTypecast(value)).isEqualTo(new Data.StringData(value));
    }
  }
}
