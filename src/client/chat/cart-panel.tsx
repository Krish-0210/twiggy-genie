import { formatRupees, showRupeeSign } from "@/client/format";
import { Button } from "@/client/ui/button";
import { AlertIcon, ClockIcon, RefreshIcon } from "@/client/ui/icons";
import { useCounted } from "@/client/use-counted";
import styles from "./cart-panel.module.css";
import { ShownRupees } from "./counted-rupees";
import type { CartOutput } from "./types";

type CartPanelProps = {
  cart: CartOutput | null; // null until it was loaded
  failed: boolean; // the last load failed
  onRetry: () => void;
};

// The cart as a kitchen ticket that hangs from a rail. It can only be read here: every change goes
// through Genie, so the server checks it.
export function CartPanel({ cart, failed, onRetry }: CartPanelProps) {
  const isEmpty = !cart || cart.items.length === 0;
  // Counted here and not in the ticket, so the first dish of an empty cart counts up from zero.
  const total = useCounted(cart?.total ?? null);
  return (
    <div className={styles.panel}>
      <h2 className={styles.title}>Cart</h2>
      <div className={isEmpty ? styles.rail : `${styles.rail} ${styles.inUse}`} aria-hidden="true" />
      {cart && !isEmpty && <Ticket cart={cart} shownTotal={total ?? cart.total} />}
      {cart && isEmpty && !failed && (
        <div className={styles.blank}>
          <p>Nothing here yet</p>
          <p>Dishes appear on this ticket when you ask Genie to add them.</p>
        </div>
      )}
      {failed && (
        <div className={styles.failed}>
          <p>{cart ? "Could not refresh the cart, so this may be old." : "Could not load your cart."}</p>
          <Button variant="secondary" icon={<RefreshIcon size={18} />} onClick={onRetry}>
            Try again
          </Button>
        </div>
      )}
    </div>
  );
}

function Ticket({ cart, shownTotal }: { cart: CartOutput; shownTotal: number }) {
  return (
    <div className={styles.ticket}>
      <h3>{cart.restaurant?.name}</h3>
      <ul className={styles.items}>
        {cart.items.map((item) => (
          <li key={item.dish_id}>
            <span className="numbers">{item.quantity} ×</span>
            <span>{item.name}</span>
            <span className="numbers">{formatRupees(item.line_total)}</span>
          </li>
        ))}
      </ul>
      <div className={styles.sum}>
        <p className={styles.total}>
          <span>Total</span>
          <span className="numbers">
            <ShownRupees amount={cart.total} shown={shownTotal} />
          </span>
        </p>
        {cart.eta_minutes !== null && (
          <p className={styles.fact}>
            <ClockIcon size={18} />
            <span className="numbers">About {cart.eta_minutes} minutes after you order</span>
          </p>
        )}
        {cart.budget_message && (
          <p className={`${styles.fact} ${styles.budget}`}>
            <AlertIcon size={18} />
            <span className="numbers">{showRupeeSign(cart.budget_message)}</span>
          </p>
        )}
      </div>
      <p className={styles.how}>Change it by telling Genie, for example “make it two”.</p>
    </div>
  );
}
