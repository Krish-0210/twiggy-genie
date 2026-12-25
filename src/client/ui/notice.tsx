import type { ReactNode, Ref } from "react";
import { AlertIcon, CheckIcon, InfoIcon } from "./icons";
import styles from "./notice.module.css";

type NoticeProps = {
  tone?: "info" | "success" | "error";
  title: string;
  children?: ReactNode; // what to do now
  action?: ReactNode; // a Button or LinkButton
  ref?: Ref<HTMLDivElement>; // call ref.current.focus() to take the user to it
};

const ICONS = { info: InfoIcon, success: CheckIcon, error: AlertIcon };

// A message about the whole form or screen. Screen readers read it as soon as it appears.
// With messageFor: <Notice tone="error" title={message.title}>{message.hint}</Notice>
export function Notice({ tone = "info", title, children, action, ref }: NoticeProps) {
  const ToneIcon = ICONS[tone];
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role={tone === "error" ? "alert" : "status"}
      className={`${styles.notice} ${styles[tone]}`}
    >
      <ToneIcon className={styles.icon} />
      <div className={styles.text}>
        <p className={styles.title}>{title}</p>
        {children && <div className={styles.body}>{children}</div>}
      </div>
      {action && <div className={styles.action}>{action}</div>}
    </div>
  );
}
