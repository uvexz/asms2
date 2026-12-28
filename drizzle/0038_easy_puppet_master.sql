DROP INDEX `mailbox_user_kind_created_idx`;--> statement-breakpoint
CREATE INDEX `mailbox_user_kind_created_idx` ON `mailbox` (`user_id`,`kind`,`created_at`,`id`);--> statement-breakpoint
DROP INDEX `spam_decision_user_created_idx`;--> statement-breakpoint
CREATE INDEX `spam_decision_user_created_idx` ON `spam_decision` (`user_id`,`created_at`,`id`);