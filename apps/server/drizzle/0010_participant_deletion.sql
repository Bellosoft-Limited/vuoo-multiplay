-- ADR-0012: participants are deleted as soon as they leave, expire or the session ends. Existing rows that would
-- already have been deleted (ended participants, and every participant of a session that is not ACTIVE) go first;
-- credentials are removed before the foreign key learns to cascade.
DELETE FROM "participant_sessions" ps USING "participants" p, "room_sessions" rs
	WHERE ps."participant_id" = p."id" AND ps."room_session_id" = p."room_session_id"
	AND rs."id" = p."room_session_id" AND (p."status" IN ('LEFT', 'EXPIRED') OR rs."status" <> 'ACTIVE');--> statement-breakpoint
DELETE FROM "participants" p USING "room_sessions" rs
	WHERE rs."id" = p."room_session_id" AND (p."status" IN ('LEFT', 'EXPIRED') OR rs."status" <> 'ACTIVE');--> statement-breakpoint
ALTER TABLE "participants" DROP CONSTRAINT "participants_left_at_check";--> statement-breakpoint
ALTER TABLE "participants" DROP CONSTRAINT "participants_status_check";--> statement-breakpoint
ALTER TABLE "participant_sessions" DROP CONSTRAINT "participant_sessions_participant_fk";
--> statement-breakpoint
ALTER TABLE "participant_sessions" ADD CONSTRAINT "participant_sessions_participant_fk" FOREIGN KEY ("participant_id","room_session_id") REFERENCES "public"."participants"("id","room_session_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participants" DROP COLUMN "left_at";--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_status_check" CHECK ("participants"."status" IN ('JOINING', 'CONNECTED', 'DISCONNECTED'));