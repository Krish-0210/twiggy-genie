// The cart as the panel shows it. It is only shown: every change is made by Genie on the server.
import { useCallback, useRef, useState } from "react";
import { ApiError, request } from "@/client/api";
import type { CartOutput } from "./types";

export function useCart() {
  const [cart, setCart] = useState<CartOutput | null>(null); // null until it was loaded once
  const [failed, setFailed] = useState(false); // the last load failed, so cart may be old
  const latest = useRef(0); // counts loads and events, so a slow answer cannot replace a newer cart

  const showCart = useCallback((next: CartOutput) => {
    latest.current += 1;
    setCart(next);
    setFailed(false);
  }, []);

  const loadCart = useCallback(async () => {
    latest.current += 1;
    const mine = latest.current;
    try {
      const loaded = await request<CartOutput>("/api/cart");
      if (latest.current === mine) showCart(loaded);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (latest.current === mine) setFailed(true);
    }
  }, [showCart]);

  return { cart, failed, showCart, loadCart };
}
