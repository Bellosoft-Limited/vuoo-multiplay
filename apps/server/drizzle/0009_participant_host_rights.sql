-- Host rights on a participant credential (ADR-0008): true only when the room owner joined with the session cookie.
-- Existing credentials carry no host rights. No user id is stored; the participant stays unlinked from the user (ADR-0005).
ALTER TABLE "participant_sessions" ADD COLUMN "grants_host" boolean DEFAULT false NOT NULL;
