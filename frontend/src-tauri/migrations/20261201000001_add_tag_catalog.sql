CREATE TABLE tag_catalog (
    name TEXT PRIMARY KEY NOT NULL COLLATE NOCASE
);

INSERT INTO tag_catalog (name) SELECT DISTINCT tag FROM meeting_tags;

-- Keep projects available even after their last meeting is untagged or deleted.
CREATE TRIGGER remember_meeting_tag AFTER INSERT ON meeting_tags
BEGIN
    INSERT OR IGNORE INTO tag_catalog (name) VALUES (NEW.tag);
END;
