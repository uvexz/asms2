CREATE TABLE `level_upgrade_code` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`level_id` text NOT NULL,
	`note` text,
	`max_uses` integer,
	`used_count` integer DEFAULT 0 NOT NULL,
	`starts_at` integer,
	`ends_at` integer,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`level_id`) REFERENCES `user_level`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `level_upgrade_code_code_unique` ON `level_upgrade_code` (`code`);--> statement-breakpoint
CREATE INDEX `level_upgrade_code_level_idx` ON `level_upgrade_code` (`level_id`);--> statement-breakpoint
CREATE TABLE `level_upgrade_redemption` (
	`id` text PRIMARY KEY NOT NULL,
	`code_id` text NOT NULL,
	`user_id` text NOT NULL,
	`from_level_id` text,
	`to_level_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`code_id`) REFERENCES `level_upgrade_code`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `level_upgrade_redemption_once_idx` ON `level_upgrade_redemption` (`code_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `level_upgrade_redemption_user_idx` ON `level_upgrade_redemption` (`user_id`);--> statement-breakpoint
ALTER TABLE `user` ADD `level_since` integer;--> statement-breakpoint
ALTER TABLE `user_level` ADD `auto_upgrade_level_id` text REFERENCES user_level(id);--> statement-breakpoint
ALTER TABLE `user_level` ADD `auto_upgrade_after_days` integer;--> statement-breakpoint
CREATE INDEX `user_level_auto_upgrade_idx` ON `user_level` (`auto_upgrade_level_id`);
--> statement-breakpoint
-- 回填：自动升级的计时起点取注册时间。存量用户已全部挂在默认等级上，
-- 按注册时间起算意味着迁移后可能立即有一批用户满足「停留 N 天」条件并被自动升级，
-- 这是设计内的行为（等级停留时长本就应从获得该等级算起）。
UPDATE `user` SET `level_since` = `created_at` WHERE `level_since` IS NULL;