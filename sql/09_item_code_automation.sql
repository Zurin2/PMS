-- =============================================================
-- PMS Inventory Tracking & Delivery Monitoring System
-- File: sql/09_item_code_automation.sql
-- Description: Per-category automatic item codes (SS-0001, OS-0001 ...),
--              detailed category fields, and non-breaking scale indexes.
--              Idempotent: safe to run again and again (run after 01-08).
-- =============================================================

USE pms_inventory;
SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;
-- IF NOT EXISTS re-runs raise harmless notes; silence them while this script runs
SET @OLD_SQL_NOTES = @@SQL_NOTES, SQL_NOTES = 0;

-- -------------------------------------------------------------
-- 1. Extend category with a short code prefix and a description
-- -------------------------------------------------------------
ALTER TABLE category ADD COLUMN IF NOT EXISTS code_prefix VARCHAR(10) NULL;
ALTER TABLE category ADD COLUMN IF NOT EXISTS description VARCHAR(255) NULL;

UPDATE category SET code_prefix = 'SS', description = COALESCE(description, 'Notebooks, pencils, pens, crayons, and student essentials')
 WHERE name = 'School Supplies' AND (code_prefix IS NULL OR code_prefix = '');
UPDATE category SET code_prefix = 'OS', description = COALESCE(description, 'Bond paper, folders, staplers, and workplace supplies')
 WHERE name = 'Office Supplies' AND (code_prefix IS NULL OR code_prefix = '');
UPDATE category SET code_prefix = 'JS', description = COALESCE(description, 'Cleaning tools, floor care, and sanitation supplies')
 WHERE name = 'Janitorial Supplies' AND (code_prefix IS NULL OR code_prefix = '');

-- Fallback for any other existing custom categories without a prefix
UPDATE category
   SET code_prefix = CONCAT('C', category_id)
 WHERE code_prefix IS NULL OR TRIM(code_prefix) = '';

ALTER TABLE category MODIFY COLUMN code_prefix VARCHAR(10) NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_category_code_prefix ON category (code_prefix);

-- -------------------------------------------------------------
-- 2. Next free code for a category: <PREFIX>-<4-digit sequence>
--    Only codes that already follow the <PREFIX>-<digits> pattern
--    count toward the sequence (legacy codes like T-123 are ignored).
-- -------------------------------------------------------------
DELIMITER $$

DROP FUNCTION IF EXISTS fn_next_item_code$$
CREATE FUNCTION fn_next_item_code(p_category_id INT UNSIGNED)
RETURNS VARCHAR(30)
READS SQL DATA
BEGIN
    DECLARE v_prefix VARCHAR(10);
    DECLARE v_max_seq INT UNSIGNED DEFAULT 0;

    SELECT code_prefix INTO v_prefix
      FROM category
     WHERE category_id = p_category_id
     LIMIT 1;

    IF v_prefix IS NULL OR TRIM(v_prefix) = '' THEN
        RETURN NULL;
    END IF;

    SELECT COALESCE(
        MAX(CAST(SUBSTRING_INDEX(item_code, '-', -1) AS UNSIGNED)),
        0
    ) INTO v_max_seq
      FROM item
     WHERE category_id = p_category_id
       AND item_code REGEXP CONCAT('^', v_prefix, '-[0-9]+$');

    RETURN CONCAT(v_prefix, '-', LPAD(v_max_seq + 1, 4, '0'));
END$$

-- -------------------------------------------------------------
-- 3. Fill item_code automatically when it is blank on insert.
--    The trigger only READS item (no write/lock on item), so it is
--    safe from MariaDB error 1442. api/items.php serializes inserts
--    per category by locking the parent category row FOR UPDATE.
-- -------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_item_auto_code$$
CREATE TRIGGER trg_item_auto_code
BEFORE INSERT ON item
FOR EACH ROW
BEGIN
    IF NEW.item_code IS NULL OR TRIM(NEW.item_code) = '' THEN
        SET NEW.item_code = fn_next_item_code(NEW.category_id);
        IF NEW.item_code IS NULL THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Invalid category for automatic item code generation';
        END IF;
    ELSE
        SET NEW.item_code = UPPER(TRIM(NEW.item_code));
    END IF;
END$$

DELIMITER ;

-- -------------------------------------------------------------
-- 4. Additive refresh of v_item_stock (adds category_id and prefix;
--    every column the app already used keeps its name and meaning)
-- -------------------------------------------------------------
CREATE OR REPLACE VIEW v_item_stock AS
SELECT i.item_id, i.category_id, i.item_code, i.name,
       c.name AS category, c.code_prefix AS category_prefix,
       i.unit, i.unit_price, i.low_stock_level, i.status,
       COALESCE(m.soh, 0) AS stock_on_hand
FROM item i
JOIN category c ON c.category_id = i.category_id
LEFT JOIN (SELECT item_id, SUM(qty) AS soh FROM v_stock_movement GROUP BY item_id) m
       ON m.item_id = i.item_id;

-- -------------------------------------------------------------
-- 5. Non-breaking performance indexes for large data sets
-- -------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_item_cat_status_name ON item (category_id, status, name);
CREATE INDEX IF NOT EXISTS idx_delivery_status_date ON delivery (status, delivery_date);
CREATE INDEX IF NOT EXISTS idx_payment_date_id ON payment (payment_date, payment_id);
CREATE INDEX IF NOT EXISTS idx_si_date_id ON stock_in (date_received, stock_in_id);
CREATE INDEX IF NOT EXISTS idx_sa_date_id ON stock_adjustment (adjust_date, adjustment_id);

SET SQL_NOTES = @OLD_SQL_NOTES;
