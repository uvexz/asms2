CREATE TABLE `telegram_push` (
	`chat_id` text NOT NULL,
	`tg_message_id` integer NOT NULL,
	`message_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	PRIMARY KEY(`chat_id`, `tg_message_id`),
	FOREIGN KEY (`message_id`) REFERENCES `message`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `telegram_push_message_idx` ON `telegram_push` (`message_id`);--> statement-breakpoint
CREATE INDEX `telegram_push_created_idx` ON `telegram_push` (`created_at`);