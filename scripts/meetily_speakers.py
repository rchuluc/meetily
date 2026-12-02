# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = ["sherpa-onnx==2.0.3", "numpy>=1.26,<3"]
# ///
"""Local CPU speaker analysis. stdout is a single JSON result for the desktop app."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tarfile
import tempfile
import urllib.request

import numpy as np
import sherpa_onnx as so


RELEASES = "https://github.com/k2-fsa/sherpa-onnx/releases/download/"
SEGMENTATION = "sherpa-onnx-pyannote-segmentation-3-0"
EMBEDDING = "wespeaker_en_voxceleb_resnet34.onnx"
RATE = 16000


def get_model(directory, filename, url, checksum, member=None):
    path = directory / filename
    if path.is_file():
        return path
    directory.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=directory) as tmp:
        download = Path(tmp) / "download"
        with urllib.request.urlopen(RELEASES + url, timeout=90) as response:
            download.write_bytes(response.read())
        if hashlib.sha256(download.read_bytes()).hexdigest() != checksum:
            raise ValueError("Speaker model checksum mismatch.")
        if member:
            with tarfile.open(download, "r:bz2") as archive:
                extracted = Path(tmp) / "model"
                extracted.write_bytes(archive.extractfile(member).read())
            download = extracted
        os.replace(download, path)
    return path


def decode(ffmpeg, audio, start=None, end=None):
    # Input is always the local recording chosen by the native meeting service.
    cmd = [ffmpeg, "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe"]
    if start is not None:
        cmd += ["-ss", str(start)]
    cmd += ["-i", str(audio)]
    if end is not None:
        cmd += ["-t", str(end - start)]
    result = subprocess.run(cmd + ["-vn", "-ac", "1", "-ar", str(RATE), "-f", "f32le", "pipe:1"],
                            check=True, stdout=subprocess.PIPE)
    return np.frombuffer(result.stdout, dtype="<f4")


def embedding(extractor, audio, *, min_seconds=2):
    if len(audio) < RATE * min_seconds:
        return None
    stream = extractor.create_stream()
    stream.accept_waveform(RATE, audio)
    stream.input_finished()
    if not extractor.is_ready(stream):
        return None
    vector = np.asarray(extractor.compute(stream))
    length = np.linalg.norm(vector)
    return (vector / length).tolist() if np.isfinite(length) and length > 0 else None


def isolated_turns(turns):
    """Track neighbors by speaker so a long call doesn't scan every pair of turns."""
    isolated = [True] * len(turns)
    ends = {}
    for i, turn in enumerate(turns):
        isolated[i] = not any(end > turn.start for speaker, end in ends.items() if speaker != turn.speaker)
        ends[turn.speaker] = max(ends.get(turn.speaker, 0), turn.end)
    starts = {}
    for i in reversed(range(len(turns))):
        turn = turns[i]
        if any(start < turn.end for speaker, start in starts.items() if speaker != turn.speaker):
            isolated[i] = False
        starts[turn.speaker] = turn.start
    return isolated


def consolidate_groups(groups, isolated, audio, extractor):
    """Recheck possible split voices across multiple clean turns, not one clip."""
    samples = {}
    for speaker, spans in isolated.items():
        vectors = []
        for a, b in sorted(spans, key=lambda span: span[1] - span[0], reverse=True)[:5]:
            vector = embedding(extractor, audio[int(a * RATE):int(min(b, a + 12) * RATE)])
            if vector is not None:
                vectors.append(vector)
        if len(vectors) >= 2:
            samples[speaker] = np.asarray(vectors)

    # Complete-link: every pair across a proposed merge must agree; don't
    # merge two different voices merely because both resemble a third.
    clusters = [[speaker] for speaker in groups]
    similarities = {(a, b): float(np.median(samples[a] @ samples[b].T))
                    for a in samples for b in samples if a < b}
    while len(clusters) > 1:
        score, i, j = max(
            (min(similarities.get(tuple(sorted((a, b))), -1) for a in left for b in clusters[j]), i, j)
            for i, left in enumerate(clusters) for j in range(i))
        if score < 0.82:
            break
        clusters[j].extend(clusters.pop(i))
    for members in clusters:
        key = members[0]
        for other in members[1:]:
            groups[key].extend(groups.pop(other))
            isolated.setdefault(key, []).extend(isolated.pop(other, []))
        # Coalesce overlapping turns so transcript coverage isn't counted twice.
        merged = []
        for start, end in sorted(groups[key]):
            if merged and start <= merged[-1][1]:
                merged[-1] = (merged[-1][0], max(end, merged[-1][1]))
            else:
                merged.append((start, end))
        groups[key] = merged


def run(args):
    model = get_model(args.models, EMBEDDING, f"speaker-recongition-models/{EMBEDDING}",
                      "5ef208a9da1453335308a6b6f4e6dfbd7e183a38b604de0a57664f45d257fe94")
    config = so.SpeakerEmbeddingExtractorConfig(model=str(model), num_threads=1)
    extractor = so.SpeakerEmbeddingExtractor(config)
    if args.sample:
        return embedding(extractor, decode(args.ffmpeg, args.audio, *args.sample))
    segmentation = get_model(args.models, f"{SEGMENTATION}.onnx",
                             f"speaker-segmentation-models/{SEGMENTATION}.tar.bz2",
                             "24615ee884c897d9d2ba09bb4d30da6bb1b15e685065962db5b02e76e4996488",
                             member=f"{SEGMENTATION}/model.onnx")
    pipeline = so.OfflineSpeakerDiarization(so.OfflineSpeakerDiarizationConfig(
        segmentation=so.OfflineSpeakerSegmentationModelConfig(
            pyannote=so.OfflineSpeakerSegmentationPyannoteModelConfig(model=str(segmentation)),
            num_threads=1),
        embedding=config, clustering=so.FastClusteringConfig(num_clusters=args.count, threshold=0.5),
        min_duration_on=0.3, min_duration_off=0.5))
    audio = decode(args.ffmpeg, args.audio)
    turns = pipeline.process(audio).sort_by_start_time()
    groups = {}
    isolated = {}
    for turn, clean in zip(turns, isolated_turns(turns)):
        groups.setdefault(turn.speaker, []).append((turn.start, turn.end))
        if clean:
            isolated.setdefault(turn.speaker, []).append((turn.start, turn.end))
    if args.count == -1:
        consolidate_groups(groups, isolated, audio, extractor)
    speakers = []
    for speaker, spans in groups.items():
        # Enroll/match only from an isolated turn, never from simultaneous speech.
        clean = isolated.get(speaker, [])
        start, end = max(clean or spans, key=lambda span: span[1] - span[0])
        end = min(end, start + 12)
        vector = embedding(extractor, audio[int(start * RATE):int(end * RATE)]) if clean else None
        speakers.append(dict(turns=spans, start=start, end=end, vector=vector))
    return speakers


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--ffmpeg", required=True)
    parser.add_argument("--audio", required=True, type=Path)
    parser.add_argument("--models", required=True, type=Path)
    parser.add_argument("--sample", nargs=2, type=float)
    parser.add_argument("--count", type=int, default=-1)
    print(json.dumps(run(parser.parse_args()), allow_nan=False))
