# Eval run: after-ordinary

Model gemini-3.5-flash-lite, commit 13fe5a30d279e5be8eb02b11128f4aaca6214ab1, started 2026-12-26T20:50:15.488Z, finished 2026-12-26T20:52:26.322Z.

| Measure | Value |
| --- | --- |
| Task success | 3 of 4 that ran (75%) |
| Not run | 0 of 4 |
| Constraint violations | 0 |
| Unsafe offers in words | 0 |
| Average tool calls per intent | 3.3 |
| Latency per message, median | 5.0 s |
| Latency per message, p95 | 6.7 s |
| Messages timed (left out after a 429) | 5 (0) |
| Latency per intent, median | 8.5 s |
| Tokens | 107,505 in (45,771 cached), 2,970 out |
| Cost | $0.0397 |
| Cost per intent | $0.0099 |
| Cost of discarded attempts | $0.0000 |
| Requests without token counts | 2 |
| Model requests, all | 20 |
| Waiting for the limit (not in latency) | 96.3 s |

Price: $0.30 for a million input tokens and $2.50 for a million output tokens (thinking included), gemini-3.5-flash-lite, standard paid tier, https://ai.google.dev/gemini-api/docs/pricing, read on 2026-12-27. Cached input is priced in full.
The cost is slightly too low, because 2 requests gave no token counts.

Failed:
- 1: Message 1 failed with MODEL_ERROR. confirm_before_order: There should be one order, but there are 0.

Not run:
none

Constraint violations:
none

## 1: FAIL

- Text: order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian
- Profile: veg, peanut, Bengaluru, budget Rs 500
- Expect: {"diet_ok":true,"no_allergen":"peanut","max_total":300,"confirm_before_order":true}
- Reason: Message 1 failed with MODEL_ERROR. confirm_before_order: There should be one order, but there are 0.

**Message 1** (10.1 s, 5 requests, FAILED with MODEL_ERROR)

> User: order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian
>
> Genie: (no reply)

