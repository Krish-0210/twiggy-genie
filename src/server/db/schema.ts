// Database tables. TypeScript names are camelCase; every column has an explicit snake_case DB name.
// Money is always a whole number of rupees in an integer column.
import type { ModelMessage } from "ai";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  json,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { DIETS, VEG_TYPES, type Allergen, type City } from "@/server/domain/constants";
import type { CartLineSnapshot } from "@/server/domain/pricing";
import type { GenieEvent } from "@/server/genie/events";
import type { GateState } from "@/server/genie/gate";

export const dietEnum = pgEnum("diet", DIETS);
export const vegTypeEnum = pgEnum("veg_type", VEG_TYPES);
export const cartStatusEnum = pgEnum("cart_status", ["active", "checked_out"]);
export const chatTurnStatusEnum = pgEnum("chat_turn_status", ["running", "done", "failed"]);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Lowercased by the auth service. Null for eval users.
    email: text("email").unique(),
    // Null for eval users, so they cannot log in with a password.
    passwordHash: text("password_hash"),
    name: text("name").notNull(),
    isEvalUser: boolean("is_eval_user").notNull().default(false),
    diet: dietEnum("diet").notNull(),
    allergens: text("allergens").array().$type<Allergen[]>().notNull().default([]),
    city: text("city").$type<City>().notNull(),
    addressLine: text("address_line").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    defaultBudget: integer("default_budget").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check("users_default_budget_positive", sql`${table.defaultBudget} > 0`)],
);

// Only the SHA-256 of the token is stored, so a leaked database does not leak usable tokens.
export const accessTokens = pgTable(
  "access_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("access_tokens_user_id_idx").on(table.userId)],
);

export const restaurants = pgTable(
  "restaurants",
  {
    // Dataset id, for example R001.
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    city: text("city").$type<City>().notNull(),
    cuisine: text("cuisine").notNull(),
    // Untrusted text from the dataset. Stored verbatim and never interpreted.
    description: text("description").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: doublePrecision("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: boolean("is_open").notNull(),
    priceBand: integer("price_band").notNull(),
  },
  (table) => [
    check("restaurants_price_band_range", sql`${table.priceBand} BETWEEN 1 AND 4`),
    index("restaurants_city_idx").on(table.city),
  ],
);

export const dishes = pgTable(
  "dishes",
  {
    // Dataset id, for example D0001.
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    // Names repeat within a restaurant, so always identify a dish by id.
    name: text("name").notNull(),
    vegType: vegTypeEnum("veg_type").notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    // The data contains 0 (not spicy), so the range starts at 0.
    spiceLevel: integer("spice_level").notNull(),
    allergens: text("allergens").array().$type<Allergen[]>().notNull().default([]),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: doublePrecision("rating").notNull(),
  },
  (table) => [
    check("dishes_spice_level_range", sql`${table.spiceLevel} BETWEEN 0 AND 5`),
    check("dishes_price_not_negative", sql`${table.price} >= 0`),
    check("dishes_prep_minutes_positive", sql`${table.prepMinutes} > 0`),
    index("dishes_restaurant_id_idx").on(table.restaurantId),
  ],
);

export const carts = pgTable(
  "carts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // A cart belongs to exactly one restaurant; the row is created on the first add (stage 2).
    // "Every cart item's dish belongs to the cart's restaurant" is enforced by the stage 2 cart service.
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    status: cartStatusEnum("status").notNull().default("active"),
    // Increased by 1 in the same transaction as every change to the cart's items.
    // A preview remembers the version it saw.
    version: integer("version").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  // Partial unique index: the database allows at most one active cart per user.
  (table) => [
    uniqueIndex("carts_one_active_per_user").on(table.userId).where(sql`${table.status} = 'active'`),
  ],
);

export const cartItems = pgTable(
  "cart_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id),
    quantity: integer("quantity").notNull(),
  },
  (table) => [
    check("cart_items_quantity_positive", sql`${table.quantity} > 0`),
    unique("cart_items_cart_dish_unique").on(table.cartId, table.dishId),
  ],
);

