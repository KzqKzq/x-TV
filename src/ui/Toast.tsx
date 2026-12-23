import { Overlay, Text, View, reduceMotion, safeArea, signal } from "nsh";
import { Toast, ToastManager, ToastStack, type ToastEntry } from "nsh/base";
import { Icon, type IconName } from "./Icon";
import { glassStyle } from "./glass";
import { springTransformStyle } from "../motion";

export type ToastTone = "info" | "success" | "warning" | "error";

interface ToastPayload {
  title: string;
  description?: string;
  tone: ToastTone;
}

const manager = new ToastManager();
const shown = signal<ToastEntry[]>([]);
const expanded = signal(false);
let seq = 1;
let timerStarted = false;

const sync = () => shown.set(manager.visible(3));

function ensureTicker() {
  if (timerStarted) return;
  timerStarted = true;
  setInterval(() => {
    if (manager.advance(expanded()).changed) sync();
  }, 50);
}

/** Shows a monochrome Liquid Glass toast message in the bottom-right corner. */
export function showToast(
  title: string,
  options?: { description?: string; tone?: ToastTone; timeoutMs?: number },
): void {
  ensureTicker();
  const id = `toast-${seq++}`;
  manager.push(
    id,
    {
      title,
      description: options?.description,
      tone: options?.tone ?? "info",
    } satisfies ToastPayload,
    { timeout: options?.timeoutMs ?? 3600 },
  );
  sync();
}

const TONE_ICON: Record<ToastTone, IconName> = {
  info: "activity",
  success: "checkCircle",
  warning: "alertTriangle",
  error: "xCircle",
};

/** Global toast stack rendered above normal views (note: dock panels beside WebView2). */
export function Toaster() {
  return (
    <Overlay
      class="inset-x-0 bottom-0 items-end p-5 pointer-events-none"
      style={{ paddingBottom: safeArea().bottom + 16 }}
    >
      <ToastStack
        placement="bottomRight"
        class="w-80 pointer-events-auto"
        onExpandedChange={(e) => expanded.set(e.expanded)}
        onCancel={() => {
          const newest = shown()
            .filter((t) => t.status !== "ending")
            .at(-1);
          if (newest) {
            manager.dismiss(newest.id);
            sync();
          }
        }}
      >
        <Each of={shown()} key={(t: ToastEntry) => t.id}>
          {(t) => {
            const payload = () => t().value as ToastPayload;
            return (
              <Toast
                transitionStatus={t().status}
                accessibilityLabel={payload().title}
                onDismissRequest={() => {
                  manager.dismiss(t().id);
                  sync();
                }}
                style={{ ...glassStyle("strong"), ...springTransformStyle(460, 42) }}
                class={`flex-row items-start gap-2.5 rounded-(--radius-lg) px-3.5 py-2.5 motion-reduce:transition-none ${reduceMotion() ? "" : "transition-all duration-200"}`}
                startingClass="opacity-0 translate-y-2 scale-95 motion-reduce:translate-y-0 motion-reduce:scale-100"
                endingClass="opacity-0 scale-95 motion-reduce:scale-100"
              >
                <View class="pt-0.5">
                  <Icon name={TONE_ICON[payload().tone]} size={15} color="foreground" />
                </View>
                <View class="flex-1 gap-0.5">
                  <Text class="text-xs font-semibold text-foreground">{payload().title}</Text>
                  <If when={payload().description}>
                    {(desc) => <Text class="text-xs text-muted-foreground">{desc()}</Text>}
                  </If>
                </View>
              </Toast>
            );
          }}
        </Each>
      </ToastStack>
    </Overlay>
  );
}
