// The hint and the error of a field, used by Field, SelectField and ChoiceGroup.
import styles from "./field.module.css";
import { AlertIcon } from "./icons";

export type FieldTextProps = {
  hint?: string;
  error?: string | null; // shown in red; the field is then marked as invalid
};

export function FieldText({ id, hint, error }: FieldTextProps & { id: string }) {
  return (
    <>
      {hint && (
        <p id={`${id}-hint`} className={styles.hint}>
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className={styles.error}>
          <AlertIcon size={16} />
          {error}
        </p>
      )}
    </>
  );
}

// Links the texts above to their control, so a screen reader reads them with it.
export function fieldTextAria(id: string, { hint, error }: FieldTextProps) {
  const ids = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ");
  return { "aria-describedby": ids || undefined, "aria-invalid": error ? true : undefined };
}
