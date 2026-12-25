import Link from "next/link";
import { formatRupees } from "@/client/format";
import { ReceiptIcon } from "@/client/ui/icons";
import type { PreviewOutput } from "../types";
import styles from "./closed-preview.module.css";
import type { ClosedText } from "./rules";

// A preview that is over, as one quiet line. Without why, the chat has already gone on: to the
// second check, or to the placed order.
export function ClosedPreview({ preview, why }: { preview: PreviewOutput; why?: ClosedText }) {
  return (
    <div className={styles.closed}>
      <ReceiptIcon />
      <p>
        <span className={styles.what}>
          {why ? "" : "Preview: "}
          {preview.restaurant.name}, {formatRupees(preview.total)}
          {why && "."}
        </span>{" "}
        {why?.text} {why?.seeOrders && <Link href="/orders">Open Orders</Link>}
      </p>
    </div>
  );
}
