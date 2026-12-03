PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_ratings` (
	`pool` text DEFAULT 'all' NOT NULL,
	`subject_type` text NOT NULL,
	`subject_key` text NOT NULL,
	`game_id` text NOT NULL,
	`elo` real DEFAULT 1200 NOT NULL,
	`games` integer DEFAULT 0 NOT NULL,
	`wins` integer DEFAULT 0 NOT NULL,
	`losses` integer DEFAULT 0 NOT NULL,
	`draws` integer DEFAULT 0 NOT NULL,
	`score_sum` real DEFAULT 0 NOT NULL,
	`agg_stats` text DEFAULT '{}' NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`pool`, `subject_type`, `subject_key`, `game_id`)
);
--> statement-breakpoint
INSERT INTO `__new_ratings`("pool", "subject_type", "subject_key", "game_id", "elo", "games", "wins", "losses", "draws", "score_sum", "agg_stats", "updated_at") SELECT 'all', "subject_type", "subject_key", "game_id", "elo", "games", "wins", "losses", "draws", "score_sum", "agg_stats", "updated_at" FROM `ratings`;--> statement-breakpoint
DROP TABLE `ratings`;--> statement-breakpoint
ALTER TABLE `__new_ratings` RENAME TO `ratings`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
ALTER TABLE `matches` ADD `mode` text DEFAULT 'queue' NOT NULL;--> statement-breakpoint
ALTER TABLE `matches` ADD `ranked` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `matches` ADD `uses_platform_key` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `matches_created_idx` ON `matches` (`created_at`);--> statement-breakpoint
ALTER TABLE `queue_entries` ADD `room_id` text;--> statement-breakpoint
ALTER TABLE `queue_entries` ADD `opponent_type` text DEFAULT 'any' NOT NULL;