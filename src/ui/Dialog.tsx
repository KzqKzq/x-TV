import type { JSX } from "nsh";
import { Text, View } from "nsh";
import { AlertDialog, Dialog as BaseDialog } from "nsh/base";
import { IconButton } from "./Button";
import { LiquidGlassBackdrop } from "./LiquidGlass";

export { AlertDialog };

/** Floating Apple Liquid Glass modal dialog built on `nsh/base` Dialog. */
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
      backdropClass="bg-stage/25"
      style={{ maxHeight: 640 }}
      class={`relative m-auto ${props.widthClass ?? "w-[540px]"} overflow-hidden rounded-2xl ${props.solid ? "border border-border bg-card" : ""}`}
    >
      <If when={!props.solid}><LiquidGlassBackdrop radius={16} strength="strong" /></If>
      <View testID={props.testID} class="relative gap-4 p-6">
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
