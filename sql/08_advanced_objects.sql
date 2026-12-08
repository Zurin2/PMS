-- =============================================================
-- PMS Inventory Tracking & Delivery Monitoring System
-- File: sql/08_advanced_objects.sql
-- Description: Reporting views, delivery status guard, and item
--              status log. Run after files 01 to 07.
-- =============================================================

USE pms_inventory;
SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;

-- VIEW 1: one row per delivery with customer, order subtype and money totals
CREATE OR REPLACE VIEW v_delivery_detail AS
SELECT v.delivery_id, v.receipt_no, v.customer_id, v.delivery_date, v.status,
       v.total_amount, v.total_paid, v.balance,
       c.name AS customer_name, c.customer_type, d.order_type,
       dd.po_number, dd.po_date, bd.bid_ref_no, bd.delivery_deadline,
       (SELECT COUNT(*)
          FROM delivery_item di
         WHERE di.delivery_id = v.delivery_id) AS line_count
FROM v_delivery_balance v
INNER JOIN delivery d ON d.delivery_id = v.delivery_id
INNER JOIN customer c ON c.customer_id = v.customer_id
LEFT JOIN direct_delivery dd ON dd.delivery_id = v.delivery_id
LEFT JOIN bidding_delivery bd ON bd.delivery_id = v.delivery_id;

-- VIEW 2: every customer with subtype details and account totals
CREATE OR REPLACE VIEW v_customer_account AS
SELECT c.customer_id, c.name, c.address, c.customer_type,
       s.school_level, s.head_name, o.office_type, o.contact_person,
       COALESCE(a.delivery_count, 0) AS delivery_count,
       COALESCE(a.total_billed, 0)   AS total_billed,
       COALESCE(a.total_paid, 0)     AS total_paid,
       COALESCE(a.outstanding, 0)    AS outstanding
FROM (
       SELECT customer_id,
              COUNT(*)          AS delivery_count,
              SUM(total_amount) AS total_billed,
              SUM(total_paid)   AS total_paid,
              SUM(balance)      AS outstanding
         FROM v_delivery_balance
        WHERE status = 'DELIVERED'
        GROUP BY customer_id
     ) a
RIGHT JOIN customer c ON c.customer_id = a.customer_id
LEFT JOIN school s ON s.customer_id = c.customer_id
LEFT JOIN office o ON o.customer_id = c.customer_id;

-- VIEW 3: one row per month that has a delivery or a payment
CREATE OR REPLACE VIEW v_monthly_summary AS
SELECT m.ym,
       COALESCE(r.revenue, 0)         AS revenue,
       COALESCE(r.delivered_count, 0) AS delivered_count,
       COALESCE(p.collected, 0)       AS collected,
       COALESCE(a.deliveries_count, 0) AS deliveries_count
FROM (
       SELECT DATE_FORMAT(delivery_date, '%Y-%m') AS ym FROM delivery
       UNION
       SELECT DATE_FORMAT(payment_date, '%Y-%m') FROM payment
     ) m
LEFT JOIN (
       SELECT DATE_FORMAT(delivery_date, '%Y-%m') AS ym,
              SUM(total_amount) AS revenue,
              COUNT(*) AS delivered_count
         FROM v_delivery_balance
        WHERE status = 'DELIVERED'
        GROUP BY DATE_FORMAT(delivery_date, '%Y-%m')
     ) r ON r.ym = m.ym
LEFT JOIN (
       SELECT DATE_FORMAT(payment_date, '%Y-%m') AS ym, SUM(amount) AS collected
         FROM payment
        GROUP BY DATE_FORMAT(payment_date, '%Y-%m')
     ) p ON p.ym = m.ym
LEFT JOIN (
       SELECT DATE_FORMAT(delivery_date, '%Y-%m') AS ym, COUNT(*) AS deliveries_count
         FROM delivery
        GROUP BY DATE_FORMAT(delivery_date, '%Y-%m')
     ) a ON a.ym = m.ym;

-- Audit table used by TRIGGER 2
CREATE TABLE IF NOT EXISTS item_status_log (
    log_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    item_id INT UNSIGNED NOT NULL,
    old_status ENUM('ACTIVE', 'ARCHIVED') NOT NULL,
    new_status ENUM('ACTIVE', 'ARCHIVED') NOT NULL,
    changed_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY idx_isl_item_time (item_id, changed_at),
    CONSTRAINT fk_isl_item FOREIGN KEY (item_id) REFERENCES item(item_id)
        ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB;

DROP TRIGGER IF EXISTS trg_delivery_status_guard;
DROP TRIGGER IF EXISTS trg_item_status_log;

DELIMITER //

-- TRIGGER 1: enforces the delivery cancellation rules in the database
CREATE TRIGGER trg_delivery_status_guard
BEFORE UPDATE ON delivery
FOR EACH ROW
BEGIN
    IF OLD.status = 'CANCELLED' AND NEW.status = 'DELIVERED' THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'A cancelled delivery cannot be restored';
    END IF;

    IF OLD.status = 'DELIVERED' AND NEW.status = 'CANCELLED'
       AND EXISTS (SELECT 1 FROM payment WHERE delivery_id = OLD.delivery_id) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Delivery has payments and cannot be cancelled';
    END IF;
END//

-- TRIGGER 2: records every archive or restore of an item
CREATE TRIGGER trg_item_status_log
AFTER UPDATE ON item
FOR EACH ROW
BEGIN
    IF NEW.status <> OLD.status THEN
        INSERT INTO item_status_log (item_id, old_status, new_status)
        VALUES (NEW.item_id, OLD.status, NEW.status);
    END IF;
END//

DELIMITER ;
