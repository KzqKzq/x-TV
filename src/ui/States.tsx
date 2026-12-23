import type { JSX, ViewStyle } from "nsh";
import { Text, View, reduceMotion } from "nsh";
import { Icon, type IconName } from "./Icon";
import { Button } from "./Button";
import { LiquidGlassBackdrop } from "./LiquidGlass";
import { continuousCorners, type GlassStrength } from "./glass";

/** Shared glass material for content panels as well as floating controls. */
export function Surface(props: { plain?: boolean; children?: JSX.Element; class?: string; style?: ViewStyle }) {
  return (
    <View
      style={{ ...continuousCorners, ...props.style }}
      class={`relative rounded-(--radius-lg) p-4 ${props.plain ? "border border-border bg-card" : ""} ${props.class ?? ""}`}
    >
      <If when={!props.plain}><LiquidGlassBackdrop strength="strong" /></If>
      {props.children}
    </View>
  );
}

/** Glass background is a sibling of the content so refraction never samples text. */
export function GlassSurface(props: {
  children?: JSX.Element;
  class?: string;
  style?: ViewStyle;
  pill?: boolean;
  strength?: GlassStrength;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      style={{ ...continuousCorners, ...props.style }}
      class={`relative ${props.pill ? "rounded-full" : "rounded-(--radius-lg)"} ${props.class ?? ""}`}
    >
      <LiquidGlassBackdrop pill={props.pill} strength={props.strength} />
      {props.children}
    </View>
  );
}

/** 1pt structural hairline divider. */
export function Separator(props: { vertical?: boolean; class?: string }) {
  return (
    <View
      class={
        props.vertical
          ? `w-px self-stretch bg-border ${props.class ?? ""}`
          : `h-px w-full bg-border ${props.class ?? ""}`
      }
    />
  );
}

/** Empty state with icon, title, description, and optional recovery action. */
export function Empty(props: {
  icon?: IconName;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  class?: string;
}) {
  return (
    <View class={`items-center justify-center gap-3 p-8 ${props.class ?? ""}`}>
      <If when={props.icon}>
        {(name) => (
          <View class="size-10 items-center justify-center rounded-full bg-muted">
            <Icon name={name()} size={20} color="muted-foreground" />
          </View>
        )}
      </If>
      <View class="items-center gap-1">
        <Text class="text-sm font-semibold text-foreground">{props.title}</Text>
        <If when={props.description}>
          {(desc) => <Text class="max-w-md text-center text-xs text-muted-foreground">{desc()}</Text>}
        </If>
      </View>
      <If when={props.actionLabel && props.onAction}>
        <Button variant="primary" pill size="sm" onPress={props.onAction}>
          {props.actionLabel!}
        </Button>
      </If>
    </View>
  );
}

/** Placeholder skeleton block for loading states. */
export function Skeleton(props: { class?: string }) {
  return <View class={`rounded-(--radius) bg-muted ${props.class ?? ""}`} />;
}

/** Inline loading status indicator with native compositor spin (static when reduced motion is active). */
export function Spinner(props: { label?: string; class?: string }) {
  return (
    <View class={`flex-row items-center gap-2 ${props.class ?? ""}`}>
      <View
        style={
          reduceMotion()
            ? undefined
            : {
                animationName: "spin",
                animationDuration: "850ms",
                animationTimingFunction: "linear",
                animationIterationCount: "infinite",
              }
        }
      >
        <Icon name="refresh" size={14} color="muted-foreground" />
      </View>
      <If when={props.label}>
        {(label) => <Text class="text-xs text-muted-foreground">{label()}</Text>}
      </If>
    </View>
  );
}
