ALTER TABLE "workspaces" ADD COLUMN "join_code" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "join_role" "role" DEFAULT 'approver' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_join_code_unique" UNIQUE("join_code");