-- Announce every change to data the app keeps in memory, so each server process can drop its copy.
-- NOTIFY is delivered only when the transaction commits, and identical notices in one transaction
-- are merged, so a bulk update sends one notice per table.
CREATE OR REPLACE FUNCTION bac_notify_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('bac_cache', TG_TABLE_NAME);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'settings', 'staff_members', 'media', 'size_guides', 'packaging', 'navigation_menus',
    'products', 'product_options', 'variants', 'product_images', 'collections', 'collection_products',
    'price_breaks', 'baptism_quotes', 'gift_box_items', 'product_addons', 'reviews',
    'pages', 'announcements', 'faqs', 'notification_templates'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS bac_cache_notify ON %I', t);
    EXECUTE format(
      'CREATE TRIGGER bac_cache_notify AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON %I '
      'FOR EACH STATEMENT EXECUTE FUNCTION bac_notify_change()', t);
  END LOOP;
END;
$$;
