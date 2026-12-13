import { controlGlass, glassRail } from "./glass";
import { Progress as BaseProgress } from "nsh/base";

/** Monochrome horizontal progress rail built on `nsh/base` Progress. */
export function ProgressBar(props: {
  value: number;
  indeterminate?: boolean;
  accessibilityLabel?: string;
  heightClass?: string;
  invertedOnStage?: boolean;
  class?: string;
}) {
  const height = () => props.heightClass ?? "h-1.5";
  const trackBg = () => (props.invertedOnStage ? "bg-stage-foreground/20" : "bg-muted");
  const fillBg = () => (props.invertedOnStage ? "bg-stage-foreground" : "bg-primary");

  return (
    <BaseProgress
      value={Math.max(0, Math.min(100, props.value))}
      indeterminate={props.indeterminate}
      accessibilityLabel={props.accessibilityLabel}
      class={props.class}
      trackStyle={glassRail}
      indicatorStyle={controlGlass("tinted")}
      trackClass={`w-full overflow-hidden rounded-full ${height()} ${trackBg()}`}
      indicatorClass={`h-full rounded-full ${fillBg()} ${props.indeterminate ? "w-1/3" : ""}`}
    />
  );
}
