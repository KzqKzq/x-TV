import { controlGlass, glassHover, glassPressed } from "./glass";
import type { JSX } from "nsh";
import { Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { MOTION_CLASS, springTransformStyle } from "../motion";
import { LiquidGlassBackdrop } from "./LiquidGlass";
import { Icon, type IconName, type SemanticColorToken } from "./Icon";

export type ButtonVariant =
  | "default"
  | "primary"
  | "secondary"
  | "outline"
  | "ghost"
  | "destructive"
  | "glass";
export type ButtonSize = "xs" | "sm" | "md" | "lg";

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  default:
    "hover:bg-accent/30 active:bg-muted/30 selected:bg-accent/30",
  primary:
    "bg-primary hover:bg-primary/90 active:bg-primary/80",
  secondary:
    "hover:bg-accent/30 active:bg-muted/30",
  outline:
    "border border-border bg-transparent hover:bg-muted active:bg-accent",
  ghost:
    "hover:bg-muted/60 active:bg-accent/60 selected:bg-muted",
  destructive:
    "bg-destructive hover:bg-destructive/90 active:bg-destructive/80",
  glass:
    "active:opacity-90",
};

function tinted(variant: ButtonVariant) {
  return variant === "primary" || variant === "destructive";
}

const TEXT_CLASSES: Record<ButtonVariant, string> = {
  default: "text-foreground",
  primary: "text-primary-foreground font-semibold",
  secondary: "text-secondary-foreground font-medium",
  outline: "text-foreground",
  ghost: "text-foreground",
  destructive: "text-destructive-foreground font-semibold",
  glass: "text-foreground font-medium",
};

const ICON_COLOR: Record<ButtonVariant, SemanticColorToken> = {
  default: "foreground",
  primary: "primary-foreground",
  secondary: "foreground",
  outline: "foreground",
  ghost: "foreground",
  destructive: "destructive-foreground",
  glass: "foreground",
};

const SIZE_CLASSES: Record<ButtonSize, { box: string; pill: string; text: string; icon: number; square: string }> = {
  xs: { box: "h-6 px-2.5 gap-1 rounded-(--radius-sm)", pill: "h-6 px-3 gap-1 rounded-full", text: "text-xs", icon: 12, square: "size-6" },
  sm: { box: "h-7 px-3 gap-1.5 rounded-(--radius)", pill: "h-7 px-3.5 gap-1.5 rounded-full", text: "text-xs", icon: 14, square: "size-7" },
  md: { box: "h-8 px-3.5 gap-2 rounded-(--radius)", pill: "h-8 px-4 gap-2 rounded-full", text: "text-sm", icon: 15, square: "size-8" },
  lg: { box: "h-10 px-5 gap-2 rounded-(--radius-lg)", pill: "h-10 px-5 gap-2 rounded-full", text: "text-sm", icon: 16, square: "size-9" },
};

/** Styled button built on `nsh/base` Button with semantic variants and Liquid Glass pill option. */
export function Button(props: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  pill?: boolean;
  icon?: IconName;
  trailingIcon?: IconName;
  selected?: boolean;
  disabled?: boolean;
  loading?: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
  children?: JSX.Element | string;
}) {
  const variant = () => props.variant ?? "default";
  const size = () => props.size ?? "md";
  const isDisabled = () => Boolean(props.disabled || props.loading);
  const sz = () => SIZE_CLASSES[size()];
  const shapeClass = () => (props.pill || variant() === "glass" ? sz().pill : sz().box);

  return (
    <BaseButton
      disabled={isDisabled()}
      selected={props.selected}
      onPress={props.onPress}
      accessibilityLabel={props.accessibilityLabel}
      testID={props.testID}
      style={{ ...controlGlass(tinted(variant()) ? "tinted" : "clear"), ...springTransformStyle() }}
      hoverStyle={glassHover}
      activeStyle={glassPressed}
      class={`relative flex-row items-center justify-center focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-45 ${
        MOTION_CLASS.controlPress
      } ${shapeClass()} ${VARIANT_CLASSES[variant()]} ${props.class ?? ""}`}
    >
      <If when={variant() !== "ghost"}>
        <LiquidGlassBackdrop tinted={tinted(variant())} pill={props.pill || variant() === "glass"} radius={10} />
      </If>
      <If when={props.icon}>
        {(name) => <Icon name={name()} size={sz().icon} color={ICON_COLOR[variant()]} />}
      </If>
      <If when={typeof props.children === "string"} else={props.children as JSX.Element}>
        <Text class={`${sz().text} ${TEXT_CLASSES[variant()]}`}>{props.children as string}</Text>
      </If>
      <If when={props.trailingIcon}>
        {(name) => <Icon name={name()} size={sz().icon} color={ICON_COLOR[variant()]} />}
      </If>
    </BaseButton>
  );
}

/** Icon-only button wrapping `nsh/base` Button with optional circular Liquid Glass treatment. */
export function IconButton(props: {
  icon: IconName;
  accessibilityLabel: string;
  variant?: ButtonVariant;
  iconColor?: SemanticColorToken;
  size?: ButtonSize;
  pill?: boolean;
  selected?: boolean;
  disabled?: boolean;
  onPress?: () => void;
  testID?: string;
  class?: string;
}) {
  const variant = () => props.variant ?? "ghost";
  const size = () => props.size ?? "md";
  const sz = () => SIZE_CLASSES[size()];
  const radius = () => (props.pill || variant() === "glass" ? "rounded-full" : "rounded-(--radius)");

  return (
    <BaseButton
      disabled={props.disabled}
      selected={props.selected}
      onPress={props.onPress}
      accessibilityLabel={props.accessibilityLabel}
      testID={props.testID}
      hitSlop={size() === "xs" || size() === "sm" ? 6 : undefined}
      style={{ ...controlGlass(tinted(variant()) ? "tinted" : "clear"), ...springTransformStyle() }}
      hoverStyle={glassHover}
      activeStyle={glassPressed}
      class={`relative items-center justify-center focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-45 ${
        MOTION_CLASS.iconButtonPress
      } ${sz().square} ${radius()} ${VARIANT_CLASSES[variant()]} ${props.class ?? ""}`}
    >
      <If when={variant() !== "ghost"}>
        <LiquidGlassBackdrop tinted={tinted(variant())} pill={props.pill || variant() === "glass"} radius={10} />
      </If>
      <View class="items-center justify-center">
        <Icon name={props.icon} size={sz().icon} color={props.iconColor ?? ICON_COLOR[variant()]} />
      </View>
    </BaseButton>
  );
}
