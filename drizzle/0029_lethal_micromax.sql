CREATE TABLE `user_activity` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`action` text NOT NULL,
	`detail_json` text,
	`ip` text,
	`user_agent` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `user_activity_user_created_idx` ON `user_activity` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `user_activity_created_idx` ON `user_activity` (`created_at`);