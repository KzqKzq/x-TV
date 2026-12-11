import { Text } from "nsh";
import { Switch as BaseSwitch } from "nsh/base";
import { MOTION_CLASS } from "../motion";

/** Monochrome pill toggle switch wrapping `nsh/base` Switch. */
export function Switch(props: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}) {
  return (
    <BaseSwitch
      checked={props.checked}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      testID={props.testID}
      onChange={({ checked }) => props.onChange(checked)}
      class={`flex-row items-center gap-2.5 disabled:opacity-45 ${props.class ?? ""}`}
      trackClass={`h-5 w-9 justify-center rounded-full border border-border bg-muted px-0.5 checked:border-primary checked:bg-primary ${MOTION_CLASS.controlHover}`}
      thumbClass={`size-4 rounded-full bg-card shadow-sm checked:translate-x-4 checked:bg-primary-foreground ${MOTION_CLASS.controlPress}`}
      trackStyle={{ boxShadow: "inset 0 1px 3px rgba(0,0,0,0.16)" }}
      thumbStyle={{ borderWidth: 1, borderColor: "rgba(255,255,255,0.45)", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.7), 0 2px 6px rgba(0,0,0,0.18)" }}
    >
      <If when={props.label}>
        {(text) => <Text class="text-sm text-foreground">{text()}</Text>}
      </If>
    </BaseSwitch>
  );
}
