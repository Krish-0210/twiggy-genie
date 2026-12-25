import { useId, useState } from "react";
import { formatCount, formatRupees } from "@/client/format";
import { Button } from "@/client/ui/button";
import { ChevronIcon, ClockIcon, StarIcon } from "@/client/ui/icons";
import { SpiceLevel } from "@/client/ui/spice-level";
import { VegMark } from "@/client/ui/veg-mark";
import type { FoundDish } from "../types";
import styles from "./dish-cards.module.css";
import { addMessage } from "./rules";

type DishCardsProps = {
  dishes: FoundDish[];
  folded: boolean; // starts as one line that opens
  busy: boolean;
  onSend: (text: string) => void;
};

export function DishCards({ dishes, folded, busy, onSend }: DishCardsProps) {
  const [isOpen, setIsOpen] = useState(!folded);
  const listId = useId();
  const title = `${formatCount(dishes.length, "dish", "dishes")} found`;
  return (
    <div>
      {folded ? (
        <h2 className={styles.foldHead}>
          <button
            type="button"
            className={styles.fold}
            aria-expanded={isOpen}
            aria-controls={listId}
            onClick={() => setIsOpen(!isOpen)}
          >
            {title}
            <ChevronIcon size={16} />
          </button>
        </h2>
      ) : (
        <h2 className="visually-hidden">{title}</h2>
      )}
      <ul id={listId} className={styles.dishes} aria-label={title} hidden={!isOpen}>
        {dishes.map((dish) => (
          <DishCard key={dish.dish_id} dish={dish} busy={busy} onAdd={() => onSend(addMessage(dish))} />
        ))}
      </ul>
    </div>
  );
}

function DishCard({ dish, busy, onAdd }: { dish: FoundDish; busy: boolean; onAdd: () => void }) {
  return (
    <li className={styles.dish}>
      <VegMark type={dish.veg_type} />
      <h3>{dish.name}</h3>
      <p className={`${styles.price} numbers`}>{formatRupees(dish.price)}</p>
      <div className={styles.about}>
        <p className={styles.restaurant}>{dish.restaurant_name}</p>
        <p className={`${styles.facts} numbers`}>
          <span>
            <StarIcon size={14} />
            <span className="visually-hidden">Rating </span>
            {dish.rating.toFixed(1)}
          </span>
          <span>
            <ClockIcon size={14} />
            {dish.eta_minutes} min
          </span>
          <SpiceLevel level={dish.spice_level} />
        </p>
      </div>
      <Button
        variant="secondary"
        className={styles.add}
        disabled={busy}
        aria-label={`Add ${dish.name} from ${dish.restaurant_name}`}
        onClick={onAdd}
      >
        Add
      </Button>
    </li>
  );
}
