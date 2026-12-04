interface SliderProps {
  label: string
  value: number
  min: number
  max: number
  step?: number
  format?: (value: number) => string
  onChange: (value: number) => void
}

/** Range input styled for touch: large thumb, live numeric readout. */
export function Slider({ label, value, min, max, step = 1, format, onChange }: SliderProps) {
  const percent = ((value - min) / (max - min)) * 100
  return (
    <label className="slider-row">
      <span className="slider-head">
        <span className="slider-label">{label}</span>
        <span className="slider-value">{format ? format(value) : value}</span>
      </span>
      <input
        className="slider-input"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ ['--fill' as string]: percent + '%' }}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  )
}

interface ToggleProps {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  hint?: string
}

export function Toggle({ label, checked, onChange, hint }: ToggleProps) {
  return (
    <button
      type="button"
      className={'toggle-row' + (checked ? ' is-on' : '')}
      onClick={() => onChange(!checked)}
      aria-pressed={checked}
    >
      <span className="toggle-text">
        <span className="toggle-label">{label}</span>
        {hint ? <span className="toggle-hint">{hint}</span> : null}
      </span>
      <span className="toggle-switch" aria-hidden="true">
        <span className="toggle-knob" />
      </span>
    </button>
  )
}
