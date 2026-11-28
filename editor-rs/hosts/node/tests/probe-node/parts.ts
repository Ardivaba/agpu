import { ui, type UiNode } from "@agpu/editor";

export function Relay(props: { value: string }): UiNode {
  return ui.text("relay: " + props.value);
}
