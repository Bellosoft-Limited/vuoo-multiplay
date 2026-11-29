ALTER TABLE "rooms" ADD COLUMN "locale" text DEFAULT 'en-GB' NOT NULL;--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_locale_check" CHECK ("rooms"."locale" IN ('en-GB', 'pt-BR'));