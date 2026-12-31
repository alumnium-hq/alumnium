package ai.alumnium.unit.accessibility;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import ai.alumnium.accessibility.UIAutomator2AccessibilityTree;
import org.junit.jupiter.api.Test;

class UIAutomator2AccessibilityTreeTest {

  @Test
  void scopeToAreaPreservesFullTreeIds() {
    UIAutomator2AccessibilityTree area =
        new UIAutomator2AccessibilityTree(
                """
                <hierarchy>
                  <android.widget.Button resource-id="outside"/>
                  <android.widget.FrameLayout resource-id="area">
                    <android.widget.Button resource-id="inside"/>
                  </android.widget.FrameLayout>
                </hierarchy>
                """)
            .scopeToArea(4);

    assertThat(area.elementById(4).androidResourceId()).isEqualTo("area");
    assertThat(area.elementById(5).androidResourceId()).isEqualTo("inside");
    assertThatThrownBy(() -> area.elementById(3)).isInstanceOf(IllegalArgumentException.class);
  }
}
