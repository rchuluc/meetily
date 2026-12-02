-- Derived display rows. Keep the original transcript intact for recovery and
-- for re-alignment after resetting speaker analysis.
CREATE TABLE speaker_fragments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    transcript_id TEXT NOT NULL REFERENCES transcripts(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL,
    speaker_id INTEGER REFERENCES meeting_speakers(id) ON DELETE CASCADE,
    start REAL NOT NULL,
    end REAL NOT NULL,
    text TEXT NOT NULL,
    UNIQUE(transcript_id, ordinal)
);

CREATE VIEW speaker_transcript_rows AS
SELECT t.id, t.meeting_id, t.timestamp, t.audio_start_time, t.audio_end_time,
       t.speaker, t.transcript, l.number AS speaker_number, l.name AS speaker_name,
       l.attribution, t.rowid AS original_order, 0 AS ordinal
FROM transcripts t LEFT JOIN transcript_speaker_labels l ON l.transcript_id=t.id AND l.meeting_id=t.meeting_id
WHERE NOT EXISTS (SELECT 1 FROM speaker_fragments f WHERE f.transcript_id=t.id)
UNION ALL
SELECT 'speaker-part:' || f.id, t.meeting_id, t.timestamp, f.start, f.end,
       t.speaker, f.text, s.number, s.name, s.attribution, t.rowid, f.ordinal
FROM speaker_fragments f JOIN transcripts t ON t.id=f.transcript_id
LEFT JOIN meeting_speakers s ON s.id=f.speaker_id;
