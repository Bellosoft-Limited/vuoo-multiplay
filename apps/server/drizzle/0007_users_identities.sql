-- (ADR-0005): administrators become users with a `local` identity; admin sessions become user
-- sessions; rooms.created_by references users. Table DDL and the snapshot come from drizzle-kit; the data
-- migration is hand-written. Ids are kept: users.id, user_identities.id and user_identities.subject are
-- the former administrators.id, so rooms.created_by and the copied sessions stay valid and signed-in
-- operators are not logged out.
--
-- Single step instead of add, migrate and drop later (domain-migration §2): no production database exists
-- yet (ADR-0013), every former column is copied before the drop, and the migrator runs this file in one
-- transaction. Reverse, if ever needed: recreate `administrators` from users ⋈ user_identities (local) ⋈
-- local_accounts with id = users.id, `admin_sessions` from user_sessions, point rooms.created_by back,
-- then drop the four new tables. Lossless while only `local` users exist; `ciatec` users have
-- no e-mail or password and would not map back.
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL,
	"is_operator" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_status_check" CHECK ("users"."status" IN ('ACTIVE', 'DISABLED')),
	CONSTRAINT "users_display_name_check" CHECK (char_length(btrim("users"."display_name")) BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE TABLE "user_identities" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"subject" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_identities_provider_subject_unique" UNIQUE("provider","subject"),
	CONSTRAINT "user_identities_provider_check" CHECK ("user_identities"."provider" IN ('local', 'ciatec')),
	CONSTRAINT "user_identities_subject_check" CHECK (char_length("user_identities"."subject") BETWEEN 1 AND 255)
);
--> statement-breakpoint
CREATE TABLE "local_accounts" (
	"identity_id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "local_accounts_email_unique" UNIQUE("email"),
	CONSTRAINT "local_accounts_email_normalized_check" CHECK ("local_accounts"."email" = lower(btrim("local_accounts"."email")))
);
--> statement-breakpoint
CREATE TABLE "user_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "user_sessions_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "user_sessions_expiry_check" CHECK ("user_sessions"."expires_at" > "user_sessions"."created_at")
);
--> statement-breakpoint
ALTER TABLE "user_identities" ADD CONSTRAINT "user_identities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "local_accounts" ADD CONSTRAINT "local_accounts_identity_id_user_identities_id_fk" FOREIGN KEY ("identity_id") REFERENCES "public"."user_identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Data: every administrator is an operator with a `local` identity whose subject is their id.
INSERT INTO "users" ("id", "display_name", "is_operator", "status", "created_at", "updated_at")
SELECT "id", "display_name", true, "status", "created_at", "updated_at" FROM "administrators";
--> statement-breakpoint
INSERT INTO "user_identities" ("id", "user_id", "provider", "subject", "created_at")
SELECT "id", "id", 'local', "id"::text, "created_at" FROM "administrators";
--> statement-breakpoint
INSERT INTO "local_accounts" ("identity_id", "email", "password_hash", "created_at", "updated_at")
SELECT "id", "email", "password_hash", "created_at", "updated_at" FROM "administrators";
--> statement-breakpoint
INSERT INTO "user_sessions" ("id", "user_id", "token_hash", "created_at", "expires_at", "revoked_at")
SELECT "id", "administrator_id", "token_hash", "created_at", "expires_at", "revoked_at" FROM "admin_sessions";
--> statement-breakpoint
ALTER TABLE "rooms" DROP CONSTRAINT "rooms_created_by_administrators_id_fk";--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
DROP TABLE "admin_sessions";--> statement-breakpoint
DROP TABLE "administrators";
