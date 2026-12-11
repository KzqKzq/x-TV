import { Text } from "nsh";
import { Slider as BaseSlider } from "nsh/base";
import { MOTION_CLASS } from "../motion";

/** Clean monochrome range/scrub slider built on `nsh/base` Slider. */
export function Slider(props: {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
  onChangeEnd?: (value: number) => void;
  accessibilityLabel?: string;
  testID?: string;
  label?: string;
  class?: string;
}) {
  return (
    <BaseSlider
      value={props.value}
      min={props.min ?? 0}
      max={props.max ?? 100}
      step={props.step ?? 1}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      testID={props.testID}
      onChange={({ value }) => {
        const next = Array.isArray(value) ? value[0] : value;
        props.onChange(next);
      }}
      onChangeEnd={({ value }) => {
        const next = Array.isArray(value) ? value[0] : value;
        props.onChangeEnd?.(next);
      }}
      class={`gap-1.5 ${props.class ?? ""}`}
      trackClass="group h-5 justify-center px-1.5"
      indicatorClass="h-1.5 w-full rounded-full bg-muted"
      rangeClass="-ml-1.5 h-1.5 rounded-full bg-primary"
      thumbClass={`size-3.5 rounded-full bg-primary border border-background shadow-sm group-hover:scale-110 active:scale-125 ${MOTION_CLASS.controlPress}`}
      thumbStyle={{ borderColor: "rgba(255,255,255,0.65)", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.7), 0 2px 8px rgba(0,0,0,0.25)" }}
    >
      <If when={props.label}>
        {(text) => <Text class="text-xs text-muted-foreground">{text()}</Text>}
      </If>
    </BaseSlider>
  );
}
