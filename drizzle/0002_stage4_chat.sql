CREATE TYPE "public"."chat_turn_status" AS ENUM('running', 'done', 'failed');--> statement-breakpoint
CREATE TABLE "chat_conversations" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"turn" integer DEFAULT 0 NOT NULL,
	"gate" json NOT NULL,
	"busy_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_turns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"turn" integer NOT NULL,
	"message_id" text NOT NULL,
	"user_text" text NOT NULL,
	"status" "chat_turn_status" DEFAULT 'running' NOT NULL,
	"reply" text DEFAULT '' NOT NULL,
	"events" json DEFAULT '[]'::json NOT NULL,
	"model_messages" json,
	"error_code" text,
	"model" text,
	"tool_calls" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"duration_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "chat_turns_user_turn_unique" UNIQUE("user_id","turn"),
	CONSTRAINT "chat_turns_user_message_unique" UNIQUE("user_id","message_id")
);
--> statement-breakpoint
ALTER TABLE "chat_conversations" ADD CONSTRAINT "chat_conversations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_turns" ADD CONSTRAINT "chat_turns_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;