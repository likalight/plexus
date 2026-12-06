CREATE TABLE "hive_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"from_name" text NOT NULL,
	"to_name" text,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "lane" text;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "brief" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "hive" jsonb;--> statement-breakpoint
ALTER TABLE "hive_messages" ADD CONSTRAINT "hive_messages_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hive_messages_task_id_created_at_index" ON "hive_messages" USING btree ("task_id","created_at");