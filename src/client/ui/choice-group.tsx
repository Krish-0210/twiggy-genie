// A group of choices: one answer (radio buttons) or several (checkboxes). They are real inputs,
// so Tab, arrow keys and Space work as usual.
import { useId } from "react";
import styles from "./choice-group.module.css";
import { FieldText, fieldTextAria, type FieldTextProps } from "./field-text";
import { CheckIcon } from "./icons";

export type Choice<T extends string> = {
  value: T;
  label: string;
  hint?: string; // one line that explains it; the choices then become a list of rows
};

type GroupProps<T extends string> = FieldTextProps & {
  legend: string;
  options: readonly Choice<T>[];
  disabled?: boolean;
};

type ChoiceGroupProps<T extends string> = GroupProps<T> & {
  value: T | null; // null: nothing chosen yet
  onChange: (value: T) => void;
};

export function ChoiceGroup<T extends string>({ value, onChange, ...group }: ChoiceGroupProps<T>) {
  return <Choices {...group} type="radio" isChosen={(option) => option === value} onToggle={onChange} />;
}

type MultiChoiceGroupProps<T extends string> = GroupProps<T> & {
  values: readonly T[];
  onChange: (values: T[]) => void; // always in the order of options
};

export function MultiChoiceGroup<T extends string>({ values, onChange, ...group }: MultiChoiceGroupProps<T>) {
  function toggle(changed: T) {
    const chosen = group.options.map((option) => option.value);
    onChange(chosen.filter((option) => values.includes(option) !== (option === changed)));
  }
  return <Choices {...group} type="checkbox" isChosen={(option) => values.includes(option)} onToggle={toggle} />;
}

type ChoicesProps<T extends string> = GroupProps<T> & {
  type: "radio" | "checkbox";
  isChosen: (value: T) => boolean;
  onToggle: (value: T) => void;
};

function Choices<T extends string>(props: ChoicesProps<T>) {
  const { legend, options, disabled, type, isChosen, onToggle, hint, error } = props;
  const id = useId();
  const asRows = options.some((option) => option.hint);
  // aria-invalid is not allowed on a fieldset; the error text is linked to it instead.
  const { "aria-describedby": describedBy } = fieldTextAria(id, { hint, error });

  return (
    <fieldset className={styles.group} disabled={disabled} aria-describedby={describedBy}>
      <legend className={styles.legend}>{legend}</legend>
      <div className={asRows ? styles.rows : styles.chips}>
        {options.map((option) => (
          <label key={option.value} className={asRows ? styles.row : styles.chip}>
            <input
              type={type}
              name={id}
              value={option.value}
              checked={isChosen(option.value)}
              onChange={() => onToggle(option.value)}
              className={styles.input}
            />
            <span className={type === "radio" ? styles.dot : styles.tick} aria-hidden="true">
              {type === "checkbox" && <CheckIcon size={12} />}
            </span>
            <span>
              <span className={styles.name}>{option.label}</span>
              {option.hint && <span className={styles.meaning}>{option.hint}</span>}
            </span>
          </label>
        ))}
      </div>
      <FieldText id={id} hint={hint} error={error} />
    </fieldset>
  );
}
