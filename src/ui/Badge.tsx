import { controlGlass } from "./glass";
import { Text, View } from "nsh";

export type BadgeVariant = "neutral" | "primary" | "success" | "warning" | "destructive" | "live";

const BADGE_BG: Record<BadgeVariant, string> = {
  neutral: "bg-muted/70 border border-border",
  primary: "bg-primary/15 border border-primary/30",
  success: "bg-success/15 border border-success/30",
  warning: "bg-warning/15 border border-warning/30",
  destructive: "bg-destructive/15 border border-destructive/30",
  live: "bg-live/15 border border-live/30",
};

const BADGE_TEXT: Record<BadgeVariant, string> = {
  neutral: "text-muted-foreground",
  primary: "text-primary font-medium",
  success: "text-success font-medium",
  warning: "text-warning font-medium",
  destructive: "text-destructive font-medium",
  live: "text-live font-semibold",
};

/** Compact semantic badge for status, source count, and quality labels. */
export function Badge(props: {
  label: string;
  variant?: BadgeVariant;
  class?: string;
  testID?: string;
}) {
  const variant = () => props.variant ?? "neutral";
  return (
    <View style={controlGlass("tinted")} testID={props.testID} class={`self-center items-center justify-center rounded-full px-2 py-0.5 ${BADGE_BG[variant()]} ${props.class ?? ""}`}>
      <Text class={`text-xs ${BADGE_TEXT[variant()]}`}>{props.label}</Text>
    </View>
  );
}
