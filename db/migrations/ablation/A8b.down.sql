BEGIN;
DROP TRIGGER messages_fill_server ON messages;
DROP FUNCTION fill_message_server();
DROP INDEX messages_server_page_idx;
ALTER TABLE messages DROP CONSTRAINT messages_server_channel_fkey;
ALTER TABLE messages DROP COLUMN server_id;
COMMIT;
