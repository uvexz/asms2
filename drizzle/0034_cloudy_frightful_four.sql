CREATE TABLE `push_channel` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`channel` text NOT NULL,
	`token_enc` text NOT NULL,
	`token_last4` text NOT NULL,
	`label` text,
	`locale` text,
	`notify_enabled` integer DEFAULT true NOT NULL,
	`notify_scope` text DEFAULT 'all' NOT NULL,
	`last_notified_at` integer,
	`last_error` text,
	`last_error_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `push_channel_user_idx` ON `push_channel` (`user_id`);