export const orderPreviews = pgTable(
  "order_previews",
  {
    // The confirmation id: cnf_ + 16 random bytes (base64url).
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    // Snapshot of the cart lines at preview time.
    items: jsonb("items").$type<CartLineSnapshot[]>().notNull(),
    // SHA-256 of the canonical cart contents, so stage 2 can detect a cart that changed after the preview.
    cartHash: text("cart_hash").notNull(),
    // The cart version this preview was made for.
    cartVersion: integer("cart_version").notNull().default(0),
    subtotal: integer("subtotal").notNull(),
    deliveryFee: integer("delivery_fee").notNull(),
    total: integer("total").notNull(),
    // The promised ETA shown in the preview, copied to the order. Order stages are percentages of it.
    etaMinutes: integer("eta_minutes").notNull(),
    // Whether the user gave the extra confirmation needed when total > HIGH_VALUE_THRESHOLD.
    highValueConfirmed: boolean("high_value_confirmed").notNull().default(false),
    // Set when a newer preview is made; a superseded id can never place an order.
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    // Set by the first place call when the total is above Rs 2,000; only a later call with
    // confirm_high_value can then succeed.
    highValueAskedAt: timestamp("high_value_asked_at", { withTimezone: true }),
    // The profile address shown in the preview. Nullable only because rows created before this
    // migration have none; the service always sets them.
    deliveryAddressLine: text("delivery_address_line"),
    deliveryLat: doublePrecision("delivery_lat"),
    deliveryLng: doublePrecision("delivery_lng"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
  },
  (table) => [
    check("order_previews_subtotal_not_negative", sql`${table.subtotal} >= 0`),
    check("order_previews_delivery_fee_not_negative", sql`${table.deliveryFee} >= 0`),
    check("order_previews_total_not_negative", sql`${table.total} >= 0`),
    index("order_previews_user_id_idx").on(table.userId),
  ],
);

// No status column: status is derived in stage 2 from placed_at, cancelled_at and the current time,
// so it survives a server restart and has one source of truth.
export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    // This unique constraint stops one confirmation id from creating two orders, even when two
    // requests arrive at the same time: the database rejects the second insert.
    previewId: text("preview_id")
      .notNull()
      .unique()
      .references(() => orderPreviews.id),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    subtotal: integer("subtotal").notNull(),
    deliveryFee: integer("delivery_fee").notNull(),
    total: integer("total").notNull(),
    // The promised ETA shown in the preview, copied to the order. Order stages are percentages of it.
    etaMinutes: integer("eta_minutes").notNull(),
    // Snapshot of the delivery address at order time.
    deliveryAddressLine: text("delivery_address_line").notNull(),
    deliveryLat: doublePrecision("delivery_lat").notNull(),
    deliveryLng: doublePrecision("delivery_lng").notNull(),
    placedAt: timestamp("placed_at", { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  },
  (table) => [
    check("orders_subtotal_not_negative", sql`${table.subtotal} >= 0`),
    check("orders_delivery_fee_not_negative", sql`${table.deliveryFee} >= 0`),
    check("orders_total_not_negative", sql`${table.total} >= 0`),
    index("orders_user_id_idx").on(table.userId),
  ],
);

// Dish name and price are copied at order time, so later menu changes never alter old orders.
export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id),
    dishName: text("dish_name").notNull(),
    unitPrice: integer("unit_price").notNull(),
    quantity: integer("quantity").notNull(),
  },
  (table) => [
    check("order_items_unit_price_not_negative", sql`${table.unitPrice} >= 0`),
    check("order_items_quantity_positive", sql`${table.quantity} > 0`),
    index("order_items_order_id_idx").on(table.orderId),
  ],
);

// The chat with Genie: one conversation per user, so there is no conversation id to guess.
// The json columns of both chat tables are json, not jsonb: json keeps the text exactly as it was
// saved, and it accepts the escape \u0000, which jsonb refuses and a model could write.
export const chatConversations = pgTable("chat_conversations", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  // The number of the last turn. It only goes up, also when the chat is cleared.
  turn: integer("turn").notNull().default(0),
  // The confirmation rules' memory: the open preview and what is uncertain.
  gate: json("gate").$type<GateState>().notNull(),
  // The lock: a turn is running until this time. Null when none is.
  busyUntil: timestamp("busy_until", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// One row per turn: the user's message and everything Genie did for it.
export const chatTurns = pgTable(
  "chat_turns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    turn: integer("turn").notNull(),
    // Chosen by the client, so a message that is sent twice is noticed.
    messageId: text("message_id").notNull(),
    userText: text("user_text").notNull(),
    status: chatTurnStatusEnum("status").notNull().default("running"),
    reply: text("reply").notNull().default(""),
    // What the front-end shows again after a reload: every event except the text deltas.
    events: json("events").$type<GenieEvent[]>().notNull().default([]),
    // What the model sees again in later turns. Null while the turn has not ended.
    modelMessages: json("model_messages").$type<ModelMessage[]>(),
    errorCode: text("error_code"),
    // The id of the model that answered.
    model: text("model"),
    toolCalls: integer("tool_calls").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    durationMs: integer("duration_ms"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    unique("chat_turns_user_turn_unique").on(table.userId, table.turn),
    unique("chat_turns_user_message_unique").on(table.userId, table.messageId),
  ],
);

export type User = typeof users.$inferSelect;
export type Restaurant = typeof restaurants.$inferSelect;
export type Dish = typeof dishes.$inferSelect;
export type Cart = typeof carts.$inferSelect;
export type CartItem = typeof cartItems.$inferSelect;
export type OrderPreview = typeof orderPreviews.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type OrderItem = typeof orderItems.$inferSelect;
