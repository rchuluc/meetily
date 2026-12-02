-- Keep the measured speaking time for each voice in each transcript segment.
CREATE VIEW transcript_voice_coverage AS
SELECT t.meeting_id, t.id AS transcript_id, s.id AS speaker_id,
       t.audio_end_time - t.audio_start_time AS duration,
       SUM(MIN(r.end, t.audio_end_time) - MAX(r.start, t.audio_start_time)) AS seconds
FROM transcripts t
JOIN meeting_speakers s ON s.meeting_id = t.meeting_id
JOIN speaker_turns r ON r.speaker_id = s.id
WHERE t.audio_end_time > t.audio_start_time
  AND r.start < t.audio_end_time AND r.end > t.audio_start_time
GROUP BY t.meeting_id, t.id, s.id;

DROP VIEW transcript_speaker_labels;
CREATE VIEW transcript_speaker_labels AS
WITH measured AS (
    SELECT c.*, SUM(seconds) OVER (PARTITION BY meeting_id, transcript_id) AS all_seconds
    FROM transcript_voice_coverage c
)
SELECT m.meeting_id, m.transcript_id, s.id AS speaker_id, s.number, s.name, s.attribution
FROM measured m JOIN meeting_speakers s ON s.id = m.speaker_id
WHERE m.seconds >= 0.6 * m.duration
  AND m.all_seconds - m.seconds <= MIN(1.0, 0.15 * m.duration)
  AND NOT EXISTS (SELECT 1 FROM transcript_speaker_edits e WHERE e.transcript_id = m.transcript_id)
UNION ALL
SELECT s.meeting_id, e.transcript_id, s.id, s.number, s.name, s.attribution
FROM transcript_speaker_edits e JOIN meeting_speakers s ON s.id = e.speaker_id;

-- List participants only when at least two voices have substantial speech.
-- These labels are not evidence for attributing individual words.
CREATE VIEW transcript_mixed_voices AS
SELECT listed.meeting_id, listed.transcript_id, listed.speaker_id
FROM (
    SELECT c.*, COUNT(*) OVER (PARTITION BY meeting_id, transcript_id) AS voices
    FROM transcript_voice_coverage c
    WHERE seconds >= MIN(1.0, 0.15 * duration)
) listed
WHERE voices > 1 AND NOT EXISTS (
    SELECT 1 FROM transcript_speaker_labels l
    WHERE l.meeting_id = listed.meeting_id AND l.transcript_id = listed.transcript_id
);
