CREATE TABLE `spam_decision` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`from_address` text NOT NULL,
	`subject` text,
	`model` text,
	`probability` real,
	`outcome` text NOT NULL,
	`error` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `spam_decision_user_created_idx` ON `spam_decision` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `spam_decision_created_idx` ON `spam_decision` (`created_at`);