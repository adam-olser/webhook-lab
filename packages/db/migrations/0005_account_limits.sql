ALTER TABLE "users" ADD COLUMN "unlimited" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Every account that exists before sign-up opens belongs to the operator.
UPDATE "users" SET "unlimited" = true;
