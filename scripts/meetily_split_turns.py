# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = ["pywhispercpp==1.5.1", "numpy>=1.26,<3", "sherpa-onnx==2.0.3"]
# ///
"""Align saved words to local, separately transcribed diarization turns."""
import argparse
from contextlib import closing
from difflib import SequenceMatcher
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import unicodedata

import numpy as np
from pywhispercpp.model import Model
from meetily_speakers import EMBEDDING, decode, embedding
import sherpa_onnx as so


def normalized(word):
    return ''.join(c for c in unicodedata.normalize('NFKD', word.casefold()) if c.isalnum())


def align(text, turns, hypotheses, start, end):
    # Only use Whisper's second pass as evidence. Never insert its words into
    # the saved transcript, including hallucinations on short/overlapping clips.
    words = re.findall(r'\S+\s*', text)
    tokens = [normalized(w) for w in words]
    heard, owners = [], []
    for i, hypothesis in enumerate(hypotheses):
        for token in map(normalized, hypothesis.split()):
            if token:
                heard.append(token)
                owners.append(i)
    labels = [None] * len(words)
    for a, b, size in SequenceMatcher(None, tokens, heard, autojunk=False).get_matching_blocks():
        for offset in range(size):
            labels[a + offset] = owners[b + offset]
    # Bridge small recognition differences only between anchors in the same turn.
    anchors = [i for i, value in enumerate(labels) if value is not None]
    for left, right in zip(anchors, anchors[1:]):
        if labels[left] == labels[right] and right - left <= 5:
            labels[left:right] = [labels[left]] * (right - left)
    if not anchors:
        return []
    result = []
    i = 0
    while i < len(words):
        j = i + 1
        while j < len(words) and labels[j] == labels[i]:
            j += 1
        index = labels[i]
        if index is None:
            # No word-level timing for unmatched text. Bound it by adjacent
            # turns, retaining overlaps rather than inventing a precise time.
            a = turns[labels[i-1]][2] if i else start
            b = turns[labels[j]][1] if j < len(words) else end
            speaker, a, b = None, min(a, b), max(a, b)
        else:
            speaker, a, b = turns[index]
        result.append((speaker, a, b, ''.join(words[i:j]).strip()))
        i = j
    return result


def mixed_segments(db, meeting):
    return db.execute("""
        SELECT t.id,t.transcript,t.audio_start_time,t.audio_end_time
        FROM transcripts t WHERE meeting_id=?
        AND NOT EXISTS (SELECT 1 FROM transcript_speaker_labels l WHERE l.meeting_id=? AND l.transcript_id=t.id)
        AND t.audio_end_time>t.audio_start_time
        AND NOT EXISTS (SELECT 1 FROM speaker_fragments f WHERE f.transcript_id=t.id)
        ORDER BY t.audio_start_time
    """, (meeting, meeting)).fetchall()


def complete_assignments(db, args):
    pending = db.execute("""
        SELECT id,transcript,audio_start_time,audio_end_time FROM speaker_transcript_rows
        WHERE meeting_id=? AND speaker_number IS NULL ORDER BY audio_start_time
    """, (args.meeting,)).fetchall()
    if not pending:
        return 0
    if any(a is None or b is None for _, _, a, b in pending):
        raise ValueError("Cannot align transcript rows without recording timestamps")
    turns = db.execute("""SELECT speaker_id,start,end FROM speaker_turns r JOIN meeting_speakers s
                          ON s.id=r.speaker_id WHERE meeting_id=? ORDER BY start""", (args.meeting,)).fetchall()
    if not turns:
        raise ValueError("Run diarization first")
    extractor = so.SpeakerEmbeddingExtractor(so.SpeakerEmbeddingExtractorConfig(
        model=str(args.database.parent / 'speaker-models' / EMBEDDING), num_threads=1))
    references = {}
    for sid, a, b in db.execute("SELECT id,sample_start,sample_end FROM meeting_speakers WHERE meeting_id=?", (args.meeting,)):
        v = embedding(extractor, decode(args.ffmpeg, args.audio, a, b))
        if v is not None:
            references[sid] = v
    with db:
        db.execute("BEGIN IMMEDIATE")
        for key, text, a, b in pending:
            if not db.execute("SELECT 1 FROM speaker_transcript_rows WHERE meeting_id=? AND id=? AND transcript=? AND speaker_number IS NULL",
                              (args.meeting, key, text)).fetchone():
                continue
            # Keep the timing fallback when a short reply has too little usable
            # audio or its voice does not clearly match a reference.
            sid, _, _ = max(turns, key=lambda turn: min(b, turn[2]) - max(a, turn[1]))
            if b-a >= 1 and len(references) >= 2:
                v = embedding(extractor, decode(args.ffmpeg, args.audio, a, b), min_seconds=1)
                if v is not None:
                    scores = sorted(((np.dot(v, ref), speaker) for speaker, ref in references.items()), reverse=True)
                    if scores[0][0] >= 0.75 and scores[0][0]-scores[1][0] >= 0.10:
                        sid = scores[0][1]
            if key.startswith('speaker-part:'):
                db.execute("UPDATE speaker_fragments SET speaker_id=?,estimated=1 WHERE id=? AND speaker_id IS NULL",
                           (sid, key.removeprefix('speaker-part:')))
            else:
                db.execute("INSERT INTO speaker_fragments(transcript_id,ordinal,speaker_id,start,end,text,estimated) VALUES(?,0,?,?,?,?,1)",
                           (key, sid, a, b, text))
    return len(pending)


