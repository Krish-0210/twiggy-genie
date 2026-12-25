"use client";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { ApiError, request } from "@/client/api";
import { formatCountdown } from "@/client/format";
import { messageFor, type Message } from "@/client/messages";
import { errorsFor, FIELD_ERRORS, isEmail, withoutError, type FieldErrors } from "@/client/profile/changes";
import { DEFAULT_NEXT } from "@/client/safe-next";
import { Button } from "@/client/ui/button";
import { Field } from "@/client/ui/field";
import { Notice } from "@/client/ui/notice";
import { useCountdown } from "@/client/use-countdown";
import { AuthShell } from "./auth-shell";
import styles from "./auth.module.css";
import { PasswordField } from "./password-field";

// Here a 401 does not mean "you are logged out".
const WRONG_PASSWORD: Message = { title: "Wrong email or password", hint: "Check both and try again." };

// next is already checked by the page (safeNextPath).
export function LogInForm({ next }: { next: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<Message | null>(null);
  const [sending, setSending] = useState(false);
  const wait = useCountdown();
  const formRef = useRef<HTMLFormElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);

  function showFieldErrors(found: FieldErrors) {
    flushSync(() => setErrors(found));
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }

  // Every input with an error has the field's name.
  function clearError(field: string) {
    setErrors((current) => withoutError(current, field));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending || wait.secondsLeft > 0) return;

    const found: FieldErrors = {};
    if (!isEmail(email)) found.email = FIELD_ERRORS.email;
    if (!password) found.password = "Enter your password.";
    setFailure(null);
    showFieldErrors(found);
    if (Object.keys(found).length > 0) return;

    setSending(true);
    try {
      // The answer holds the token too: it is ignored, the cookie is all the browser needs.
      await request("/api/auth/login", { method: "POST", body: { email, password }, loginOn401: false });
      window.location.assign(next); // stays "loading" until the next page is there
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      setSending(false);
      const fields = errorsFor(error.fields);
      if (Object.keys(fields).length > 0) return showFieldErrors(fields);
      if (error.code === "TOO_MANY_ATTEMPTS") wait.start(error.retryAfterSeconds ?? 60);
      flushSync(() => setFailure(error.status === 401 ? WRONG_PASSWORD : messageFor(error.code)));
      noticeRef.current?.focus();
    }
  }

  const waiting = wait.secondsLeft > 0;
  return (
    <AuthShell
      title="Log in"
      intro="Good to see you again."
      headline="Your kitchen is as you left it."
      asideOnPhones
      aside={
        <ul className={styles.promises}>
          <li>
            <strong>Your rules hold</strong>
            <span>A dish that breaks your diet or has your allergen is never added.</span>
          </li>
          <li>
            <strong>The full bill first</strong>
            <span>Items, total and address, before anything happens.</span>
          </li>
          <li>
            <strong>You have the last word</strong>
            <span>Nothing is ordered until you say yes.</span>
          </li>
        </ul>
      }
    >
      {/* method="post": a send before the script has loaded must not put the password in the URL. */}
      <form
        ref={formRef}
        className={styles.form}
        method="post"
        noValidate
        onSubmit={submit}
        onChange={(event) => clearError((event.target as Element).getAttribute("name") ?? "")}
      >
        {failure && (
          <Notice ref={noticeRef} tone="error" title={failure.title}>
            {waiting ? (
              // The ticking number is not read out again and again.
              <span aria-live="off" className="numbers">
                Try again in {formatCountdown(wait.secondsLeft * 1000)}.
              </span>
            ) : (
              failure.hint
            )}
          </Notice>
        )}
        <Field
          label="Email"
          name="email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          error={errors.email}
        />
        <PasswordField
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={errors.password}
        />
        <Button type="submit" wide loading={sending} disabled={waiting}>
          Log in
        </Button>
        <p className={styles.switch}>
          New to Twiggy?
          <Link href={next === DEFAULT_NEXT ? "/signup" : `/signup?next=${encodeURIComponent(next)}`}>
            Create an account
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}
