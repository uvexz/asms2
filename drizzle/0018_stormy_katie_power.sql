CREATE TABLE `block_entry` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`value` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `block_entry_user_kind_value_idx` ON `block_entry` (`user_id`,`kind`,`value`);--> statement-breakpoint
CREATE INDEX `block_entry_user_created_idx` ON `block_entry` (`user_id`,`created_at`);