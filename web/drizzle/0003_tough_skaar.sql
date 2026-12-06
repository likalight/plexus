ALTER TYPE "public"."run_kind" ADD VALUE 'setup';--> statement-breakpoint
ALTER TYPE "public"."run_kind" ADD VALUE 'verify';--> statement-breakpoint
ALTER TABLE "repos" ADD COLUMN "test_command" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "repos" ADD COLUMN "setup_brief" text;--> statement-breakpoint
ALTER TABLE "repos" ADD COLUMN "has_preview" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "repos" ADD COLUMN "setup_status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "repos" ADD COLUMN "verification" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "kind" text DEFAULT 'change' NOT NULL;