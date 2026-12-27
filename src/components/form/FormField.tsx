import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';

const DEFAULT_LABEL_CLASS = 'block type-meta font-medium text-slate-400';

export interface FormFieldControlProps {
  id: string;
  'aria-labelledby'?: string;
}

export interface SharedFormFieldProps {
  /** Required descriptive accessible label for the form control. */
  label: string;
  /** Visually hides the `<label>` while keeping it available to assistive tech (WCAG H44). */
  srOnlyLabel?: boolean;
  /** References an existing visible heading ID via `aria-labelledby` (WCAG ARIA16) instead of rendering a duplicate `<label>`. */
  labelledById?: string;
  /** Optional explicit wrapper class name. */
  containerClassName?: string;
  /** Optional custom class name for the visible `<label>` element. */
  labelClassName?: string;
  /** Optional helper or hint content rendered after the control. */
  hint?: ReactNode;
}

export interface FormFieldProps extends SharedFormFieldProps {
  /** Optional explicit control ID; defaults to a unique React `useId()`. */
  id?: string;
  children: (controlProps: FormFieldControlProps) => ReactNode;
}

export function FormField({
  label,
  srOnlyLabel = false,
  labelledById,
  id,
  containerClassName,
  labelClassName,
  hint,
  children,
}: FormFieldProps) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const trimmedLabelledBy = labelledById?.trim() || undefined;

  const controlProps: FormFieldControlProps = trimmedLabelledBy
    ? { id: controlId, 'aria-labelledby': trimmedLabelledBy }
    : { id: controlId };

  const controlNode = children(controlProps);

  if (trimmedLabelledBy) {
    if (containerClassName) {
      return (
        <div className={containerClassName}>
          {controlNode}
          {hint}
        </div>
      );
    }
    return (
      <>
        {controlNode}
        {hint}
      </>
    );
  }

  const labelNode = (
    <label
      htmlFor={controlId}
      className={srOnlyLabel ? 'sr-only' : (labelClassName ?? DEFAULT_LABEL_CLASS)}
    >
      {label}
    </label>
  );

  if (srOnlyLabel && !containerClassName) {
    return (
      <>
        {labelNode}
        {controlNode}
        {hint}
      </>
    );
  }

  return (
    <div className={containerClassName ?? 'space-y-1'}>
      {labelNode}
      {controlNode}
      {hint}
    </div>
  );
}

export interface LabeledSelectProps
  extends SelectHTMLAttributes<HTMLSelectElement>, SharedFormFieldProps {}

export function LabeledSelect({
  label,
  srOnlyLabel,
  labelledById,
  containerClassName,
  labelClassName,
  hint,
  id,
  children,
  ...selectProps
}: LabeledSelectProps) {
  return (
    <FormField
      label={label}
      srOnlyLabel={srOnlyLabel}
      labelledById={labelledById}
      containerClassName={containerClassName}
      labelClassName={labelClassName}
      hint={hint}
      id={id}
    >
      {(controlProps) => (
        <select {...selectProps} {...controlProps}>
          {children}
        </select>
      )}
    </FormField>
  );
}

export interface LabeledInputProps
  extends InputHTMLAttributes<HTMLInputElement>, SharedFormFieldProps {
  ref?: Ref<HTMLInputElement>;
}

export function LabeledInput({
  label,
  srOnlyLabel,
  labelledById,
  containerClassName,
  labelClassName,
  hint,
  id,
  ref,
  ...inputProps
}: LabeledInputProps) {
  return (
    <FormField
      label={label}
      srOnlyLabel={srOnlyLabel}
      labelledById={labelledById}
      containerClassName={containerClassName}
      labelClassName={labelClassName}
      hint={hint}
      id={id}
    >
      {(controlProps) => <input ref={ref} {...inputProps} {...controlProps} />}
    </FormField>
  );
}

export interface LabeledTextareaProps
  extends TextareaHTMLAttributes<HTMLTextAreaElement>, SharedFormFieldProps {}

export function LabeledTextarea({
  label,
  srOnlyLabel,
  labelledById,
  containerClassName,
  labelClassName,
  hint,
  id,
  ...textareaProps
}: LabeledTextareaProps) {
  return (
    <FormField
      label={label}
      srOnlyLabel={srOnlyLabel}
      labelledById={labelledById}
      containerClassName={containerClassName}
      labelClassName={labelClassName}
      hint={hint}
      id={id}
    >
      {(controlProps) => <textarea {...textareaProps} {...controlProps} />}
    </FormField>
  );
}
