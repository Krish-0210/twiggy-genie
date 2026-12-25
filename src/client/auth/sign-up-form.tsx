"use client";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { ApiError, request } from "@/client/api";
import { formatRupees } from "@/client/format";
import { messageFor, type Message } from "@/client/messages";
import {
  errorsFor,
  FIELD_ERRORS,
  isEmail,
  isName,
  parseBudget,
  withoutError,
  type FieldErrors,
} from "@/client/profile/changes";
import {
  ALLERGEN_LABELS,
  AllergenField,
  BudgetField,
  CityField,
  DIET_OPTIONS,
  DietField,
} from "@/client/profile/food-fields";
import { DEFAULT_NEXT, loginPath } from "@/client/safe-next";
import { Button } from "@/client/ui/button";
import { Field } from "@/client/ui/field";
import { Notice } from "@/client/ui/notice";
import { CITIES, DEFAULT_BUDGET, type Allergen, type City, type Diet } from "@/server/domain/constants";
import { AuthShell } from "./auth-shell";
import styles from "./auth.module.css";
import { PasswordField } from "./password-field";

// next is already checked by the page (safeNextPath).
export function SignUpForm({ next }: { next: string }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [city, setCity] = useState<City>(CITIES[0]);
  const [diet, setDiet] = useState<Diet>("veg");
  const [allergens, setAllergens] = useState<Allergen[]>([]);
  const [budget, setBudget] = useState(String(DEFAULT_BUDGET));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<Message | null>(null);
  const [sending, setSending] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);

  const loginHref = next === DEFAULT_NEXT ? "/login" : loginPath(next);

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
    if (sending) return;

    const amount = parseBudget(budget);
    const found: FieldErrors = {};
    if (!isName(name)) found.name = FIELD_ERRORS.name;
    if (!isEmail(email)) found.email = FIELD_ERRORS.email;
    if (password.length < 8) found.password = FIELD_ERRORS.password;
    if (amount === null) found.default_budget = FIELD_ERRORS.default_budget;
    setFailure(null);
    showFieldErrors(found);
    if (Object.keys(found).length > 0) return;

    setSending(true);
    try {
      // The answer holds the token too: it is ignored, the cookie is all the browser needs.
      await request("/api/auth/signup", {
        method: "POST",
        body: { name, email, password, city, diet, allergens, default_budget: amount },
      });
      window.location.assign(next); // stays "loading" until the next page is there
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      setSending(false);
      if (error.code === "CONFLICT") return showFieldErrors({ email: messageFor("CONFLICT").title + "." });
      const fields = errorsFor(error.fields);
      if (Object.keys(fields).length > 0) return showFieldErrors(fields);
      flushSync(() => setFailure(messageFor(error.code)));
      noticeRef.current?.focus();
    }
  }

  const amount = parseBudget(budget);
  return (
    <AuthShell
      title="Create your account"
      intro="Two short parts, about a minute."
      headline="Say it once. Genie keeps to it."
      aside={
        <div className={styles.rules}>
          <h2>Your house rules</h2>
          <dl>
            <div>
              <dt>Delivering in</dt>
              <dd>{city}</dd>
            </div>
            <div>
              <dt>You eat</dt>
              <dd>{DIET_OPTIONS.find((option) => option.value === diet)?.label}</dd>
            </div>
            <div>
              <dt>Never served</dt>
              <dd>{allergens.map((allergen) => ALLERGEN_LABELS[allergen]).join(", ") || "No allergens picked"}</dd>
            </div>
            <div>
              <dt>Warn me above</dt>
              <dd className="numbers">{amount === null ? "Not set" : formatRupees(amount)}</dd>
            </div>
          </dl>
        </div>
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
            {failure.hint}
          </Notice>
        )}
        <section className={styles.group}>
          <h2>You</h2>
          <Field
            label="Name"
            name="name"
            autoComplete="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            error={errors.name}
          />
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
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            hint={errors.password ? undefined : "At least 8 characters"}
            error={errors.password}
          />
        </section>
        <section className={styles.group}>
          <h2>How you eat</h2>
          <CityField value={city} onChange={setCity} hint="Genie searches restaurants here." error={errors.city} />
          <DietField value={diet} onChange={setDiet} error={errors.diet} />
          <AllergenField values={allergens} onChange={setAllergens} error={errors.allergens} />
          <BudgetField
            value={budget}
            onChange={(text) => {
              setBudget(text);
              clearError("default_budget"); // the quick picks are not the input with the error
            }}
            error={errors.default_budget}
          />
        </section>
        <Button type="submit" wide loading={sending}>
          Create account
        </Button>
        <p className={styles.switch}>
          Already have an account?
          <Link href={loginHref}>Log in</Link>
        </p>
      </form>
    </AuthShell>
  );
}
