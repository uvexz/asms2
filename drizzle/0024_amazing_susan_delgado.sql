CREATE TABLE `user_level` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`permanent_mailbox_limit` integer DEFAULT 5 NOT NULL,
	`temp_create_per_hour` integer DEFAULT 20 NOT NULL,
	`daily_send_limit` integer DEFAULT 5 NOT NULL,
	`permanent_domain_ids_json` text,
	`temp_domain_ids_json` text,
	`allow_attachments` integer DEFAULT true NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`upgrade_hint` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_level_name_unique` ON `user_level` (`name`);--> statement-breakpoint
CREATE INDEX `user_level_default_idx` ON `user_level` (`is_default`);--> statement-breakpoint
CREATE INDEX `user_level_sort_idx` ON `user_level` (`sort_order`);--> statement-breakpoint
ALTER TABLE `user` ADD `level_id` text REFERENCES user_level(id);--> statement-breakpoint
ALTER TABLE `site_settings` ADD `default_temp_create_per_hour` integer DEFAULT 20 NOT NULL;
--> statement-breakpoint
-- 回填：创建默认等级（能力对齐站点兜底 5/20/5，不限制域名，允许附件），存量用户全部挂上。
-- 固定 id 便于回填引用；名称为保留展示名，管理员可改名但不可删除默认等级（由 server 层保证）。
INSERT INTO `user_level` (`id`, `name`, `description`, `permanent_mailbox_limit`, `temp_create_per_hour`, `daily_send_limit`, `allow_attachments`, `is_default`, `sort_order`, `created_at`, `updated_at`)
VALUES ('default', '默认等级', '站点默认等级，新注册用户自动获得', 5, 20, 5, true, true, 0, unixepoch(), unixepoch());
--> statement-breakpoint
UPDATE `user` SET `level_id` = 'default' WHERE `level_id` IS NULL;