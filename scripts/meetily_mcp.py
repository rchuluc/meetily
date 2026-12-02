# /// script
# requires-python = ">=3.10"
# dependencies = ["mcp>=1.12,<2"]
# ///
"""Read-only stdio MCP server for the Meetily desktop database."""

import json
import os
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

from mcp.server.fastmcp import FastMCP

server = FastMCP("Meetily")


def connect():
    if override := os.getenv("MEETILY_DATABASE"):
        path = Path(override).expanduser()
    else:
        if sys.platform == "darwin":
            base = Path.home() / "Library/Application Support"
        elif sys.platform == "win32":
            base = Path(os.environ["APPDATA"])
        else:
            base = Path(os.getenv("XDG_DATA_HOME") or Path.home() / ".local/share")
        path = base / "com.meetily.ai/meeting_minutes.sqlite"
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    return db


def page(db, sql, params, offset, limit):
    if offset < 0 or not 1 <= limit <= 100:
        raise ValueError("Use offset >= 0 and limit between 1 and 100.")
    rows = db.execute(sql, (*params, limit + 1, offset)).fetchall()
    return {
        "items": [dict(row) for row in rows[:limit]],
        "next_offset": offset + limit if len(rows) > limit else None,
    }


@server.tool()
def list_meetings(tag: str | None = None, offset: int = 0, limit: int = 25) -> dict:
    """List meetings newest first, optionally filtering by exact project/client tag."""
    with closing(connect()) as db:
        has_tags = db.execute("SELECT 1 FROM sqlite_master WHERE name='meeting_tags'").fetchone()
        tag_list = (
            "(SELECT json_group_array(tag) FROM meeting_tags WHERE meeting_id = m.id)"
            if has_tags else "'[]'"
        )
        sql = f"SELECT id, title, created_at, {tag_list} AS tags FROM meetings m"
        params = ()
        if tag is not None:
            if not has_tags:
                return {"items": [], "next_offset": None}
            sql += " WHERE id IN (SELECT meeting_id FROM meeting_tags WHERE tag = ?)"
            params = (tag.strip(),)
        meetings = page(db, sql + " ORDER BY created_at DESC, id LIMIT ? OFFSET ?", params, offset, limit)
        for meeting in meetings["items"]:
            meeting["tags"] = json.loads(meeting["tags"])
        return meetings


@server.tool()
def read_transcript(meeting_id: str, offset: int = 0, limit: int = 50) -> dict:
    """Read chronological segments. speaker is the audio source. speaker_name is a
    person's label; voice_match is automatic, confirmed is user-labeled. Null
    means no single speaker is assigned. speakers_present lists voices in a mixed
    segment, not which individual said each word. Continue at next_offset until null."""
    with closing(connect()) as db:
        if not db.execute("SELECT 1 FROM meetings WHERE id = ?", (meeting_id,)).fetchone():
            raise ValueError("Meeting not found.")
        has_labels = db.execute(
            "SELECT 1 FROM sqlite_master WHERE type='view' AND name='transcript_speaker_labels'"
        ).fetchone()
        fields = "NULL AS speaker_number, NULL AS speaker_name, NULL AS attribution"
        join = ""
        params = (meeting_id,)
        if has_labels:
            fields = "l.number AS speaker_number, l.name AS speaker_name, l.attribution"
            join = """LEFT JOIN (SELECT * FROM transcript_speaker_labels WHERE meeting_id=?)
                      l ON l.transcript_id=t.id"""
            params = (meeting_id, meeting_id)
        if db.execute("SELECT 1 FROM sqlite_master WHERE type='view' AND name='speaker_transcript_rows'").fetchone():
            estimated = "0"
            if any(row['name'] == 'estimated' for row in db.execute('PRAGMA table_info(speaker_fragments)')):
                estimated = """EXISTS (SELECT 1 FROM speaker_fragments f WHERE f.id =
                    CAST(substr(r.id,14) AS INTEGER) AND r.id LIKE 'speaker-part:%' AND f.estimated=1)"""
            result = page(db, f"""
                SELECT id,timestamp,audio_start_time,audio_end_time,speaker,transcript,
                       speaker_number,speaker_name,attribution,{estimated} AS assignment_estimated
                FROM speaker_transcript_rows r WHERE meeting_id=?
                ORDER BY audio_start_time,original_order,ordinal LIMIT ? OFFSET ?
            """, (meeting_id,), offset, limit)
        else:
            result = page(db, f"""
            SELECT t.id, t.timestamp, t.audio_start_time, t.speaker, t.transcript, {fields}
            FROM transcripts t {join} WHERE t.meeting_id = ?
            ORDER BY t.audio_start_time, t.timestamp, t.rowid LIMIT ? OFFSET ?
            """, params, offset, limit)
        mixed = {}
        ids = [item['id'] for item in result['items'] if item['speaker_number'] is None]
        if ids and db.execute("SELECT 1 FROM sqlite_master WHERE type='view' AND name='transcript_mixed_voices'").fetchone():
            placeholders = ','.join('?' for _ in ids)
            for row in db.execute(f"""
                SELECT v.transcript_id, s.number AS speaker_number, s.name AS speaker_name, s.attribution
                FROM transcript_mixed_voices v JOIN meeting_speakers s ON s.id=v.speaker_id
                WHERE v.meeting_id=? AND v.transcript_id IN ({placeholders}) ORDER BY s.number
            """, (meeting_id, *ids)):
                voice = dict(row)
                mixed.setdefault(voice.pop('transcript_id'), []).append(voice)
        for item in result['items']:
            item['speakers_present'] = mixed.get(item.pop('id'), [])
        return result


@server.tool()
def read_notes(meeting_id: str) -> dict:
    """Read saved user notes and the most recently stored summary; missing fields are null."""
    with closing(connect()) as db:
        row = db.execute("""
            SELECT n.notes_markdown, n.notes_json, s.result AS summary
            FROM meetings m LEFT JOIN meeting_notes n ON n.meeting_id = m.id
            LEFT JOIN summary_processes s ON s.meeting_id = m.id WHERE m.id = ?
        """, (meeting_id,)).fetchone()
        if row is None:
            raise ValueError("Meeting not found.")
        return dict(row)


if __name__ == "__main__":
    server.run(transport="stdio")
