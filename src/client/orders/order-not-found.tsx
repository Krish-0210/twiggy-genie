import { messageFor } from "@/client/messages";
import { LinkButton } from "@/client/ui/button";
import { ReceiptIcon } from "@/client/ui/icons";
import { Card, Page } from "@/client/ui/page";
import styles from "./orders.module.css";

export function OrderNotFoundScreen() {
  const { title, hint } = messageFor("ORDER_NOT_FOUND");
  return (
    <Page title="Track order">
      <Card>
        <div className={styles.empty}>
          <span className={styles.emptyMark}>
            <ReceiptIcon size={32} />
          </span>
          <h2>{title}</h2>
          <p>{hint}</p>
          <LinkButton href="/orders">See your orders</LinkButton>
        </div>
      </Card>
    </Page>
  );
}
