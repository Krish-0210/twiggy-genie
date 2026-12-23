// One cart line as returned in JSON and stored in the preview's items.
export type CartLineSnapshot = {
  dish_id: string;
  name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
};
