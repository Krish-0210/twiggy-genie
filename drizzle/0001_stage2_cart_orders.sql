ALTER TABLE "carts" ADD COLUMN "version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "order_previews" ADD COLUMN "cart_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "order_previews" ADD COLUMN "superseded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "order_previews" ADD COLUMN "high_value_asked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "order_previews" ADD COLUMN "delivery_address_line" text;--> statement-breakpoint
ALTER TABLE "order_previews" ADD COLUMN "delivery_lat" double precision;--> statement-breakpoint
ALTER TABLE "order_previews" ADD COLUMN "delivery_lng" double precision;