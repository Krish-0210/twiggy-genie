// Text input and select, each with a label that is always visible.
import { useId, type ComponentProps, type ReactNode } from "react";
import styles from "./field.module.css";
import { FieldText, fieldTextAria, type FieldTextProps } from "./field-text";
import { ChevronIcon } from "./icons";

type LabelProps = FieldTextProps & { label: string };

type FieldProps = Omit<ComponentProps<"input">, "id" | "prefix"> &
  LabelProps & {
    prefix?: string; // a unit before the text, such as "Rs"
    end?: ReactNode; // a small button inside the box, such as "Show" for a password
  };

export function Field({ label, hint, error, prefix, end, ...input }: FieldProps) {
  const id = useId();
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <div className={styles.box}>
        {prefix && (
          <span className={styles.prefix} aria-hidden="true">
            {prefix}
          </span>
        )}
        <input {...input} {...fieldTextAria(id, { hint, error })} id={id} className={styles.control} />
        {end}
      </div>
      <FieldText id={id} hint={hint} error={error} />
    </div>
  );
}

type SelectFieldProps = Omit<ComponentProps<"select">, "id"> & LabelProps;

// children are <option> elements.
export function SelectField({ label, hint, error, ...select }: SelectFieldProps) {
  const id = useId();
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <div className={styles.box}>
        <select {...select} {...fieldTextAria(id, { hint, error })} id={id} className={styles.control} />
        <ChevronIcon className={styles.chevron} />
      </div>
      <FieldText id={id} hint={hint} error={error} />
    </div>
  );
}
