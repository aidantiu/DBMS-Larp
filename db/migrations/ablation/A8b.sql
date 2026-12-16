BEGIN;
ALTER TABLE messages ADD COLUMN server_id BIGINT;
UPDATE messages m SET server_id = c.server_id FROM channels c WHERE c.id = m.channel_id;
ALTER TABLE messages ALTER COLUMN server_id SET NOT NULL;
ALTER TABLE messages ADD CONSTRAINT messages_server_channel_fkey FOREIGN KEY (server_id, channel_id) REFERENCES channels(server_id, id);
CREATE INDEX messages_server_page_idx ON messages (server_id, id);
CREATE FUNCTION fill_message_server() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.server_id IS NULL THEN
        SELECT server_id INTO NEW.server_id FROM channels WHERE id = NEW.channel_id;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER messages_fill_server BEFORE INSERT ON messages FOR EACH ROW EXECUTE FUNCTION fill_message_server();
COMMIT;
