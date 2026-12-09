CREATE TABLE `inbound_rule` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`match_kind` text NOT NULL,
	`match_value` text NOT NULL,
	`subject_contains` text,
	`action` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `inbound_rule_user_created_idx` ON `inbound_rule` (`user_id`,`created_at`);
