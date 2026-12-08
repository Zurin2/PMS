-- =============================================================
-- PMS Inventory Tracking & Delivery Monitoring System
-- File: sql/04_seed.sql
-- Description: Default seed data
-- =============================================================

USE pms_inventory;

-- Default item categories (safe to re-run: skips duplicates)
INSERT IGNORE INTO category (name) VALUES ('School Supplies'), ('Office Supplies'), ('Janitorial Supplies');

-- Default owner account (initial password is in README Setup Step 5 - change it after first login).
-- INSERT IGNORE: re-running this file never overwrites a password the owner already changed.
INSERT IGNORE INTO user_account (user_id, username, password_hash, full_name)
VALUES (1, 'owner', '$2y$10$NNvd5wks8n/hrzYKZaE6AeEbd7NQxa1roFeZsK6enB4h1fPeZWVbq', 'PMS Owner');
