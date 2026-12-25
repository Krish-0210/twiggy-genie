"use client";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ApiError, request } from "@/client/api";
import { messageFor, type Message } from "@/client/messages";
import { Button } from "@/client/ui/button";
import { Field } from "@/client/ui/field";
import { LogOutIcon } from "@/client/ui/icons";
import { Notice } from "@/client/ui/notice";
import { Card, Page } from "@/client/ui/page";
import type { ProfileJson } from "@/server/services/profile";
import { AddressSection } from "./address-section";
import { draftErrors, draftFrom, errorsFor, profileChanges, type Draft, type FieldErrors, type SavedProfile } from "./changes";
import { AllergenField, BudgetField, DietField } from "./food-fields";
import styles from "./profile.module.css";

export function ProfileScreen({ profile }: { profile: SavedProfile }) {
  const [saved, setSaved] = useState(profile);
  const [draft, setDraft] = useState(() => draftFrom(profile));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [result, setResult] = useState<Message | "saved" | null>(null);
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const noticeRef = useRef<HTMLDivElement>(null);

  // A draft with a mistake also counts, so that Save can point at it.
  const dirty =
    Object.keys(draftErrors(saved, draft)).length > 0 || Object.keys(profileChanges(saved, draft)).length > 0;

  function edit(changes: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...changes }));
    setErrors({});
    setResult(null);
  }

  function showFieldErrors(found: FieldErrors) {
    flushSync(() => setErrors(found));
    const field = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: "center" }); // clear of the save bar
  }

  function showResult(next: Message | "saved") {
    flushSync(() => setResult(next));
    noticeRef.current?.focus();
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || !dirty) return;
    const found = draftErrors(saved, draft);
    if (Object.keys(found).length > 0) return showFieldErrors(found);

    setSaving(true);
    try {
      const updated = await request<ProfileJson>("/api/profile", {
        method: "PATCH",
        body: profileChanges(saved, draft),
      });
      setSaved(updated);
      setDraft(draftFrom(updated));
      setSaving(false);
      router.refresh(); // so that going back to this page does not show the old values
      showResult("saved");
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      setSaving(false);
      const fields = errorsFor(error.fields);
      if (Object.keys(fields).length > 0) return showFieldErrors(fields);
      showResult(messageFor(error.code));
    }
  }

  return (
    <Page title="Profile" intro="Genie checks every dish against this before it goes in your cart.">
      <form ref={formRef} className={styles.form} method="post" noValidate onSubmit={save}>
        <Section title="Account">
          <div className={styles.who}>
            <span className={styles.initial} aria-hidden="true">
              {Array.from(saved.name)[0]?.toUpperCase()}
            </span>
            <div>
              <p className={styles.whoName}>{saved.name}</p>
              <p className={styles.email}>{saved.email}</p>
            </div>
          </div>
          <Field
            label="Name"
            name="name"
            autoComplete="name"
            value={draft.name}
            onChange={(event) => edit({ name: event.target.value })}
            error={errors.name}
          />
        </Section>
        <Section title="Delivery">
          <AddressSection saved={saved} draft={draft} errors={errors} onChange={edit} />
        </Section>
        <Section title="Food">
          <DietField value={draft.diet} onChange={(diet) => edit({ diet })} error={errors.diet} />
          <AllergenField
            values={draft.allergens}
            onChange={(allergens) => edit({ allergens })}
            error={errors.allergens}
          />
        </Section>
        <Section title="Budget">
          <BudgetField value={draft.budget} onChange={(budget) => edit({ budget })} error={errors.default_budget} />
        </Section>

        {result && result !== "saved" && (
          <Notice ref={noticeRef} tone="error" title={result.title}>
            {result.hint}
          </Notice>
        )}
        {result === "saved" && (
          <Notice ref={noticeRef} tone="success" title="Saved">
            Genie uses this from your next message.
          </Notice>
        )}

        {/* Appears with the first change and stays at the bottom of the screen. */}
        {dirty && (
          <div className={styles.saveBar}>
            <p>Unsaved changes</p>
            <div className={styles.saveActions}>
              <Button
                variant="quiet"
                disabled={saving}
                onClick={() => {
                  setDraft(draftFrom(saved));
                  setErrors({});
                  setResult(null);
                }}
              >
                Discard
              </Button>
              <Button type="submit" loading={saving}>
                Save changes
              </Button>
            </div>
          </div>
        )}
      </form>
      <LogOut />
    </Page>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <section className={styles.section}>
        <h2>{title}</h2>
        {children}
      </section>
    </Card>
  );
}

function LogOut() {
  const [leaving, setLeaving] = useState(false);
  const [failure, setFailure] = useState<Message | null>(null);

  async function logOut() {
    setLeaving(true);
    setFailure(null);
    try {
      await request("/api/auth/logout", { method: "POST" });
      // A full load, so nothing of the session stays in memory.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/");
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      setLeaving(false);
      setFailure(messageFor(error.code));
    }
  }

  return (
    <div className={styles.logOut}>
      {failure && (
        <Notice tone="error" title={failure.title}>
          {failure.hint}
        </Notice>
      )}
      <Button variant="secondary" icon={<LogOutIcon />} loading={leaving} onClick={logOut}>
        Log out
      </Button>
    </div>
  );
}
