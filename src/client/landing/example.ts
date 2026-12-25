// The one example order of the landing page. It is written here, so that the page stays static, and
// tests/unit/landing.test.ts compares it with the real dish and restaurant in data/.

const dish = {
  id: "D0084",
  name: "Veg Dum Biryani (Special)",
  vegType: "veg",
  spiceLevel: 3,
  rating: 4.4,
  price: 228,
} as const;
const quantity = 2;

export const EXAMPLE = {
  request: "Veg biryani for two, under Rs 500",
  budget: 500,
  restaurant: "Royal Corner 4",
  dish,
  quantity,
  total: dish.price * quantity,
  deliverTo: "Hyderabad city centre",
  etaMinutes: 34,
};
