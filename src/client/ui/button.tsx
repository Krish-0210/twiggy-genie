import type { ComponentProps, MouseEvent, ReactNode } from "react";
import Link from "next/link";
import styles from "./button.module.css";
import { SpinnerIcon } from "./icons";

// primary: the one main action of a screen. secondary: other actions. quiet: text only.
// danger: the final step of something that cannot be undone.
export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";

type LookProps = {
  variant?: ButtonVariant;
  wide?: boolean; // as wide as its container
  icon?: ReactNode; // before the text
};

type ButtonProps = ComponentProps<"button"> & LookProps & { loading?: boolean };

// type is "button" by default, so only a button with type="submit" sends a form.
export function Button({ variant, wide, icon, loading = false, className, onClick, children, ...rest }: ButtonProps) {
  // While loading, the button keeps the focus (disabled would lose it), but a click, or Enter in
  // a field of the form, does nothing.
  function handleClick(event: MouseEvent<HTMLButtonElement>) {
    if (loading) event.preventDefault();
    else onClick?.(event);
  }

  return (
    <button
      type="button"
      {...rest}
      className={classNames({ variant, wide, className })}
      aria-disabled={loading || undefined}
      aria-busy={loading || undefined}
      onClick={handleClick}
    >
      <span className={styles.content}>
        {icon}
        {children}
      </span>
      {loading && <SpinnerIcon className={styles.spinner} />}
    </button>
  );
}

type LinkButtonProps = ComponentProps<typeof Link> & LookProps;

// Looks like a Button, but goes to another page.
export function LinkButton({ variant, wide, icon, className, children, ...rest }: LinkButtonProps) {
  return (
    <Link {...rest} className={classNames({ variant, wide, className })}>
      <span className={styles.content}>
        {icon}
        {children}
      </span>
    </Link>
  );
}

function classNames({ variant = "primary", wide, className }: LookProps & { className?: string }) {
  return [styles.button, styles[variant], wide && styles.wide, className].filter(Boolean).join(" ");
}
