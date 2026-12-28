import { Image, Text, View, effect, signal } from "nsh";
import { buildProxiedImageUrl } from "../services/nativeBridge";
import { Icon } from "../ui";
import { continuousCorners } from "../ui/glass";

/** Cinema poster cover with Rust anti-hotlink proxy support, proxy retry, and monochrome fallback. */
export function PosterImage(props: {
  src?: string;
  title: string;
  class?: string;
}) {
  const stage = signal<"primary" | "proxy" | "failed">("primary");
  const resolvedSrc = () => {
    const s = stage();
    if (s === "failed") return undefined;
    return buildProxiedImageUrl(props.src, { proxyAll: s === "proxy" });
  };
  effect(() => {
    props.src;
    stage.set("primary");
  });

  return (
    <View style={continuousCorners} class={`relative overflow-hidden bg-muted ${props.class ?? ""}`}>
      {/* Subtle monochrome fallback always sits behind Image so slow or failing posters never appear as blank boxes */}
      <View class="absolute inset-0 items-center justify-center bg-gradient-to-b from-muted to-background p-3">
        <View class="size-9 items-center justify-center rounded-full border border-border bg-card">
          <Icon name="film" size={16} color="muted-foreground" />
        </View>
        <Text class="mt-2 line-clamp-2 text-center text-xs font-medium text-muted-foreground">
          {props.title}
        </Text>
      </View>
      <If when={Boolean(resolvedSrc())}>
        <Image
          src={resolvedSrc()!}
          onError={() => {
            if (stage() === "primary") {
              const directUrl = buildProxiedImageUrl(props.src, { proxyAll: false });
              const proxiedUrl = buildProxiedImageUrl(props.src, { proxyAll: true });
              if (proxiedUrl && proxiedUrl !== directUrl) {
                stage.set("proxy");
                return;
              }
            }
            stage.set("failed");
          }}
          class="relative size-full object-cover"
        />
      </If>
    </View>
  );
}
