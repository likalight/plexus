ALTER TYPE "public"."run_kind" ADD VALUE 'ask';--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "pr_requested_by" text;