CREATE TABLE `daily_metrics` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`orders` integer DEFAULT 0 NOT NULL,
	`revenue_cents` integer DEFAULT 0 NOT NULL,
	`delivered` integer DEFAULT 0 NOT NULL,
	`in_transit` integer DEFAULT 0 NOT NULL,
	`exceptions` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `daily_metrics_date_idx` ON `daily_metrics` (`date`);--> statement-breakpoint
CREATE TABLE `order_items` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`etsy_listing_id` text NOT NULL,
	`title` text NOT NULL,
	`quantity` integer NOT NULL,
	`price_cents` integer NOT NULL,
	`variation` text,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `order_items_order_id_idx` ON `order_items` (`order_id`);--> statement-breakpoint
CREATE INDEX `order_items_etsy_listing_id_idx` ON `order_items` (`etsy_listing_id`);--> statement-breakpoint
CREATE TABLE `orders` (
	`id` text PRIMARY KEY NOT NULL,
	`etsy_receipt_id` text NOT NULL,
	`buyer_name` text NOT NULL,
	`buyer_email` text,
	`country` text NOT NULL,
	`country_name` text NOT NULL,
	`price_cents` integer NOT NULL,
	`currency` text NOT NULL,
	`created_at` integer NOT NULL,
	`tracking_number` text,
	`tracking_carrier` text,
	`tracking_slug` text,
	`status` text DEFAULT 'UNKNOWN' NOT NULL,
	`receipt_status` text,
	`was_shipped` integer DEFAULT false NOT NULL,
	`was_delivered` integer DEFAULT false NOT NULL,
	`delivery_date` integer,
	`shipped_date` integer,
	`last_tracking_update` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `orders_etsy_receipt_id_idx` ON `orders` (`etsy_receipt_id`);--> statement-breakpoint
CREATE INDEX `orders_created_at_idx` ON `orders` (`created_at`);--> statement-breakpoint
CREATE INDEX `orders_status_idx` ON `orders` (`status`);--> statement-breakpoint
CREATE INDEX `orders_country_idx` ON `orders` (`country`);--> statement-breakpoint
CREATE INDEX `orders_tracking_carrier_idx` ON `orders` (`tracking_carrier`);--> statement-breakpoint
CREATE INDEX `orders_delivery_date_idx` ON `orders` (`delivery_date`);--> statement-breakpoint
CREATE INDEX `orders_last_tracking_update_idx` ON `orders` (`last_tracking_update`);--> statement-breakpoint
CREATE INDEX `orders_receipt_status_idx` ON `orders` (`receipt_status`);--> statement-breakpoint
CREATE TABLE `sync_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`status` text NOT NULL,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	`orders_synced` integer DEFAULT 0 NOT NULL,
	`error` text,
	`metadata` text
);
--> statement-breakpoint
CREATE INDEX `sync_logs_type_started_at_idx` ON `sync_logs` (`type`,`started_at`);--> statement-breakpoint
CREATE INDEX `sync_logs_status_started_at_idx` ON `sync_logs` (`status`,`started_at`);--> statement-breakpoint
CREATE TABLE `tracking_events` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`status` text NOT NULL,
	`app_status` text NOT NULL,
	`description` text NOT NULL,
	`location` text,
	`event_date` integer NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `tracking_events_order_id_idx` ON `tracking_events` (`order_id`);--> statement-breakpoint
CREATE INDEX `tracking_events_event_date_idx` ON `tracking_events` (`event_date`);--> statement-breakpoint
CREATE UNIQUE INDEX `tracking_events_dedup_idx` ON `tracking_events` (`order_id`,`event_date`,`status`,`location`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`etsy_user_id` text NOT NULL,
	`shop_id` text NOT NULL,
	`shop_name` text,
	`access_token` text NOT NULL,
	`refresh_token` text NOT NULL,
	`access_token_iv` text NOT NULL,
	`refresh_token_iv` text NOT NULL,
	`access_token_auth` text NOT NULL,
	`refresh_token_auth` text NOT NULL,
	`token_expires_at` integer NOT NULL,
	`scopes` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_etsy_user_id_idx` ON `users` (`etsy_user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `users_shop_id_idx` ON `users` (`shop_id`);