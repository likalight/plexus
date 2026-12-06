CREATE TABLE "task_viewers" (
	"task_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_viewers_task_id_user_id_pk" PRIMARY KEY("task_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "workspaces" ALTER COLUMN "task_prefix" SET DEFAULT 'TDM';--> statement-breakpoint
ALTER TABLE "task_viewers" ADD CONSTRAINT "task_viewers_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_viewers" ADD CONSTRAINT "task_viewers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;