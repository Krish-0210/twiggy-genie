import { useState, type ComponentProps } from "react";
import { Button } from "@/client/ui/button";
import { Field } from "@/client/ui/field";

type PasswordFieldProps = Omit<ComponentProps<typeof Field>, "type" | "label" | "end">;

export function PasswordField(props: PasswordFieldProps) {
  const [shown, setShown] = useState(false);
  return (
    <Field
      {...props}
      label="Password"
      name="password"
      type={shown ? "text" : "password"}
      autoCapitalize="none"
      spellCheck={false}
      end={
        <Button variant="quiet" aria-label={shown ? "Hide password" : "Show password"} onClick={() => setShown(!shown)}>
          {shown ? "Hide" : "Show"}
        </Button>
      }
    />
  );
}