def split(args):
    with closing(sqlite3.connect(args.database.resolve().as_uri() + '?mode=rw', uri=True)) as db:
        db.execute("PRAGMA foreign_keys=ON")
        rows = mixed_segments(db, args.meeting)
        if not rows:
            return complete_assignments(db, args)
        model = Model(str(args.model), n_threads=2, no_context=True, print_progress=False,
                      print_realtime=False, print_timestamps=False, redirect_whispercpp_logs_to=os.devnull)
        completed = 0
        for tid, text, start, end in rows:
            turns = db.execute("""
                SELECT s.id,MAX(r.start,?),MIN(r.end,?) FROM speaker_turns r
                JOIN meeting_speakers s ON s.id=r.speaker_id
                WHERE s.meeting_id=? AND r.start<? AND r.end>? ORDER BY r.start,s.id
            """, (start, end, args.meeting, end, start)).fetchall()
            if len({s for s, _, _ in turns}) < 2:
                continue
            pcm = subprocess.check_output([str(args.ffmpeg), '-nostdin', '-v', 'error',
                '-protocol_whitelist', 'file,pipe', '-ss', str(start), '-i', str(args.audio),
                '-t', str(end-start), '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'])
            audio = np.frombuffer(pcm, dtype='<f4')
            # Detect language on the full block, not on a half-second interjection.
            (language, _), _ = model.auto_detect_language(audio)
            hypotheses = []
            for _, a, b in turns:
                clip = audio[round((a-start)*16000):round((b-start)*16000)]
                if len(clip) < 1600:
                    hypotheses.append('')
                    continue
                if len(clip) < 16000:
                    clip = np.pad(clip, (0, 16000-len(clip)))
                hypotheses.append(' '.join(s.text for s in model.transcribe(clip, language=language)))
            fragments = align(text, turns, hypotheses, start, end)
            if not fragments:
                continue
            with db:
                db.execute("BEGIN IMMEDIATE")
                # Discard stale work if the user reset analysis, edited an assignment
                # or retranscribed the recording while Whisper was running.
                current = db.execute("SELECT transcript,audio_start_time,audio_end_time FROM transcripts WHERE id=?", (tid,)).fetchone()
                if current != (text, start, end) or db.execute("""
                    SELECT 1 FROM transcript_speaker_labels WHERE meeting_id=? AND transcript_id=?
                """, (args.meeting, tid)).fetchone() or db.execute(
                    "SELECT 1 FROM speaker_fragments WHERE transcript_id=?", (tid,)
                ).fetchone():
                    continue
                db.executemany("INSERT INTO speaker_fragments(transcript_id,ordinal,speaker_id,start,end,text) VALUES(?,?,?,?,?,?)",
                               [(tid, i, *fragment) for i, fragment in enumerate(fragments)])
                completed += 1
        return completed + complete_assignments(db, args)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    for key in ('audio', 'database', 'model', 'ffmpeg'):
        parser.add_argument('--' + key, type=Path, required=True)
    parser.add_argument('--meeting', required=True)
    print(json.dumps(split(parser.parse_args())))
