import type { createTravelLens } from "./travelLens";
import type { Bounds, JSX, ViewStyle } from "nsh";
import { Text } from "nsh";
import { Tab as BaseTab, Tabs as BaseTabs } from "nsh/base";
import { MOTION_CLASS, springTransformStyle } from "../motion";
import { glassLensStyle, glassPressed } from "./glass";
import { LiquidGlassBackdrop } from "./LiquidGlass";
import { View } from "nsh";
import { Icon, type IconName } from "./Icon";

export type TabsVariant = "pill" | "glass" | "underline";

/** Tab bar with native UI-thread sliding spring indicator (`nsh/base` Tabs). */
export function Tabs(props: {
  lens?: ReturnType<typeof createTravelLens>;
  variant?: TabsVariant;
  orientation?: "horizontal" | "vertical";
  accessibilityLabel?: string;
  class?: string;
  style?: ViewStyle;
  children?: JSX.Element;
}) {
  const variant = () => props.variant === "pill" || !props.variant ? "glass" : props.variant;
  const vertical = () => props.orientation === "vertical";
  const rootClass = () => {
    switch (variant()) {
      case "glass":
        return vertical()
          ? "flex-col items-stretch gap-1 rounded-2xl p-1"
          : "flex-row items-center gap-0.5 rounded-full p-1";
      case "underline":
        return vertical()
          ? "flex-col items-stretch gap-2 border-l border-border"
          : "flex-row items-center gap-4 border-b border-border";
      default:
        return vertical()
          ? "flex-col items-stretch gap-1 rounded-2xl p-1"
          : "flex-row self-start items-center gap-1 rounded-full p-1";
    }
  };
  const indicatorClass = () => {
    switch (variant()) {
      case "glass":
        return vertical() ? "inset-x-1 rounded-full" : "inset-y-1 rounded-full";
      case "underline":
        return vertical() ? "left-0 w-0.5 rounded-full bg-primary" : "bottom-0 h-0.5 rounded-full bg-primary";
      default:
        return vertical() ? "inset-x-1 rounded-full bg-primary shadow-sm" : "inset-y-1 rounded-full bg-primary shadow-sm";
    }
  };

  const bar = (
    <BaseTabs
      orientation={props.orientation ?? "horizontal"}
      accessibilityLabel={props.accessibilityLabel}
      style={props.style}
      indicatorStyle={!props.lens?.frame() && variant() === "glass" ? glassLensStyle() : undefined}
      class={`${rootClass()} ${props.class ?? ""}`}
      indicatorClass={props.lens?.frame() ? undefined : indicatorClass()}
    >
      {props.children}
    </BaseTabs>
  );

  return (
    <If when={variant() === "glass"} else={bar}>
      <View
        class={`relative ${vertical() ? "rounded-2xl" : "rounded-full"}`}
        ref={props.lens?.ref}
        onLayout={props.lens?.layout}
        onTouchStartCapture={props.lens?.down}
        onTouchMoveCapture={props.lens?.move}
        onTouchEndCapture={props.lens?.up}
        onTouchCancelCapture={props.lens?.cancel}
      >
        <LiquidGlassBackdrop pill={!vertical()} radius={16} />
        <If when={props.lens?.frame()}>
          <View testID="moving-tab-lens" class="absolute rounded-full" style={{ ...props.lens?.frame(), pointerEvents: "none" }}><LiquidGlassBackdrop pill strength="clear" /></View>
        </If>
        {bar}
      </View>
    </If>
  );
}

/** Individual tab item with spring selection feedback and optional leading icon. */
export function Tab(props: {
  onMeasure?: (bounds:Bounds) => void;
  selected: boolean;
  tone?: "solid" | "glass";
  disabled?: boolean;
  icon?: IconName;
  iconSize?: number;
  onPress: () => void;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
  children?: string | JSX.Element;
}) {
  return (
    <BaseTab
      onLayout={e => props.onMeasure?.(e.bounds)}
      style={springTransformStyle()}
      activeStyle={glassPressed}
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
            size={props.iconSize ?? 16}
            color={
              props.selected
                ? "foreground"
                : props.tone === "glass" ? "foreground" : "muted-foreground"
            }
          />
        )}
      </If>
      <If when={typeof props.children === "string"} else={props.children as JSX.Element}>
        <Text
          class={`text-xs font-medium ${
            props.selected
              ? "font-semibold text-foreground"
              : "text-muted-foreground group-hover:text-foreground"
          }`}
        >
          {props.children as string}
        </Text>
      </If>
    </BaseTab>
  );
}
