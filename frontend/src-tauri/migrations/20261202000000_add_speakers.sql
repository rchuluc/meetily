CREATE TABLE voice_profiles (
    name TEXT PRIMARY KEY NOT NULL COLLATE NOCASE,
    embedding TEXT NOT NULL
);
CREATE TABLE meeting_speakers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    number INTEGER NOT NULL,
    name TEXT,
    attribution TEXT NOT NULL DEFAULT 'unknown',
    sample_start REAL NOT NULL,
    sample_end REAL NOT NULL,
    can_remember BOOLEAN NOT NULL,
    UNIQUE (meeting_id, number)
);
CREATE TABLE speaker_turns (
    speaker_id INTEGER NOT NULL REFERENCES meeting_speakers(id) ON DELETE CASCADE,
    start REAL NOT NULL,
    end REAL NOT NULL,
    PRIMARY KEY (speaker_id, start, end)
);

-- Attribute only segments mostly covered by one voice. Mixed or untimed
-- transcript segments stay unattributed, including after retranscription.
CREATE TABLE transcript_speaker_edits (
    transcript_id TEXT PRIMARY KEY REFERENCES transcripts(id) ON DELETE CASCADE,
    speaker_id INTEGER NOT NULL REFERENCES meeting_speakers(id) ON DELETE CASCADE
);
CREATE VIEW transcript_speaker_labels AS
SELECT t.meeting_id, t.id AS transcript_id, s.id AS speaker_id, s.number, s.name, s.attribution
FROM transcripts t
JOIN meeting_speakers s ON s.meeting_id = t.meeting_id
JOIN speaker_turns r ON r.speaker_id = s.id
WHERE t.audio_end_time > t.audio_start_time
  AND NOT EXISTS (SELECT 1 FROM transcript_speaker_edits e WHERE e.transcript_id = t.id)
  AND r.start < t.audio_end_time AND r.end > t.audio_start_time
GROUP BY t.meeting_id, t.id
HAVING COUNT(DISTINCT s.id) = 1
   AND SUM(MIN(r.end, t.audio_end_time) - MAX(r.start, t.audio_start_time))
       >= 0.6 * (t.audio_end_time - t.audio_start_time)
UNION ALL
SELECT s.meeting_id, e.transcript_id, s.id, s.number, s.name, s.attribution
FROM transcript_speaker_edits e JOIN meeting_speakers s ON s.id = e.speaker_id;
