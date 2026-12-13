import type { JSX } from "nsh";
import { Text, View } from "nsh";
import { Menu as BaseMenu, MenuItem as BaseMenuItem, MenuSeparator as BaseMenuSeparator } from "nsh/base";
import { MOTION_CLASS } from "../motion";
import { glassHover, glassPressed, glassStyle } from "./glass";
import { Icon, type IconName } from "./Icon";

/** Floating Liquid Glass action menu built on `nsh/base` Menu. */
export function Menu(props: {
  trigger: JSX.Element;
  children?: JSX.Element;
  offset?: number;
  testID?: string;
}) {
  return (
    <BaseMenu
      offset={props.offset ?? 6}
      testID={props.testID}
      popupClass="min-w-48 rounded-(--radius-lg) p-1 transition-all duration-180 ease-out"
      popupStyle={glassStyle("strong")}
      popupStartingClass={MOTION_CLASS.popupStarting}
      popupEndingClass={MOTION_CLASS.popupEnding}
      backdropClass="bg-stage/40"
      trigger={props.trigger}
    >
      {props.children}
    </BaseMenu>
  );
}

/** Menu action row with Lucide icon and monochrome highlight. */
export function MenuItem(props: {
  label: string;
  icon?: IconName;
  shortcut?: string;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <BaseMenuItem
      disabled={props.disabled}
      hoverStyle={glassHover}
      activeStyle={glassPressed}
      onSelect={props.onSelect}
      class="flex-row items-center justify-between gap-3 rounded-(--radius-sm) px-2.5 py-1.5 hover:bg-accent/60 focus:bg-accent/60 active:bg-muted/80 disabled:opacity-40"
    >
      <View class="flex-row items-center gap-2">
        <If when={props.icon}>
          {(name) => <Icon name={name()} size={14} color="muted-foreground" />}
        </If>
        <Text class="text-sm text-foreground">{props.label}</Text>
      </View>
      <If when={props.shortcut}>
        {(k) => <Text class="font-mono text-xs text-muted-foreground">{k()}</Text>}
      </If>
    </BaseMenuItem>
  );
}

export function MenuSeparator() {
  return <BaseMenuSeparator class="my-1 h-px bg-border" />;
}
