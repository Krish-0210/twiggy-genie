// The questions about food, shared by sign up and profile.
import { formatRupees } from "@/client/format";
import { ChoiceGroup, MultiChoiceGroup, type Choice } from "@/client/ui/choice-group";
import { Field, SelectField } from "@/client/ui/field";
import { ALLERGENS, CITIES, type Allergen, type City, type Diet } from "@/server/domain/constants";
import styles from "./food-fields.module.css";

export const DIET_OPTIONS: Choice<Diet>[] = [
  { value: "veg", label: "Vegetarian", hint: "No meat, fish or egg" },
  { value: "jain", label: "Jain", hint: "Vegetarian, without onion, garlic or roots" },
  { value: "eggetarian", label: "Eggetarian", hint: "Vegetarian, and eggs are fine" },
  { value: "nonveg", label: "Non-vegetarian", hint: "Everything" },
];

export const ALLERGEN_LABELS: Record<Allergen, string> = {
  dairy: "Dairy",
  gluten: "Gluten",
  soy: "Soy",
  peanut: "Peanut",
  tree_nut: "Tree nuts",
  egg: "Egg",
  shellfish: "Shellfish",
};

const ALLERGEN_OPTIONS = ALLERGENS.map((value) => ({ value, label: ALLERGEN_LABELS[value] }));
const BUDGET_PICKS = ["300", "500", "800"];
const BUDGET_OPTIONS = BUDGET_PICKS.map((value) => ({ value, label: formatRupees(Number(value)) }));

type CityFieldProps = { value: City; onChange: (city: City) => void; hint?: string; error?: string };

export function CityField({ value, onChange, hint, error }: CityFieldProps) {
  return (
    <SelectField
      label="City"
      name="city"
      value={value}
      onChange={(event) => onChange(event.target.value as City)}
      hint={hint}
      error={error}
    >
      {CITIES.map((city) => (
        <option key={city} value={city}>
          {city}
        </option>
      ))}
    </SelectField>
  );
}

type DietFieldProps = { value: Diet; onChange: (diet: Diet) => void; error?: string };

export function DietField({ value, onChange, error }: DietFieldProps) {
  return <ChoiceGroup legend="Diet" options={DIET_OPTIONS} value={value} onChange={onChange} error={error} />;
}

type AllergenFieldProps = { values: Allergen[]; onChange: (values: Allergen[]) => void; error?: string };

export function AllergenField({ values, onChange, error }: AllergenFieldProps) {
  return (
    <MultiChoiceGroup
      legend="Allergens"
      options={ALLERGEN_OPTIONS}
      values={values}
      onChange={onChange}
      hint="Genie never adds a dish that contains one of these."
      error={error}
    />
  );
}

type BudgetFieldProps = { value: string; onChange: (text: string) => void; error?: string };

// Three quick picks and a box for any other amount; both change the same value.
export function BudgetField({ value, onChange, error }: BudgetFieldProps) {
  return (
    <div className={styles.budget}>
      <ChoiceGroup
        legend="Default budget for an order"
        options={BUDGET_OPTIONS}
        value={BUDGET_PICKS.includes(value) ? value : null}
        onChange={onChange}
      />
      <Field
        label="Amount in rupees"
        name="default_budget"
        prefix="Rs"
        inputMode="numeric"
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        hint="Genie warns you above this. It never blocks an order."
        error={error}
      />
    </div>
  );
}
