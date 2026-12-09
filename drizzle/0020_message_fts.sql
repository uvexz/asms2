-- 全文检索：trigram 分词，中文子串可命中；不在 drizzle schema 里，由 src/server/mail/fts.ts 维护
CREATE VIRTUAL TABLE IF NOT EXISTS `message_fts` USING fts5(
	message_id UNINDEXED,
	user_id UNINDEXED,
	subject,
	sender,
	body,
	tokenize = 'trigram'
);
--> statement-breakpoint
INSERT INTO `message_fts` (message_id, user_id, subject, sender, body)
SELECT m.id, m.user_id, coalesce(m.subject, ''),
	coalesce(m.from_name, '') || ' ' || m.from_address,
	substr(coalesce(b.text_body, ''), 1, 100000)
FROM `message` m LEFT JOIN `message_body` b ON b.message_id = m.id;
