import { controlGlass, continuousCorners, glassHover } from "./glass";
import { View } from "nsh";
import { Input as BaseInput } from "nsh/base";
import { MOTION_CLASS } from "../motion";
import { Icon, type IconName } from "./Icon";
import { IconButton } from "./Button";
import { LiquidGlassBackdrop } from "./LiquidGlass";

/** Styled single-line or multi-line input built on `nsh/base` Input. */
export function Input(props: {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: (text: string) => void;
  placeholder?: string;
  leadingIcon?: IconName;
  clearable?: boolean;
  masked?: boolean;
  multiline?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  pill?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
  inputClass?: string;
}) {
  const radius = () => (props.pill ? "rounded-full" : "rounded-(--radius)");

  return (
    <View
      style={{ ...continuousCorners, ...controlGlass("field") }}
      hoverStyle={glassHover}
      class={`relative flex-row items-center gap-2 px-3 ${
        props.multiline ? "min-h-20 items-start py-2" : "h-9"
      } focus-within:outline-1 focus-within:outline-ring ${MOTION_CLASS.controlHover} ${radius()} ${props.class ?? ""}`}
    >
      <LiquidGlassBackdrop pill={props.pill} radius={10} strength="strong" />
      <If when={props.leadingIcon}>
        {(name) => (
          <View class={props.multiline ? "pt-1" : ""}>
            <Icon name={name()} size={15} color="muted-foreground" />
          </View>
        )}
      </If>
      <BaseInput
        value={props.value}
        placeholder={props.placeholder}
        masked={props.masked}
        multiline={props.multiline}
        readonly={props.disabled}
        autoFocus={props.autoFocus}
        accessibilityLabel={props.accessibilityLabel}
        testID={props.testID}
        submitBehavior={props.multiline ? "newline" : "submit"}
        onChange={({ value }) => props.onChange(value)}
        onSubmit={({ text }) => props.onSubmit?.(text)}
        class={`flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground ${props.inputClass ?? ""}`}
      />
      <If when={props.clearable && props.value.length > 0 && !props.disabled}>
        <IconButton
          icon="x"
          size="xs"
          pill
          accessibilityLabel="清空输入"
          onPress={() => props.onChange("")}
        />
      </If>
    </View>
  );
}
