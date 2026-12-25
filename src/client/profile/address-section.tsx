// Where the food goes: city, one line of address and the pin. Coordinates are never shown.
import { useState } from "react";
import type { Message } from "@/client/messages";
import { Button } from "@/client/ui/button";
import { Field } from "@/client/ui/field";
import { LocateIcon, PinIcon } from "@/client/ui/icons";
import { Notice } from "@/client/ui/notice";
import { FAR_KM, isFarFromCity, pinLabel, pinPoint, type Draft, type FieldErrors, type SavedProfile } from "./changes";
import { CityField } from "./food-fields";
import styles from "./profile.module.css";

// By GeolocationPositionError.code: 1 denied, 2 unavailable, 3 timeout.
const LOCATION_PROBLEMS: Record<number, Message> = {
  1: { title: "Location access is blocked", hint: "Allow it in your browser, or use the city centre." },
  2: { title: "Your location is not available", hint: "Try again later, or use the city centre." },
  3: { title: "Finding you took too long", hint: "Try again, or use the city centre." },
};

// The answer to "Use my location" can come up below the screen or behind the save bar.
function showWhole(notice: HTMLElement | null) {
  notice?.scrollIntoView({ block: "center" });
}

type AddressSectionProps = {
  saved: SavedProfile;
  draft: Draft;
  errors: FieldErrors;
  onChange: (changes: Partial<Draft>) => void;
};

export function AddressSection({ saved, draft, errors, onChange }: AddressSectionProps) {
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState<Message | null>(null);

  const newCity = draft.city !== saved.city;
  const label = pinLabel(saved, draft);
  const far = isFarFromCity(pinPoint(saved, draft), draft.city);

  // The browser asks for permission only now, after a click.
  function useMyLocation() {
    setProblem(null);
    if (!navigator.geolocation) return setProblem(LOCATION_PROBLEMS[2]);
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocating(false);
        onChange({ pin: { kind: "location", lat: coords.latitude, lng: coords.longitude } });
      },
      (error) => {
        setLocating(false);
        setProblem(LOCATION_PROBLEMS[error.code] ?? LOCATION_PROBLEMS[2]);
      },
      { timeout: 10_000, maximumAge: 60_000 },
    );
  }

  function useCityCentre() {
    setProblem(null);
    onChange({ pin: { kind: "centre" } });
  }

  return (
    <>
      <CityField
        value={draft.city}
        onChange={(city) => onChange({ city })}
        hint={
          newCity
            ? `New city: unless you change the address, it moves to ${draft.city} city centre.`
            : "Genie searches restaurants here."
        }
        error={errors.city}
      />
      <Field
        label="Address"
        name="address"
        autoComplete="street-address"
        maxLength={200}
        value={draft.line ?? (newCity ? "" : saved.address.line)}
        placeholder={newCity ? `${draft.city} city centre` : "Flat, building, street, area"}
        onChange={(event) => onChange({ line: event.target.value })}
        error={errors.address}
      />
      <div className={styles.pin}>
        <p className={styles.pinState} role="status">
          <PinIcon />
          <span>
            Delivery pin: <strong>{label}</strong>
          </span>
        </p>
        <div className={styles.pinActions}>
          <Button variant="secondary" icon={<LocateIcon />} loading={locating} onClick={useMyLocation}>
            Use my location
          </Button>
          {label !== "City centre" && (
            <Button variant="quiet" onClick={useCityCentre}>
              Use city centre
            </Button>
          )}
        </div>
      </div>
      {problem && (
        <Notice ref={showWhole} tone="error" title={problem.title}>
          {problem.hint}
        </Notice>
      )}
      {far && (
        <Notice ref={draft.pin.kind === "location" ? showWhole : undefined} title={`This pin is more than ${FAR_KM} km from ${draft.city}`}>
          Restaurants there may be very far from you. You can keep it, or use the city centre.
        </Notice>
      )}
    </>
  );
}
