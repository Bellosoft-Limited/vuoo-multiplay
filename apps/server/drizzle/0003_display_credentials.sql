CREATE TABLE "display_credentials" (
	"id" uuid PRIMARY KEY NOT NULL,
	"room_session_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "display_credentials_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "display_credentials" ADD CONSTRAINT "display_credentials_room_session_id_room_sessions_id_fk" FOREIGN KEY ("room_session_id") REFERENCES "public"."room_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "display_credentials_room_session_id_idx" ON "display_credentials" USING btree ("room_session_id");