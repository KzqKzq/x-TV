import { controlGlass, glassRail } from "./glass";
import { Text } from "nsh";
import { Switch as BaseSwitch } from "nsh/base";
import { MOTION_CLASS, springTransformStyle } from "../motion";

/** Monochrome pill toggle switch wrapping `nsh/base` Switch with critically damped spring thumb. */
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
      thumbClass="size-4 rounded-full bg-white shadow-sm checked:translate-x-4 checked:bg-primary-foreground"
      trackStyle={props.checked ? controlGlass("tinted") : glassRail}
      thumbStyle={{ ...controlGlass("tinted"), ...springTransformStyle(560, 48) }}
    >
      <If when={props.label}>
        {(text) => <Text class="text-sm text-foreground">{text()}</Text>}
      </If>
    </BaseSwitch>
  );
}
