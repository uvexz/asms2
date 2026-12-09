CREATE TABLE `storage_config` (
	`id` text PRIMARY KEY DEFAULT 'default' NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`endpoint` text,
	`region` text DEFAULT 'auto' NOT NULL,
	`bucket` text,
	`access_key_id` text,
	`secret_access_key_enc` text,
	`secret_access_key_last4` text,
	`force_path_style` integer DEFAULT true NOT NULL,
	`key_prefix` text DEFAULT 'attachments/' NOT NULL,
	`max_attachment_bytes` integer DEFAULT 26214400 NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_by` text
);
--> statement-breakpoint
ALTER TABLE `attachment` ADD `storage_key` text;