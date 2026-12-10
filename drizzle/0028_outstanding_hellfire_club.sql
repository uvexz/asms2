ALTER TABLE `user_level` ADD `prefix_max` integer DEFAULT 32 NOT NULL;--> statement-breakpoint
-- 回填：站点原先的 prefix_max 对所有用户统一生效，下沉到等级后复制给每个等级，
-- 保持升级前的实际行为；若存量最短长度更大（脏数据），以最短长度为下限，
-- 避免出现「任何前缀都建不出来」的等级配置。
UPDATE `user_level`
SET `prefix_max` = MAX(
	COALESCE((SELECT `prefix_max` FROM `site_settings` WHERE `id` = 'default'), 32),
	`permanent_prefix_min`,
	`temp_prefix_min`
);
