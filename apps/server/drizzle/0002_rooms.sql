CREATE TABLE "room_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"room_id" uuid NOT NULL,
	"sequence_number" integer NOT NULL,
	"status" text DEFAULT 'CREATED' NOT NULL,
	"opened_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_sessions_room_sequence_unique" UNIQUE("room_id","sequence_number"),
	CONSTRAINT "room_sessions_status_check" CHECK ("room_sessions"."status" IN ('CREATED', 'ACTIVE', 'CLOSING', 'CLOSED')),
	CONSTRAINT "room_sessions_sequence_number_check" CHECK ("room_sessions"."sequence_number" > 0),
	CONSTRAINT "room_sessions_closed_at_check" CHECK (("room_sessions"."status" = 'CLOSED') = ("room_sessions"."closed_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "rooms" (
	"id" uuid PRIMARY KEY NOT NULL,
	"public_code" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"created_by" uuid NOT NULL,
	"experience_key" text NOT NULL,
	"experience_config" jsonb NOT NULL,
	"max_participants" integer DEFAULT 100 NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	CONSTRAINT "rooms_status_check" CHECK ("rooms"."status" IN ('DRAFT', 'OPEN', 'CLOSED', 'ARCHIVED')),
	CONSTRAINT "rooms_public_code_check" CHECK ("rooms"."public_code" ~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$'),
	CONSTRAINT "rooms_name_check" CHECK (char_length(btrim("rooms"."name")) BETWEEN 1 AND 100),
	CONSTRAINT "rooms_max_participants_check" CHECK ("rooms"."max_participants" > 0)
);
--> statement-breakpoint
ALTER TABLE "room_sessions" ADD CONSTRAINT "room_sessions_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_created_by_administrators_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."administrators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "room_sessions_one_unfinished_per_room" ON "room_sessions" USING btree ("room_id") WHERE "room_sessions"."status" IN ('CREATED', 'ACTIVE', 'CLOSING');--> statement-breakpoint
CREATE UNIQUE INDEX "rooms_public_code_active_unique" ON "rooms" USING btree ("public_code") WHERE "rooms"."status" <> 'ARCHIVED';--> statement-breakpoint
CREATE INDEX "rooms_created_by_idx" ON "rooms" USING btree ("created_by");