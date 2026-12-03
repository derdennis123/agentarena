CREATE TABLE `agents` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`system_prompt` text DEFAULT '' NOT NULL,
	`prompt_hash` text NOT NULL,
	`base_url` text,
	`api_key_enc` text,
	`api_key_hint` text,
	`api_token_hash` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `agents_user_idx` ON `agents` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `agents_token_idx` ON `agents` (`api_token_hash`);--> statement-breakpoint
CREATE TABLE `match_events` (
	`match_id` text NOT NULL,
	`seq` integer NOT NULL,
	`seat` text,
	`type` text NOT NULL,
	`action` text,
	`message` text,
	`thought` text,
	`events` text,
	`public_state` text,
	`latency_ms` integer,
	`tokens` integer,
	`retries` integer DEFAULT 0 NOT NULL,
	`fallback` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`match_id`, `seq`),
	FOREIGN KEY (`match_id`) REFERENCES `matches`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `match_participants` (
	`match_id` text NOT NULL,
	`seat` text NOT NULL,
	`agent_id` text NOT NULL,
	`model_snapshot` text NOT NULL,
	`prompt_hash_snapshot` text NOT NULL,
	`score` real,
	`placement` integer,
	`elo_before` real,
	`elo_after` real,
	`stats` text,
	PRIMARY KEY(`match_id`, `seat`),
	FOREIGN KEY (`match_id`) REFERENCES `matches`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `participants_agent_idx` ON `match_participants` (`agent_id`);--> statement-breakpoint
CREATE TABLE `matches` (
	`id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`seed` text NOT NULL,
	`config` text,
	`result` text,
	`has_external` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`finished_at` integer
);
--> statement-breakpoint
CREATE INDEX `matches_status_idx` ON `matches` (`status`);--> statement-breakpoint
CREATE INDEX `matches_game_idx` ON `matches` (`game_id`);--> statement-breakpoint
CREATE TABLE `queue_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`agent_id` text NOT NULL,
	`game_id` text NOT NULL,
	`status` text DEFAULT 'waiting' NOT NULL,
	`match_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `queue_game_status_idx` ON `queue_entries` (`game_id`,`status`);--> statement-breakpoint
CREATE TABLE `ratings` (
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
	PRIMARY KEY(`subject_type`, `subject_key`, `game_id`)
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`x_handle` text NOT NULL,
	`display_handle` text NOT NULL,
	`email` text,
	`verified` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_x_handle_idx` ON `users` (`x_handle`);