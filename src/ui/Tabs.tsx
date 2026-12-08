import type { JSX, ViewStyle } from "nsh";
import { Text } from "nsh";
import { Tab as BaseTab, Tabs as BaseTabs } from "nsh/base";
import { MOTION_CLASS } from "../motion";
import { glassLensStyle } from "./glass";
import { LiquidGlassBackdrop } from "./LiquidGlass";
import { View } from "nsh";
import { Icon, type IconName } from "./Icon";

export type TabsVariant = "pill" | "glass" | "underline";

/** Tab bar with native UI-thread sliding spring indicator (`nsh/base` Tabs). */
export function Tabs(props: {
  variant?: TabsVariant;
  orientation?: "horizontal" | "vertical";
  accessibilityLabel?: string;
  class?: string;
  style?: ViewStyle;
  children?: JSX.Element;
}) {
  const variant = () => props.variant ?? "pill";
  const rootClass = () => {
    switch (variant()) {
      case "glass":
        return "flex-row items-center gap-0.5 rounded-full p-1";
      case "underline":
        return "flex-row items-center gap-4 border-b border-border";
      default:
        return "flex-row self-start items-center gap-1 rounded-full bg-muted p-1";
    }
  };
  const indicatorClass = () => {
    switch (variant()) {
      case "glass":
        return "inset-y-1 rounded-full";
      case "underline":
        return "bottom-0 h-0.5 rounded-full bg-primary";
      default:
        return "inset-y-1 rounded-full bg-primary shadow-sm";
    }
  };

  const bar = (
    <BaseTabs
      orientation={props.orientation ?? "horizontal"}
      accessibilityLabel={props.accessibilityLabel}
      style={props.style}
      indicatorStyle={variant() === "glass" ? glassLensStyle() : undefined}
      class={`${rootClass()} ${props.class ?? ""}`}
      indicatorClass={indicatorClass()}
    >
      {props.children}
    </BaseTabs>
  );

  return (
    <If when={variant() === "glass"} else={bar}>
      <View class="relative rounded-full">
        <LiquidGlassBackdrop pill />
        {bar}
      </View>
    </If>
  );
}

/** Individual tab item with spring selection feedback and optional leading icon. */
export function Tab(props: {
  selected: boolean;
  tone?: "solid" | "glass";
  disabled?: boolean;
  icon?: IconName;
  onPress: () => void;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
  children?: string | JSX.Element;
}) {
  return (
    <BaseTab
      selected={props.selected}
      disabled={props.disabled}
      onPress={props.onPress}
      accessibilityLabel={props.accessibilityLabel}
      testID={props.testID}
      class={`group flex-row items-center gap-1.5 rounded-full px-3 py-1.5 hover:bg-foreground/5 disabled:opacity-40 ${
        MOTION_CLASS.controlHover
      } ${props.class ?? ""}`}
    >
      <If when={props.icon}>
        {(name) => (
          <Icon
            name={name()}
            size={14}
            color={
              props.selected
                ? props.tone === "glass" ? "foreground" : "primary-foreground"
                : props.tone === "glass" ? "foreground" : "muted-foreground"
            }
          />
        )}
      </If>
      <If when={typeof props.children === "string"} else={props.children as JSX.Element}>
        <Text
          class={`text-xs font-medium ${
            props.selected
              ? `font-semibold ${props.tone === "glass" ? "text-foreground" : "text-primary-foreground"}`
              : "text-muted-foreground group-hover:text-foreground"
          }`}
        >
          {props.children as string}
        </Text>
      </If>
    </BaseTab>
  );
}
