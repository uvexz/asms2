ALTER TABLE `user_level` ADD `agent_create_per_hour` integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE `user_level` ADD `agent_domain_ids_json` text;--> statement-breakpoint
ALTER TABLE `domain` ADD `allow_agent_create` integer DEFAULT true NOT NULL;