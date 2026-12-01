ALTER TABLE "users" ADD COLUMN "must_change_password" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "role_set_by" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "role_set_at" timestamp with time zone;