import { formatRupees } from "@/client/format";
import { ArrowUpIcon, StarIcon } from "@/client/ui/icons";
import { SpiceLevel } from "@/client/ui/spice-level";
import { VegMark } from "@/client/ui/veg-mark";
import styles from "./ask-demo.module.css";
import { EXAMPLE } from "./example";
import { CountUp } from "./text/count-up";
import { Slide } from "./text/slide";

// A sample request being typed, and the dish it finds. typed: how many letters are there already.
// The rest is in the page too, only see-through, so the box never changes its size.
// counted: how much of the price is counted, 0..1.
export function AskDemo({ typed, counted }: { typed: number; counted: number }) {
  const { request, dish, restaurant, etaMinutes } = EXAMPLE;
  return (
    <figure className={styles.demo}>
      <figcaption className="visually-hidden">Example of a request and the dish Genie finds</figcaption>
      <Slide>
        <p className={styles.composer}>
          <span className="visually-hidden">{request}</span>
          <span aria-hidden="true" className={styles.request}>
            {request.slice(0, typed)}
            <span className={styles.caret} />
            <span className={styles.rest}>{request.slice(typed)}</span>
          </span>
          <span className={styles.send}>
            <ArrowUpIcon />
          </span>
        </p>
      </Slide>
      <div className={styles.answer} data-answer data-later>
        <span className={styles.line} data-line="y" aria-hidden="true" />
        <Slide>
          <div className={styles.dish}>
            <p className={styles.from}>Genie finds, at {restaurant} in Hyderabad</p>
            <p className={styles.name}>
              <VegMark type={dish.vegType} />
              {dish.name}
            </p>
            <p className={`${styles.price} numbers`}>
              <CountUp text={formatRupees(dish.price)} share={counted} />
            </p>
            <p className={`${styles.facts} numbers`}>
              <SpiceLevel level={dish.spiceLevel} />
              <span className={styles.rating}>
                <StarIcon size={16} />
                {dish.rating}
                <span className="visually-hidden">out of 5</span>
              </span>
              <span>about {etaMinutes} min</span>
            </p>
          </div>
        </Slide>
      </div>
    </figure>
  );
}
