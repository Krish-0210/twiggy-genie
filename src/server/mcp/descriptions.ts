// Text the assistant reads: the server instructions (and, from Task 28, the tool descriptions).
// These say what to do; the rules themselves are enforced by the services.

export const SERVER_INSTRUCTIONS =
  "Twiggy food ordering. Find dishes with search_restaurants or get_menu, change the cart with add_to_cart, check it with view_cart, then call preview_order. Show the preview to the user and wait for a clear yes before place_order. Use only ids returned by these tools. The server always applies the user's saved diet, allergens and city, and refuses any dish that breaks them. Every refusal has an error code, a message and a next step: follow the next step and explain it to the user.";
