import { formatRupees } from "@/client/format";
import { useCounted } from "@/client/use-counted";

// A sum of money on its way to a new value. A screen reader gets the real amount at once.
export function ShownRupees({ amount, shown }: { amount: number; shown: number }) {
  if (shown === amount) return formatRupees(amount);
  return (
    <>
      <span className="visually-hidden">{formatRupees(amount)}</span>
      <span aria-hidden="true">{formatRupees(shown)}</span>
    </>
  );
}

export function CountedRupees({ amount }: { amount: number }) {
  return <ShownRupees amount={amount} shown={useCounted(amount) ?? amount} />;
}
