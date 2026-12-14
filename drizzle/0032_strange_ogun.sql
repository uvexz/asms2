CREATE INDEX `user_level_id_idx` ON `user` (`level_id`,`level_since`);--> statement-breakpoint
CREATE INDEX `mailbox_user_created_idx` ON `mailbox` (`user_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `message_user_starred_idx` ON `message` (`user_id`,`received_at`,`id`) WHERE is_starred = 1 and folder <> 'trash';--> statement-breakpoint
CREATE INDEX `message_user_unread_idx` ON `message` (`user_id`,`received_at`,`id`) WHERE is_read = 0 and folder <> 'trash';--> statement-breakpoint
CREATE INDEX `message_user_folder_thread_idx` ON `message` (`user_id`,`folder`,`received_at`,`thread_key`);--> statement-breakpoint
CREATE INDEX `outbound_request_refund_idx` ON `outbound_request` (`status`,`quota_reserved`);