"""Run: uv run --with 'mcp>=1.12,<2' python scripts/test_speaker_attribution.py"""
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from meetily_mcp import read_transcript


class SpeakerAttributionTest(unittest.TestCase):
    def test_original_schema_mixed_segments_corrections_and_reset(self):
        migrations = Path(__file__).resolve().parents[1] / "frontend/src-tauri/migrations"
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "fixture.sqlite"
            with patch.dict(os.environ, MEETILY_DATABASE=str(path)):
                db = sqlite3.connect(path)
                self.addCleanup(db.close)
                db.execute("PRAGMA foreign_keys=ON")
                for migration in sorted(migrations.glob("*.sql")):
                    if migration.name.startswith("20261202000000"):
                        break
                    db.executescript(migration.read_text())
                db.execute("INSERT INTO meetings(id,title,created_at,updated_at) VALUES('m','Demo','1','1')")
                db.executemany("""
                    INSERT INTO transcripts(id,meeting_id,transcript,timestamp,speaker,audio_start_time,audio_end_time)
                    VALUES(?,'m',?,'1','system',?,?)
                """, [('a', 'first', 0, 2), ('b', 'mixed', 1, 4), ('c', 'last', 4, 6)])
                db.commit()
                self.assertIsNone(read_transcript('m')['items'][0]['speaker_name'])
                for migration in sorted(migrations.glob("20261202*.sql")):
                    db.executescript(migration.read_text())
                db.executemany("""
                    INSERT INTO meeting_speakers(id,meeting_id,number,name,attribution,sample_start,sample_end,can_remember)
                    VALUES(?,'m',?,?,?,?,?,1)
                """, [(1, 1, 'Ana', 'confirmed', 0, 3), (2, 2, 'Sam', 'voice_match', 3, 6)])
                db.executemany("INSERT INTO speaker_turns VALUES(?,?,?)", [(1, 0, 3), (2, 3, 6)])
                db.commit()
                items = read_transcript('m')['items']
                self.assertEqual([(r['speaker_name'], r['attribution']) for r in items],
                                 [('Ana', 'confirmed'), (None, None), ('Sam', 'voice_match')])
                self.assertEqual(items[0]['speaker'], 'system')
                self.assertEqual([v['speaker_name'] for v in items[1]['speakers_present']], ['Ana', 'Sam'])
                db.execute("INSERT INTO transcripts(id,meeting_id,transcript,timestamp,audio_start_time,audio_end_time) VALUES('d','m','boundary','1',2.9,5.5)")
                db.commit()
                boundary = next(r for r in read_transcript('m')['items'] if r['transcript'] == 'boundary')
                self.assertEqual(boundary['speaker_name'], 'Sam')
                self.assertEqual(boundary['speakers_present'], [])
                db.execute("INSERT INTO transcript_speaker_edits VALUES('b',1)")
                db.commit()
                self.assertEqual(read_transcript('m', offset=1, limit=1)['items'][0]['speaker_name'], 'Ana')
                self.assertEqual(read_transcript('m', offset=1, limit=1)['items'][0]['speakers_present'], [])
                db.execute("DELETE FROM transcript_speaker_edits WHERE transcript_id='b'")
                db.executemany("""
                    INSERT INTO speaker_fragments(transcript_id,ordinal,speaker_id,start,end,text)
                    VALUES('b',?,?,?,?,?)
                """, [(0, 1, 1.0, 2.8, 'first turn'), (1, 2, 2.6, 4.0, 'overlapping reply')])
                db.commit()
                first = read_transcript('m', offset=1, limit=1)['items'][0]
                second = read_transcript('m', offset=2, limit=1)['items'][0]
                self.assertEqual((first['speaker_name'], first['transcript']), ('Ana', 'first turn'))
                self.assertEqual((second['speaker_name'], second['transcript']), ('Sam', 'overlapping reply'))
                self.assertGreater(first['audio_end_time'], second['audio_start_time'])
                db.execute("DELETE FROM meeting_speakers WHERE meeting_id='m'")
                db.commit()
                self.assertTrue(all(r['speaker_number'] is None for r in read_transcript('m')['items']))


if __name__ == "__main__":
    unittest.main()
