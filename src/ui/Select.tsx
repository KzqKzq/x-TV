import { Text, View } from "nsh";
import { Select as BaseSelect, type SelectItem } from "nsh/base";
import { MOTION_CLASS, springTransformStyle } from "../motion";
import { controlGlass, glassHover, glassStyle } from "./glass";
import { Icon } from "./Icon";
import { LiquidGlassBackdrop } from "./LiquidGlass";

export type { SelectItem };

/** Styled selector built on `nsh/base` Select with floating Liquid Glass menu popup. */
export function Select(props: {
  items: SelectItem[];
  value: string | null;
  onChange: (value: string | null) => void;
  placeholder?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  cleanable?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}) {
  const currentTitle = () =>
    props.items.find((it) => it.value === props.value)?.title ?? props.placeholder ?? "请选择";

  return (
    <BaseSelect
      items={props.items}
      value={props.value}
      placeholder={props.placeholder}
      searchable={props.searchable}
      searchPlaceholder={props.searchPlaceholder}
      cleanable={props.cleanable}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      testID={props.testID}
      offset={6}
      onChange={({ value }) => props.onChange(value)}
      popupClass="min-w-44 rounded-(--radius-lg) p-1 transition-all duration-180 ease-out motion-reduce:transition-none"
      popupStyle={{ ...glassStyle("strong"), ...springTransformStyle(480, 44), transformOrigin: "top center" }}
      popupStartingClass="opacity-0 scale-95 -translate-y-1 motion-reduce:scale-100 motion-reduce:translate-y-0"
      popupEndingClass="opacity-0 scale-95 motion-reduce:scale-100"
      searchClass="mb-1 h-8 rounded-(--radius) border border-border bg-card px-2.5 text-xs text-foreground placeholder:text-muted-foreground"
      listClass="max-h-64"
      itemClass="rounded-(--radius-sm) px-2.5 py-1.5 text-sm text-foreground hover:bg-accent/60 focus:bg-accent/60 selected:bg-primary/90 selected:text-primary-foreground disabled:opacity-40"
      groupClass="px-2.5 py-1 text-xs font-semibold text-muted-foreground"
      trigger={
        <View
          style={controlGlass("field")}
          hoverStyle={glassHover}
          class={`relative h-9 flex-row items-center justify-between gap-2 rounded-(--radius) px-3 hover:bg-muted/50 ${
            MOTION_CLASS.controlHover
          } ${props.class ?? ""}`}
        >
          <LiquidGlassBackdrop radius={10} strength="strong" />
          <Text
            class={`line-clamp-1 text-sm ${props.value ? "text-foreground" : "text-muted-foreground"}`}
          >
            {currentTitle()}
          </Text>
          <Icon name="chevronDown" size={14} color="muted-foreground" />
        </View>
      }
    />
  );
}
