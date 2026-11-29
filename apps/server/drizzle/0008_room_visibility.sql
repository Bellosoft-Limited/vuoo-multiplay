-- Existing rooms become private: nothing is listed until its owner chooses so (ADR-0006).
ALTER TABLE "rooms" ADD COLUMN "visibility" text DEFAULT 'private' NOT NULL;--> statement-breakpoint
CREATE INDEX "rooms_public_listing_idx" ON "rooms" USING btree ("experience_key","created_at") WHERE "rooms"."visibility" = 'public' AND "rooms"."status" = 'OPEN';--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_visibility_check" CHECK ("rooms"."visibility" IN ('public', 'private'));