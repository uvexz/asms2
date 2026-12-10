ALTER TABLE `user_level` ADD `permanent_prefix_min` integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE `user_level` ADD `temp_prefix_min` integer DEFAULT 8 NOT NULL;--> statement-breakpoint
ALTER TABLE `user_level` ADD `new_account_send_cooldown_hours` integer DEFAULT 24 NOT NULL;--> statement-breakpoint
-- 回填：站点原先的前缀最短长度与新账号发信冷却对所有用户统一生效，
-- 升级后改为等级口径。把这些值复制到每个等级，保持升级前的实际行为；
-- 没有站点配置行时用列默认值兜底。
UPDATE `user_level`
SET
	`permanent_prefix_min` = COALESCE((SELECT `permanent_prefix_min` FROM `site_settings` WHERE `id` = 'default'), 3),
	`temp_prefix_min` = COALESCE((SELECT `temp_prefix_min` FROM `site_settings` WHERE `id` = 'default'), 8),
	`new_account_send_cooldown_hours` = COALESCE((SELECT `new_account_send_cooldown_hours` FROM `site_settings` WHERE `id` = 'default'), 24);
