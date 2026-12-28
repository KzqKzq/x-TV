import type { JSX } from "nsh";
import { Text, View, cleanup, createMotion, effect, platform, reduceMotion, windowSize } from "nsh";
import { AlertDialog, Dialog as BaseDialog } from "nsh/base";
import { isMobileLayout } from "../platform";
import { continuousCorners } from "./glass";
import { IconButton } from "./Button";
import { LiquidGlassBackdrop } from "./LiquidGlass";

export { AlertDialog };

const openDismissStack: Array<() => void> = [];

/** Dismisses the topmost open dismissible Dialog; returns true if one was closed. */
export function dismissTopDialog(): boolean {
  const top = openDismissStack[openDismissStack.length - 1];
  if (!top) return false;
  top();
  return true;
}

/** Floating Apple Liquid Glass modal dialog built on `nsh/base` Dialog with materialize spring entrance. */
export function Dialog(props: {
  open: boolean;
  solid?: boolean;
  dismissible?: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  widthClass?: string;
  testID?: string;
  children?: JSX.Element;
  footer?: JSX.Element;
}) {
  const surfaceMotion = createMotion({
    initial: { opacity: 0, scale: 0.96, translateY: 8 },
  });

  const handleEscapeClose = () => {
    if (props.dismissible !== false) props.onClose();
  };

  effect(() => {
    const idx = openDismissStack.indexOf(handleEscapeClose);
    if (props.open && props.dismissible !== false) {
      if (idx === -1) openDismissStack.push(handleEscapeClose);
    } else if (idx !== -1) {
      openDismissStack.splice(idx, 1);
    }
  });

  cleanup(() => {
    const idx = openDismissStack.indexOf(handleEscapeClose);
    if (idx !== -1) openDismissStack.splice(idx, 1);
  });

  let wasOpen = false;
  effect(() => {
    const isOpen = Boolean(props.open);
    if (!isOpen) {
      wasOpen = false;
      return;
    }
    if (wasOpen) return;
    wasOpen = true;
    if (reduceMotion()) {
      surfaceMotion.opacity.set(1);
      surfaceMotion.scale.set(1);
      surfaceMotion.translateY.set(0);
      return;
    }
    surfaceMotion.opacity.set(0);
    surfaceMotion.scale.set(0.96);
    surfaceMotion.translateY.set(8);
    void surfaceMotion.play(
      {
        keyframes: [
          { opacity: 0, scale: 0.96, translateY: 8 },
          { opacity: 1, scale: 1, translateY: 0 },
        ],
      },
      { spring: { stiffness: 520, damping: 46, mass: 1 } },
    );
  });

  const useSolidSurface = Boolean(props.solid) || platform.os === "android";

  return (
    <BaseDialog
      open={props.open}
      animation="fade"
      closeOnEscape={props.dismissible !== false}
      closeOnBackdropPress={props.dismissible !== false}
      onOpenChange={(e) => {
        if (!e.open) props.onClose();
      }}
      accessibilityLabel={props.title ?? "对话窗口"}
      backdropClass={isMobileLayout() ? "bg-stage/75" : "bg-stage/30"}
      style={{
        ...continuousCorners,
        ...surfaceMotion.style,
        maxHeight: isMobileLayout() ? Math.max(360, windowSize().height - 96) : 640,
      }}
      class={`relative m-auto ${isMobileLayout() ? "w-[92%] max-w-[540px]" : props.widthClass ?? "w-[540px]"} overflow-hidden rounded-2xl ${useSolidSurface ? "border border-border bg-card" : ""}`}
    >
      <If when={!useSolidSurface}><LiquidGlassBackdrop radius={16} strength="strong" /></If>
      <View testID={props.testID} class={`relative ${isMobileLayout() ? "gap-3 p-4" : "gap-4 p-6"}`}>
        <If when={props.title}>
          <View class="flex-row items-start justify-between gap-3">
            <View class="flex-1 gap-0.5">
              <Text class="text-base font-semibold text-foreground">{props.title!}</Text>
              <If when={props.subtitle}>
                {(sub) => <Text class="text-xs text-foreground/70">{sub()}</Text>}
              </If>
            </View>
            <If when={props.dismissible !== false}>
              <IconButton
                icon="x"
                size="sm"
                pill
                accessibilityLabel="关闭弹窗"
                onPress={props.onClose}
              />
            </If>
          </View>
        </If>
        <View class="gap-3">{props.children}</View>
        <If when={props.footer}>
          {(foot) => <View class="flex-row items-center justify-end gap-2 pt-1">{foot()}</View>}
        </If>
      </View>
    </BaseDialog>
  );
}

/** Standard native confirmation prompt for destructive actions. */
export async function confirmAction(options: {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
}): Promise<boolean> {
  const result = await AlertDialog.show({
    title: options.title,
    description: options.description,
    actions: [
      { id: "cancel", label: options.cancelLabel ?? "取消", role: "cancel" },
      {
        id: "confirm",
        label: options.confirmLabel ?? "确定",
        role: options.destructive ? "destructive" : "default",
      },
    ],
  });
  return result.action === "confirm";
}
