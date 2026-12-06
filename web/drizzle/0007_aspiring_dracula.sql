CREATE TABLE "automations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"prompt" text NOT NULL,
	"trigger" text NOT NULL,
	"every" text,
	"at_hour" integer,
	"weekday" integer,
	"tz_offset" integer DEFAULT 0 NOT NULL,
	"event" text,
	"mode" text DEFAULT 'plan' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"next_run_at" timestamp with time zone,
	"last_run_at" timestamp with time zone,
	"run_count" integer DEFAULT 0 NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"build_run_id" uuid,
	"skill" text,
	"score" integer DEFAULT 0 NOT NULL,
	"findings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "artifacts" ADD COLUMN "body" text;--> statement-breakpoint
ALTER TABLE "artifacts" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "artifacts" ADD COLUMN "run_id" uuid;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "discipline" text DEFAULT 'engineering' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "rules" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "automations" ADD CONSTRAINT "automations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automations" ADD CONSTRAINT "automations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "automations_workspace_id_index" ON "automations" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "automations_enabled_next_run_at_index" ON "automations" USING btree ("enabled","next_run_at");--> statement-breakpoint
CREATE INDEX "reviews_task_id_created_at_index" ON "reviews" USING btree ("task_id","created_at");