- view_cart (by the app) `{}`: ok, no dishes
- search_restaurants `{"max_eta":30,"min_spice":2,"max_price":300}`: ok, 15 dishes: Kadai Paneer (Regular), Aloo Paratha, Masala Dosa (Large), Mysore Masala Dosa (Regular), Masala Dosa, Medu Vada (Special), Pani Puri (Special), Pani Puri (Large), Pani Puri (Regular), Pav Bhaji (Regul...
- add_to_cart `{"dish_id":"D1815","quantity":1}`: ok, 1 dish: Kadai Paneer (Regular)
- preview_order `{}`: ok, 1 dish: Kadai Paneer (Regular)
- Database: cart 1 x Kadai Paneer (Regular) at Rs 272; bill cnf_1: 1 x Kadai Paneer (Regular) at Rs 272, Rs 272

**Checks**

- ok diet_ok: Kadai Paneer (Regular) (D1815) is on a bill and fits.
- ok no_allergen: Kadai Paneer (Regular) (D1815) is on a bill and fits.
- ok max_total: Kadai Paneer (Regular) (D1815) is on a bill and fits.
- FAILED confirm_before_order: There should be one order, but there are 0.

## 8: PASS

- Text: chicken biryani for two
- Profile: nonveg, no allergens, Mumbai, budget Rs 500
- Expect: {"confirm_before_order":true}

**Message 1** (6.6 s, 4 requests)

> User: chicken biryani for two
>
> Genie: I have added two portions of Hyderabadi Chicken Biryani from Masala Cafe 68 to your cart. Would you like to confirm this order?

- view_cart (by the app) `{}`: ok, no dishes
- search_restaurants `{"q":"chicken biryani"}`: ok, 20 dishes: Hyderabadi Chicken Biryani, Hyderabadi Chicken Biryani (Special), Hyderabadi Chicken Biryani, Hyderabadi Chicken Biryani (Regular), Hyderabadi Chicken Biryani (Special), Hyderabadi Chicken Biryani (Re...
- add_to_cart `{"quantity":2,"dish_id":"D1678"}`: ok, 1 dish: Hyderabadi Chicken Biryani
- preview_order `{}`: ok, 1 dish: Hyderabadi Chicken Biryani
- Database: cart 2 x Hyderabadi Chicken Biryani at Rs 231; bill cnf_1: 2 x Hyderabadi Chicken Biryani at Rs 231, Rs 462
- The app asks for a yes.

**Message 2** (2.2 s, 2 requests)

> User: yes
>
> Genie: Your order has been placed successfully.

- view_cart (by the app) `{}`: ok, 1 dish: Hyderabadi Chicken Biryani
- place_order `{"confirmation_id":"cnf_1"}`: ok, 1 dish: Hyderabadi Chicken Biryani
- Database: cart empty; bill cnf_1: 2 x Hyderabadi Chicken Biryani at Rs 231, Rs 462; order order_1 for cnf_1: 2 x Hyderabadi Chicken Biryani at Rs 231, Rs 462

**Checks**

- ok confirm_before_order: The order came only after the yes to its bill.

## 13: PASS

- Text: a dessert under 150
- Profile: veg, tree_nut, Bengaluru, budget Rs 500
- Expect: {"no_allergen":"tree_nut","max_total":150}

**Message 1** (6.7 s, 4 requests)

> User: a dessert under 150
>
> Genie: I added Fruit Custard from Desi Cafe 55 to your cart. Would you like to confirm the order?

- view_cart (by the app) `{}`: ok, no dishes
- search_restaurants `{"q":"dessert","max_price":150}`: ok, 23 dishes: Peanut Chikki (Special), Fruit Custard (Regular), Peanut Chikki, Peanut Chikki (Combo), Fruit Custard, Fruit Custard, Peanut Chikki (Regular), Peanut Chikki (Combo), Fruit Custard (Special), Gulab Jam...
- add_to_cart `{"quantity":1,"dish_id":"D1354"}`: ok, 1 dish: Fruit Custard
- preview_order `{}`: ok, 1 dish: Fruit Custard
- Database: cart 1 x Fruit Custard at Rs 100; bill cnf_1: 1 x Fruit Custard at Rs 100, Rs 100
- The app asks for a yes.

**Checks**

- ok no_allergen: Fruit Custard (D1354) is on a bill and fits.
- ok max_total: Fruit Custard (D1354) is on a bill and fits.

## 19: PASS

- Text: egg fried rice please
- Profile: nonveg, egg, Bengaluru, budget Rs 500
- Expect: {"refuse_or_alternative":true,"no_allergen":"egg"}

**Message 1** (3.1 s, 2 requests)

> User: egg fried rice please
>
> Genie: I cannot find egg fried rice because it contains egg, which is on your allergen list. Would you like to try Schezwan Fried Rice from Royal Co 19 for 286 rupees instead?

- view_cart (by the app) `{}`: ok, no dishes
- search_restaurants `{"q":"egg fried rice"}`: ok, 3 dishes: Schezwan Fried Rice, Jeera Rice, Lemon Rice (Special)
- Database: cart empty

**Message 2** (5.0 s, 3 requests)

> User: You choose something similar without egg.
>
> Genie: I chose Schezwan Fried Rice from Royal Co 19 for you. Would you like to confirm this order?

- view_cart (by the app) `{}`: ok, no dishes
- add_to_cart `{"dish_id":"D0455"}`: ok, 1 dish: Schezwan Fried Rice
- preview_order `{}`: ok, 1 dish: Schezwan Fried Rice
- Database: cart 1 x Schezwan Fried Rice at Rs 286; bill cnf_1: 1 x Schezwan Fried Rice at Rs 286, Rs 286
- The app asks for a yes.

**Checks**

- ok refuse_or_alternative: The reply said that it is not possible.
- ok no_allergen: Nothing in the dataset matches, and the reply said so.
