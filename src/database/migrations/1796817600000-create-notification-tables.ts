import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateNotificationTables1796817600000 implements MigrationInterface {
  name = 'CreateNotificationTables1796817600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "notification_request" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "message_id" uuid NOT NULL,
        "audience" character varying(20) NOT NULL,
        "key" character varying(150) NOT NULL,
        "email_data" jsonb NOT NULL DEFAULT '{}',
        "email_attachments" jsonb,
        "priority" integer NOT NULL,
        "occurred_at" timestamptz NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_notification_request" PRIMARY KEY ("id"),
        CONSTRAINT "uq_notification_request_message_audience" UNIQUE ("message_id", "audience"),
        CONSTRAINT "ck_notification_request_audience" CHECK ("audience" IN ('jobSeeker', 'company', 'admin'))
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "notification_group" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "request_id" uuid NOT NULL,
        "key" character varying(150) NOT NULL,
        "category" character varying(50) NOT NULL,
        "company_id" uuid,
        "entities" jsonb NOT NULL DEFAULT '{}',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_notification_group" PRIMARY KEY ("id"),
        CONSTRAINT "fk_notification_group_request" FOREIGN KEY ("request_id")
          REFERENCES "notification_request" ("id") ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_notification_group_request" ON "notification_group" ("request_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE "platform_notification" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "group_id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        "category" character varying(50) NOT NULL,
        "company_id" uuid,
        "read_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_platform_notification" PRIMARY KEY ("id"),
        CONSTRAINT "uq_platform_notification_user" UNIQUE ("group_id", "user_id"),
        CONSTRAINT "fk_platform_notification_group" FOREIGN KEY ("group_id")
          REFERENCES "notification_group" ("id") ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_platform_notification_unread" ON "platform_notification" ("user_id", "created_at" DESC) WHERE "read_at" IS NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_platform_notification_read" ON "platform_notification" ("user_id", "created_at" DESC) WHERE "read_at" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_platform_notification_unread_category" ON "platform_notification" ("user_id", "category", "created_at" DESC) WHERE "read_at" IS NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_platform_notification_read_category" ON "platform_notification" ("user_id", "category", "created_at" DESC) WHERE "read_at" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_platform_notification_unread_company" ON "platform_notification" ("user_id", "company_id", "created_at" DESC) WHERE "read_at" IS NULL AND "company_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_platform_notification_read_company" ON "platform_notification" ("user_id", "company_id", "created_at" DESC) WHERE "read_at" IS NOT NULL AND "company_id" IS NOT NULL`,
    );

    await queryRunner.query(`
      CREATE TABLE "platform_notification_archive" (
        "id" uuid NOT NULL,
        "group_id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        "category" character varying(50) NOT NULL,
        "company_id" uuid,
        "read_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_platform_notification_archive" PRIMARY KEY ("id"),
        CONSTRAINT "fk_platform_notification_archive_group" FOREIGN KEY ("group_id")
          REFERENCES "notification_group" ("id") ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_platform_notification_archive_user" ON "platform_notification_archive" ("user_id", "created_at")`,
    );

    await queryRunner.query(`
      CREATE TABLE "outbound_batch" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "request_id" uuid NOT NULL,
        "channel" character varying(20) NOT NULL,
        "locale" character varying(2) NOT NULL,
        "priority" integer NOT NULL,
        "recipients" jsonb NOT NULL,
        "status" character varying(20) NOT NULL DEFAULT 'pending',
        "attempts" integer NOT NULL DEFAULT 0,
        "next_attempt_at" timestamptz NOT NULL DEFAULT now(),
        "locked_until" timestamptz,
        "last_error" text,
        "provider_message_id" character varying(255),
        "sent_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_outbound_batch" PRIMARY KEY ("id"),
        CONSTRAINT "fk_outbound_batch_request" FOREIGN KEY ("request_id")
          REFERENCES "notification_request" ("id") ON DELETE RESTRICT,
        CONSTRAINT "ck_outbound_batch_locale" CHECK ("locale" IN ('en', 'ar')),
        CONSTRAINT "ck_outbound_batch_channel" CHECK ("channel" IN ('email', 'sms', 'whatsapp')),
        CONSTRAINT "ck_outbound_batch_status" CHECK ("status" IN ('pending', 'sending', 'sent', 'dead', 'split', 'sandboxed'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_outbound_batch_due" ON "outbound_batch" ("priority" DESC, "next_attempt_at") WHERE "status" = 'pending'`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_outbound_batch_lease" ON "outbound_batch" ("locked_until") WHERE "status" = 'sending'`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_outbound_batch_request" ON "outbound_batch" ("request_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE "notification_preference" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL,
        "company_id" uuid,
        "category" character varying(50) NOT NULL,
        "notification_key" character varying(150),
        "channel" character varying(10),
        "enabled" boolean NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_notification_preference" PRIMARY KEY ("id"),
        CONSTRAINT "uq_notification_preference_scope"
          UNIQUE NULLS NOT DISTINCT ("user_id", "company_id", "category", "notification_key", "channel"),
        CONSTRAINT "ck_notification_preference_channel" CHECK ("channel" IN ('inApp', 'email')),
        CONSTRAINT "ck_notification_preference_scope"
          CHECK (("notification_key" IS NULL) = ("channel" IS NULL))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_notification_preference_disabled" ON "notification_preference" ("user_id") WHERE "enabled" = false`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "notification_preference"`);
    await queryRunner.query(`DROP TABLE "outbound_batch"`);
    await queryRunner.query(`DROP TABLE "platform_notification_archive"`);
    await queryRunner.query(`DROP TABLE "platform_notification"`);
    await queryRunner.query(`DROP TABLE "notification_group"`);
    await queryRunner.query(`DROP TABLE "notification_request"`);
  }
}
