CREATE TABLE "outbound_batch" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"request_id" uuid NOT NULL,
	"channel" varchar(20) NOT NULL,
	"locale" varchar(2) NOT NULL,
	"priority" integer NOT NULL,
	"recipients" jsonb NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_until" timestamp with time zone,
	"last_error" text,
	"provider_message_id" varchar(255),
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_outbound_batch_locale" CHECK ("locale" IN ('en', 'ar')),
	CONSTRAINT "ck_outbound_batch_channel" CHECK ("channel" IN ('email', 'sms', 'whatsapp', 'push')),
	CONSTRAINT "ck_outbound_batch_status" CHECK ("status" IN ('pending', 'sending', 'sent', 'dead', 'sandboxed'))
);
--> statement-breakpoint
CREATE TABLE "notification_request" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"message_id" uuid NOT NULL,
	"audience" varchar(20) NOT NULL,
	"key" varchar(150) NOT NULL,
	"data" jsonb NOT NULL,
	"attachments" jsonb,
	"priority" integer NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_notification_request_message_audience" UNIQUE("message_id","audience"),
	CONSTRAINT "ck_notification_request_audience" CHECK ("audience" IN ('customer', 'merchant', 'admin'))
);
--> statement-breakpoint
CREATE INDEX "idx_outbound_batch_due" ON "outbound_batch" ("priority" DESC NULLS LAST,"next_attempt_at") WHERE "status" = 'pending';--> statement-breakpoint
CREATE INDEX "idx_outbound_batch_lease" ON "outbound_batch" ("locked_until") WHERE "status" = 'sending';--> statement-breakpoint
CREATE INDEX "idx_outbound_batch_request" ON "outbound_batch" ("request_id");--> statement-breakpoint
ALTER TABLE "outbound_batch" ADD CONSTRAINT "outbound_batch_request_id_notification_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "notification_request"("id") ON DELETE RESTRICT;