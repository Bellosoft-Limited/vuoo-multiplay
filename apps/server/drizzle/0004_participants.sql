CREATE TABLE "participant_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"participant_id" uuid NOT NULL,
	"room_session_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "participant_sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "participants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"room_session_id" uuid NOT NULL,
	"nickname" text NOT NULL,
	"normalized_nickname" text NOT NULL,
	"status" text DEFAULT 'JOINING' NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"left_at" timestamp with time zone,
	CONSTRAINT "participants_room_session_nickname_unique" UNIQUE("room_session_id","normalized_nickname"),
	CONSTRAINT "participants_id_room_session_unique" UNIQUE("id","room_session_id"),
	CONSTRAINT "participants_status_check" CHECK ("participants"."status" IN ('JOINING', 'CONNECTED', 'DISCONNECTED', 'LEFT', 'EXPIRED')),
	CONSTRAINT "participants_left_at_check" CHECK (("participants"."status" = 'LEFT') = ("participants"."left_at" IS NOT NULL)),
	CONSTRAINT "participants_nickname_check" CHECK (char_length("participants"."nickname") BETWEEN 1 AND 256)
);
--> statement-breakpoint
ALTER TABLE "participant_sessions" ADD CONSTRAINT "participant_sessions_room_session_id_room_sessions_id_fk" FOREIGN KEY ("room_session_id") REFERENCES "public"."room_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participant_sessions" ADD CONSTRAINT "participant_sessions_participant_fk" FOREIGN KEY ("participant_id","room_session_id") REFERENCES "public"."participants"("id","room_session_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_room_session_id_room_sessions_id_fk" FOREIGN KEY ("room_session_id") REFERENCES "public"."room_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "participant_sessions_room_session_id_idx" ON "participant_sessions" USING btree ("room_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "participant_sessions_one_live_per_participant" ON "participant_sessions" USING btree ("participant_id") WHERE "participant_sessions"."revoked_at" IS NULL;